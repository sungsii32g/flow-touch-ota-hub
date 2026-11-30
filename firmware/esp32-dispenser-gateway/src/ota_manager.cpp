/**
 * @file ota_manager.cpp
 * @brief SHIBURG WORKS - Verified Cryptographic OTA Manager Implementation
 */
#include "ota_manager.h"
#include "app_version.h"
#include "ota_public_keys.h"

#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <LittleFS.h>
#include <NetworkClientSecure.h>
#include <Update.h>
#include <WiFi.h>
#include <esp_ota_ops.h>
#include <mbedtls/base64.h>
#include <mbedtls/pk.h>
#include <mbedtls/sha256.h>

static const char *NVS_KEY_MIN_SEC = "ota_min_sec";
static const char *NVS_KEY_JUST_TAG = "ota_just_tag";
static const char *NVS_KEY_LAST_EVT = "ota_last_evt";

enum OtaWorkerOp { OTA_OP_NONE = 0, OTA_OP_CHECK = 1, OTA_OP_INSTALL = 2 };

struct OtaCandidateInfo {
  bool valid = false;
  String tag;
  String version;
  uint32_t security_version = 0;
  String channel;
  String sdk_abi;
  String key_id;
  String fw_url;
  String fw_sha256;
  uint32_t fw_size = 0;
  String fs_url;
  String fs_sha256;
  uint32_t fs_size = 0;
};

static SemaphoreHandle_t s_otaMutex = nullptr;
static Preferences *s_prefsPtr = nullptr;
static const char *s_nvsNs = "vft_cfg";
static OtaSafetyPredicateFn s_isSafeFn = nullptr;
static OtaPrepareStopFn s_prepareStopFn = nullptr;

static OtaStatusSnapshot s_status = {};
static OtaCandidateInfo s_candidate;
static volatile bool s_taskRunning = false;
static char s_reqChannel[12] = "stable";
static char s_reqInstallTag[32] = "";

static void lockOta() {
  if (s_otaMutex) {
    xSemaphoreTake(s_otaMutex, portMAX_DELAY);
  }
}

static void unlockOta() {
  if (s_otaMutex) {
    xSemaphoreGive(s_otaMutex);
  }
}

static void safeCopyStr(char *dst, size_t dstLen, const char *src) {
  if (!dst || dstLen == 0) return;
  if (!src) {
    dst[0] = '\0';
    return;
  }
  strncpy(dst, src, dstLen - 1);
  dst[dstLen - 1] = '\0';
}

static void setPhaseAndErr(const char *phase, uint8_t progress, const char *errMsg) {
  lockOta();
  safeCopyStr(s_status.phase, sizeof(s_status.phase), phase);
  s_status.progress = progress;
  if (errMsg) {
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg);
  }
  unlockOta();
}

static void updateCandidateSnapshotLocked(const OtaCandidateInfo &c, bool avail, bool verified) {
  s_status.update_available = avail;
  s_status.manifest_verified = verified;
  if (!c.valid) {
    s_status.candidate_tag[0] = '\0';
    s_status.candidate_version[0] = '\0';
    s_status.candidate_security_version = 0;
    s_status.candidate_channel[0] = '\0';
    s_status.candidate_key_id[0] = '\0';
    s_status.candidate_fw_sha256[0] = '\0';
    s_status.candidate_fw_size = 0;
    s_status.candidate_fs_sha256[0] = '\0';
    s_status.candidate_fs_size = 0;
    return;
  }
  safeCopyStr(s_status.candidate_tag, sizeof(s_status.candidate_tag), c.tag.c_str());
  safeCopyStr(s_status.candidate_version, sizeof(s_status.candidate_version), c.version.c_str());
  s_status.candidate_security_version = c.security_version;
  safeCopyStr(s_status.candidate_channel, sizeof(s_status.candidate_channel), c.channel.c_str());
  safeCopyStr(s_status.candidate_key_id, sizeof(s_status.candidate_key_id), c.key_id.c_str());
  safeCopyStr(s_status.candidate_fw_sha256, sizeof(s_status.candidate_fw_sha256), c.fw_sha256.c_str());
  s_status.candidate_fw_size = c.fw_size;
  safeCopyStr(s_status.candidate_fs_sha256, sizeof(s_status.candidate_fs_sha256), c.fs_sha256.c_str());
  s_status.candidate_fs_size = c.fs_size;
}

static bool isValidHexSha256(const String &s) {
  if (s.length() != 64) return false;
  for (size_t i = 0; i < 64; i++) {
    char ch = s[i];
    bool ok = (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
    if (!ok) return false;
  }
  return true;
}

static bool isSafeTagToken(const String &tag) {
  if (tag.length() < 5 || tag.length() > 28 || tag[0] != 'v') return false;
  if (tag.indexOf("..") >= 0 || tag.indexOf('/') >= 0 || tag.indexOf('\\') >= 0) return false;
  for (size_t i = 0; i < tag.length(); i++) {
    char c = tag[i];
    bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') ||
              (c >= 'A' && c <= 'Z') || c == '.' || c == '-';
    if (!ok) return false;
  }
  return true;
}

static bool isTrustedReleaseAssetUrl(const String &url, const String &tag) {
  if (!isSafeTagToken(tag)) return false;
  if (url.indexOf("..") >= 0 || url.indexOf('?') >= 0 || url.indexOf('#') >= 0) return false;
  String prefix = String(FLOW_TOUCH_OTA_BASE_HTTPS) + "/releases/download/" + tag + "/";
  return url.startsWith(prefix) && url.length() > prefix.length();
}

static const char *lookupPublicKeyPem(const String &keyId) {
  if (keyId == SHIBURG_OTA_PUBKEY_K1_ID) return SHIBURG_OTA_PUBKEY_K1_PEM;
  if (keyId == SHIBURG_OTA_PUBKEY_K2_ID) return SHIBURG_OTA_PUBKEY_K2_PEM;
  return nullptr;
}

static void digestToLowerHex(const uint8_t digest[32], char outHex[65]) {
  static const char *kHex = "0123456789abcdef";
  for (int i = 0; i < 32; i++) {
    outHex[i * 2] = kHex[(digest[i] >> 4) & 0x0F];
    outHex[i * 2 + 1] = kHex[digest[i] & 0x0F];
  }
  outHex[64] = '\0';
}

static bool verifyManifestSignatureEcdsa(const OtaCandidateInfo &cand,
                                         const String &payloadShaManifest,
                                         const String &sigB64,
                                         String &errOut) {
  const char *pubPem = lookupPublicKeyPem(cand.key_id);
  if (!pubPem) {
    errOut = "Unknown signing key_id: " + cand.key_id;
    return false;
  }

  // Reconstruct canonical SHIBURG-OTA-V1 payload identically to scripts/ota-sign.mjs
  char canonical[640];
  int n = snprintf(canonical, sizeof(canonical),
                   "SHIBURG-OTA-V1\n"
                   "tag=%s\n"
                   "version=%s\n"
                   "security_version=%lu\n"
                   "channel=%s\n"
                   "sdk_abi=%s\n"
                   "key_id=%s\n"
                   "fw_sha256=%s\n"
                   "fw_size=%lu\n"
                   "fs_sha256=%s\n"
                   "fs_size=%lu\n",
                   cand.tag.c_str(), cand.version.c_str(),
                   (unsigned long)cand.security_version, cand.channel.c_str(),
                   cand.sdk_abi.c_str(), cand.key_id.c_str(),
                   cand.fw_sha256.c_str(), (unsigned long)cand.fw_size,
                   cand.fs_sha256.c_str(), (unsigned long)cand.fs_size);
  if (n <= 0 || n >= (int)sizeof(canonical)) {
    errOut = "Canonical payload buffer overflow";
    return false;
  }

  uint8_t digest[32];
  if (mbedtls_sha256((const unsigned char *)canonical, (size_t)n, digest, 0) != 0) {
    errOut = "mbedtls_sha256 failed";
    return false;
  }
  char digestHex[65];
  digestToLowerHex(digest, digestHex);
  if (!payloadShaManifest.isEmpty() && !payloadShaManifest.equalsIgnoreCase(String(digestHex))) {
    errOut = "Manifest payload_sha256 mismatch";
    return false;
  }

  uint8_t sigDer[128];
  size_t sigLen = 0;
  int b64Rc = mbedtls_base64_decode(sigDer, sizeof(sigDer), &sigLen,
                                    (const unsigned char *)sigB64.c_str(), sigB64.length());
  if (b64Rc != 0 || sigLen < 64 || sigLen > sizeof(sigDer)) {
    errOut = "Invalid Base64 signature encoding";
    return false;
  }

  mbedtls_pk_context pk;
  mbedtls_pk_init(&pk);
  bool verified = false;
  int pkRc = mbedtls_pk_parse_public_key(&pk, (const unsigned char *)pubPem, strlen(pubPem) + 1);
  if (pkRc != 0) {
    errOut = "Failed to parse embedded Studio public key";
  } else {
    int vRc = mbedtls_pk_verify(&pk, MBEDTLS_MD_SHA256, digest, sizeof(digest), sigDer, sigLen);
    if (vRc == 0) {
      verified = true;
    } else {
      char errBuf[64];
      snprintf(errBuf, sizeof(errBuf), "ERR_OTA_SIG_INVALID (-0x%04X)", (unsigned)(-vRc));
      errOut = String(errBuf);
    }
  }
  mbedtls_pk_free(&pk);
  return verified;
}

static bool fetchHttpsText(const String &url, const char *acceptHeader, String &outBody, String &errOut) {
  NetworkClientSecure client;
  client.useBuiltinCACertBundle();
  HTTPClient http;
  http.setFollowRedirects(HTTPC_FORCE_FOLLOW_REDIRECTS);
  http.setRedirectLimit(6);
  http.setTimeout(15000);
  if (!http.begin(client, url)) {
    errOut = "HTTPS begin failed";
    return false;
  }
  http.addHeader("User-Agent", "SHIBURG-FlowTouch-ESP32S3/" FLOW_TOUCH_VERSION);
  if (acceptHeader) {
    http.addHeader("Accept", acceptHeader);
  }
  int code = http.GET();
  if (code != HTTP_CODE_OK) {
    errOut = "HTTPS GET HTTP " + String(code);
    http.end();
    return false;
  }
  int len = http.getSize();
  if (len > 32768) {
    errOut = "Manifest response too large";
    http.end();
    return false;
  }
  outBody = http.getString();
  http.end();
  return !outBody.isEmpty();
}

static bool parseAndVerifyManifest(const String &rawJson, uint32_t minFloor,
                                   OtaCandidateInfo &outCand, String &errOut) {
  JsonDocument doc;
  DeserializationError jErr = deserializeJson(doc, rawJson);
  if (jErr) {
    errOut = "Invalid manifest JSON";
    return false;
  }

  int schemaVer = doc["schema_version"] | 0;
  if (schemaVer != 2) {
    errOut = "Unsupported unsigned/legacy manifest schema";
    return false;
  }

  outCand = OtaCandidateInfo();
  outCand.tag = doc["tag"] | "";
  outCand.version = doc["version"] | "";
  outCand.security_version = doc["security_version"] | 0UL;
  outCand.channel = doc["channel"] | "";
  outCand.sdk_abi = doc["sdk_abi"] | "";
  outCand.fw_url = doc["firmware"]["url"] | "";
  outCand.fw_sha256 = doc["firmware"]["sha256"] | "";
  outCand.fw_sha256.toLowerCase();
  outCand.fw_size = doc["firmware"]["size"] | 0UL;
  outCand.fs_url = doc["littlefs"]["url"] | "";
  outCand.fs_sha256 = doc["littlefs"]["sha256"] | "";
  outCand.fs_sha256.toLowerCase();
  outCand.fs_size = doc["littlefs"]["size"] | 0UL;

  String sigAlg = doc["signing"]["algorithm"] | "";
  String payloadFmt = doc["signing"]["payload_format"] | "";
  outCand.key_id = doc["signing"]["key_id"] | "";
  String payloadSha = doc["signing"]["payload_sha256"] | "";
  String sigB64 = doc["signing"]["signature_b64"] | "";

  if (!isSafeTagToken(outCand.tag) || outCand.version.isEmpty()) {
    errOut = "Invalid release tag/version";
    return false;
  }
  if (outCand.sdk_abi != FLOW_TOUCH_SDK_ABI) {
    errOut = "Incompatible sdk_abi: " + outCand.sdk_abi;
    return false;
  }
  if (sigAlg != SHIBURG_OTA_SIG_ALG || payloadFmt != SHIBURG_OTA_PAYLOAD_PREFIX || sigB64.isEmpty()) {
    errOut = "Missing ES256 studio signature";
    return false;
  }
  if (!isValidHexSha256(outCand.fw_sha256) || !isValidHexSha256(outCand.fs_sha256)) {
    errOut = "Invalid SHA-256 digest format in manifest";
    return false;
  }
  if (outCand.fw_size < 131072 || outCand.fw_size > 6291456 ||
      outCand.fs_size < 65536 || outCand.fs_size > 3670016) {
    errOut = "Firmware or LittleFS byte size out of partition limits";
    return false;
  }
  if (!isTrustedReleaseAssetUrl(outCand.fw_url, outCand.tag) ||
      !isTrustedReleaseAssetUrl(outCand.fs_url, outCand.tag)) {
    errOut = "Untrusted release download URL blocked";
    return false;
  }

  // Verify offline ECDSA P-256 signature BEFORE trusting any metadata
  if (!verifyManifestSignatureEcdsa(outCand, payloadSha, sigB64, errOut)) {
    return false;
  }

  // Anti-rollback floor check (both runtime version and NVS floor)
  if (outCand.security_version < minFloor) {
    errOut = "ERR_OTA_ROLLBACK_DENIED: manifest below device floor";
    return false;
  }

  outCand.valid = true;
  return true;
}

static bool resolveManifestUrlForChannel(const String &channel, String &outUrl, String &errOut) {
  if (channel == "stable") {
    outUrl = String(FLOW_TOUCH_OTA_BASE_HTTPS) + "/releases/latest/download/manifest.json";
    return true;
  }
  if (channel == "beta") {
    String releasesJson;
    if (!fetchHttpsText(FLOW_TOUCH_OTA_API_RELEASES, "application/vnd.github+json", releasesJson, errOut)) {
      return false;
    }
    JsonDocument doc;
    if (deserializeJson(doc, releasesJson) != DeserializationError::Ok || !doc.is<JsonArray>()) {
      errOut = "Failed to parse GitHub releases index";
      return false;
    }
    String bestTag;
    for (JsonObjectConst rel : doc.as<JsonArrayConst>()) {
      bool isDraft = rel["draft"] | true;
      if (isDraft) continue;
      String t = rel["tag_name"] | "";
      if (isSafeTagToken(t)) {
        bestTag = t;
        break;
      }
    }
    if (bestTag.isEmpty()) {
      errOut = "No published release tags found in OTA hub";
      return false;
    }
    outUrl = String(FLOW_TOUCH_OTA_BASE_HTTPS) + "/releases/download/" + bestTag + "/manifest.json";
    return true;
  }
  errOut = "Unsupported release channel";
  return false;
}

static bool downloadToPsramAndVerifySha(const String &url, uint32_t expectedSize,
                                        const String &expectedSha256, uint8_t **outBuf,
                                        uint8_t basePct, uint8_t spanPct, String &errOut) {
  if (!psramFound() || ESP.getFreePsram() < expectedSize + 65536) {
    errOut = "Insufficient PSRAM for atomic LittleFS pre-verification";
    return false;
  }
  uint8_t *buf = (uint8_t *)ps_malloc(expectedSize);
  if (!buf) {
    errOut = "ps_malloc failed for LittleFS buffer";
    return false;
  }

  NetworkClientSecure client;
  client.useBuiltinCACertBundle();
  HTTPClient http;
  http.setFollowRedirects(HTTPC_FORCE_FOLLOW_REDIRECTS);
  http.setRedirectLimit(6);
  http.setTimeout(25000);
  if (!http.begin(client, url)) {
    free(buf);
    errOut = "HTTPS begin failed (LittleFS)";
    return false;
  }
  http.addHeader("User-Agent", "SHIBURG-FlowTouch-ESP32S3/" FLOW_TOUCH_VERSION);
  int code = http.GET();
  if (code != HTTP_CODE_OK) {
    errOut = "LittleFS download HTTP " + String(code);
    http.end();
    free(buf);
    return false;
  }

  int contentLen = http.getSize();
  if (contentLen > 0 && (uint32_t)contentLen != expectedSize) {
    errOut = "LittleFS HTTP Content-Length mismatch";
    http.end();
    free(buf);
    return false;
  }

  WiFiClient *stream = http.getStreamPtr();
  mbedtls_sha256_context shaCtx;
  mbedtls_sha256_init(&shaCtx);
  mbedtls_sha256_starts(&shaCtx, 0);

  uint32_t downloaded = 0;
  uint32_t lastActivityMs = millis();
  while (downloaded < expectedSize) {
    if (s_isSafeFn && !s_isSafeFn()) {
      errOut = "Aborted by safety guard";
      break;
    }
    size_t avail = stream->available();
    if (avail > 0) {
      size_t toRead = min(avail, (size_t)min((uint32_t)4096, expectedSize - downloaded));
      int r = stream->readBytes(buf + downloaded, toRead);
      if (r > 0) {
        mbedtls_sha256_update(&shaCtx, buf + downloaded, (size_t)r);
        downloaded += (uint32_t)r;
        lastActivityMs = millis();
        uint8_t pct = basePct + (uint8_t)(((uint64_t)downloaded * spanPct) / expectedSize);
        setPhaseAndErr("DOWNLOADING_FS", pct, nullptr);
      }
    } else {
      if (!http.connected() || (millis() - lastActivityMs > 20000)) {
        errOut = "LittleFS download stream timeout";
        break;
      }
      vTaskDelay(pdMS_TO_TICKS(5));
    }
  }
  http.end();

  if (downloaded != expectedSize) {
    mbedtls_sha256_free(&shaCtx);
    free(buf);
    if (errOut.isEmpty()) errOut = "Incomplete LittleFS download";
    return false;
  }

  uint8_t digest[32];
  mbedtls_sha256_finish(&shaCtx, digest);
  mbedtls_sha256_free(&shaCtx);
  char digestHex[65];
  digestToLowerHex(digest, digestHex);
  if (!expectedSha256.equalsIgnoreCase(String(digestHex))) {
    free(buf);
    errOut = "ERR_OTA_FS_SHA256_MISMATCH (Flash untouched)";
    return false;
  }

  *outBuf = buf;
  return true;
}

static bool downloadFirmwareAndVerifySha(const String &url, uint32_t expectedSize,
                                         const String &expectedSha256,
                                         uint8_t basePct, uint8_t spanPct, String &errOut) {
  NetworkClientSecure client;
  client.useBuiltinCACertBundle();
  HTTPClient http;
  http.setFollowRedirects(HTTPC_FORCE_FOLLOW_REDIRECTS);
  http.setRedirectLimit(6);
  http.setTimeout(25000);
  if (!http.begin(client, url)) {
    errOut = "HTTPS begin failed (Firmware)";
    return false;
  }
  http.addHeader("User-Agent", "SHIBURG-FlowTouch-ESP32S3/" FLOW_TOUCH_VERSION);
  int code = http.GET();
  if (code != HTTP_CODE_OK) {
    errOut = "Firmware download HTTP " + String(code);
    http.end();
    return false;
  }
  int contentLen = http.getSize();
  if (contentLen > 0 && (uint32_t)contentLen != expectedSize) {
    errOut = "Firmware HTTP Content-Length mismatch";
    http.end();
    return false;
  }

  if (!Update.begin(expectedSize, U_FLASH)) {
    errOut = String("Update.begin(U_FLASH) failed: ") + Update.errorString();
    http.end();
    return false;
  }

  WiFiClient *stream = http.getStreamPtr();
  uint8_t chunk[4096];
  mbedtls_sha256_context shaCtx;
  mbedtls_sha256_init(&shaCtx);
  mbedtls_sha256_starts(&shaCtx, 0);

  uint32_t written = 0;
  uint32_t lastActivityMs = millis();
  while (written < expectedSize) {
    if (s_isSafeFn && !s_isSafeFn()) {
      errOut = "Aborted by safety guard";
      break;
    }
    size_t avail = stream->available();
    if (avail > 0) {
      size_t toRead = min(avail, (size_t)min((uint32_t)sizeof(chunk), expectedSize - written));
      int r = stream->readBytes(chunk, toRead);
      if (r > 0) {
        size_t w = Update.write(chunk, (size_t)r);
        if (w != (size_t)r) {
          errOut = String("Update.write(U_FLASH) error: ") + Update.errorString();
          break;
        }
        mbedtls_sha256_update(&shaCtx, chunk, (size_t)r);
        written += (uint32_t)r;
        lastActivityMs = millis();
        uint8_t pct = basePct + (uint8_t)(((uint64_t)written * spanPct) / expectedSize);
        setPhaseAndErr("DOWNLOADING_FW", pct, nullptr);
      }
    } else {
      if (!http.connected() || (millis() - lastActivityMs > 20000)) {
        errOut = "Firmware download stream timeout";
        break;
      }
      vTaskDelay(pdMS_TO_TICKS(5));
    }
  }
  http.end();

  uint8_t digest[32];
  mbedtls_sha256_finish(&shaCtx, digest);
  mbedtls_sha256_free(&shaCtx);
  char digestHex[65];
  digestToLowerHex(digest, digestHex);

  if (written != expectedSize || !errOut.isEmpty()) {
    Update.abort();
    if (errOut.isEmpty()) errOut = "Incomplete firmware write";
    return false;
  }
  if (!expectedSha256.equalsIgnoreCase(String(digestHex))) {
    Update.abort();
    errOut = "ERR_OTA_FW_SHA256_MISMATCH (Boot partition untouched)";
    return false;
  }
  if (!Update.end(false)) {
    errOut = String("Update.end(U_FLASH) failed: ") + Update.errorString();
    return false;
  }
  return true;
}

static bool flashLittleFsFromPsram(const uint8_t *buf, uint32_t len, String &errOut) {
  setPhaseAndErr("FLASHING_FS", 92, nullptr);
  vTaskDelay(pdMS_TO_TICKS(250));
  LittleFS.end();

  // default_16MB.csv defines LittleFS partition under SPIFFS subtype; U_FLASHFS resolves SPIFFS->FAT->LITTLEFS
  if (!Update.begin(len, U_FLASHFS)) {
    LittleFS.begin(true);
    errOut = String("Update.begin(U_FLASHFS) failed: ") + Update.errorString();
    return false;
  }
  uint32_t offset = 0;
  while (offset < len) {
    size_t step = min((uint32_t)4096, len - offset);
    size_t w = Update.write((uint8_t *)(buf + offset), step);
    if (w != step) {
      Update.abort();
      LittleFS.begin(true);
      errOut = String("Update.write(U_FLASHFS) error: ") + Update.errorString();
      return false;
    }
    offset += (uint32_t)step;
    uint8_t pct = 92 + (uint8_t)(((uint64_t)offset * 7) / len);
    setPhaseAndErr("FLASHING_FS", pct, nullptr);
    vTaskDelay(pdMS_TO_TICKS(1));
  }
  if (!Update.end(false)) {
    LittleFS.begin(true);
    errOut = String("Update.end(U_FLASHFS) failed: ") + Update.errorString();
    return false;
  }
  return true;
}

static void otaCheckWorkerTask(void *param) {
  (void)param;
  String ch = String(s_reqChannel);
  String manifestUrl;
  String errMsg;

  setPhaseAndErr("CHECKING", 15, "");
  if (WiFi.status() != WL_CONNECTED) {
    errMsg = "Device not connected to Home WiFi (STA offline)";
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.progress = 0;
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg.c_str());
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  if (!resolveManifestUrlForChannel(ch, manifestUrl, errMsg)) {
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.progress = 0;
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg.c_str());
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  setPhaseAndErr("CHECKING", 55, "");
  String rawManifest;
  if (!fetchHttpsText(manifestUrl, "application/json", rawManifest, errMsg)) {
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.progress = 0;
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg.c_str());
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  uint32_t floorVer = FLOW_TOUCH_SECURITY_VERSION;
  lockOta();
  floorVer = max(s_status.min_security_version, (uint32_t)FLOW_TOUCH_SECURITY_VERSION);
  unlockOta();

  OtaCandidateInfo cand;
  if (!parseAndVerifyManifest(rawManifest, floorVer, cand, errMsg)) {
    lockOta();
    s_candidate = OtaCandidateInfo();
    updateCandidateSnapshotLocked(s_candidate, false, false);
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.progress = 0;
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg.c_str());
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  bool isNewer = (cand.security_version > (uint32_t)FLOW_TOUCH_SECURITY_VERSION);
  lockOta();
  s_candidate = cand;
  updateCandidateSnapshotLocked(s_candidate, isNewer, true);
  safeCopyStr(s_status.phase, sizeof(s_status.phase), isNewer ? "AVAILABLE" : "UP_TO_DATE");
  s_status.progress = 100;
  s_status.busy = false;
  s_status.last_error[0] = '\0';
  unlockOta();

  s_taskRunning = false;
  vTaskDelete(NULL);
}

static void otaInstallWorkerTask(void *param) {
  (void)param;
  String errMsg;

  lockOta();
  OtaCandidateInfo cand = s_candidate;
  bool matchTag = cand.valid && cand.tag == String(s_reqInstallTag);
  unlockOta();

  if (!matchTag || cand.security_version <= (uint32_t)FLOW_TOUCH_SECURITY_VERSION) {
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error),
                "Verified update candidate expired or tag mismatch; please check again");
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  if (s_isSafeFn && !s_isSafeFn()) {
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.busy = false;
    s_status.safety_blocked = true;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error),
                "Dispenser not in STANDBY; OTA rejected for safety");
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  if (s_prepareStopFn) {
    s_prepareStopFn();
  }

  // Phase 1: Download LittleFS completely to 8MB PSRAM and verify SHA-256 BEFORE erasing Flash
  uint8_t *psramFsBuf = nullptr;
  setPhaseAndErr("DOWNLOADING_FS", 5, "");
  if (!downloadToPsramAndVerifySha(cand.fs_url, cand.fs_size, cand.fs_sha256,
                                  &psramFsBuf, 5, 40, errMsg)) {
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg.c_str());
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  // Phase 2: Stream firmware.bin into inactive OTA slot + verify SHA-256 before boot activation
  setPhaseAndErr("DOWNLOADING_FW", 46, "");
  if (!downloadFirmwareAndVerifySha(cand.fw_url, cand.fw_size, cand.fw_sha256,
                                    46, 44, errMsg)) {
    free(psramFsBuf);
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg.c_str());
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }

  // Phase 3: Write pre-verified LittleFS from PSRAM cleanly and set post-boot sync tag
  if (s_prefsPtr && s_prefsPtr->begin(s_nvsNs, false)) {
    s_prefsPtr->putString(NVS_KEY_JUST_TAG, cand.tag);
    s_prefsPtr->end();
  }

  if (!flashLittleFsFromPsram(psramFsBuf, cand.fs_size, errMsg)) {
    free(psramFsBuf);
    if (s_prefsPtr && s_prefsPtr->begin(s_nvsNs, false)) {
      s_prefsPtr->remove(NVS_KEY_JUST_TAG);
      s_prefsPtr->end();
    }
    // Revert boot slot back to currently running partition since FS failed
    const esp_partition_t *running = esp_ota_get_running_partition();
    if (running) {
      esp_ota_set_boot_partition(running);
    }
    lockOta();
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    s_status.busy = false;
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), errMsg.c_str());
    unlockOta();
    s_taskRunning = false;
    vTaskDelete(NULL);
    return;
  }
  free(psramFsBuf);

  lockOta();
  safeCopyStr(s_status.phase, sizeof(s_status.phase), "REBOOTING");
  s_status.progress = 100;
  s_status.last_error[0] = '\0';
  unlockOta();

  log_i("[OTA] Signed update %s verified and flashed cleanly! Rebooting in 1200ms...", cand.tag.c_str());
  vTaskDelay(pdMS_TO_TICKS(1200));
  ESP.restart();
  vTaskDelete(NULL);
}

void otaInitOnBoot(Preferences &prefs, const char *nvsNamespace,
                   OtaSafetyPredicateFn isSafeToOtaFn,
                   OtaPrepareStopFn prepareStopFn) {
  if (!s_otaMutex) {
    s_otaMutex = xSemaphoreCreateMutex();
  }
  s_prefsPtr = &prefs;
  s_nvsNs = nvsNamespace;
  s_isSafeFn = isSafeToOtaFn;
  s_prepareStopFn = prepareStopFn;

  uint32_t floorSec = FLOW_TOUCH_SECURITY_VERSION;
  String lastEvt = "NONE";
  if (prefs.begin(nvsNamespace, true)) {
    if (prefs.isKey(NVS_KEY_MIN_SEC)) {
      uint32_t stored = prefs.getUInt(NVS_KEY_MIN_SEC, FLOW_TOUCH_SECURITY_VERSION);
      if (stored > floorSec) floorSec = stored;
    }
    if (prefs.isKey(NVS_KEY_LAST_EVT)) {
      lastEvt = prefs.getString(NVS_KEY_LAST_EVT, "NONE");
    }
    prefs.end();
  }

  lockOta();
  memset(&s_status, 0, sizeof(s_status));
  safeCopyStr(s_status.phase, sizeof(s_status.phase), "IDLE");
  safeCopyStr(s_status.channel, sizeof(s_status.channel), "stable");
  safeCopyStr(s_status.current_version, sizeof(s_status.current_version), FLOW_TOUCH_VERSION);
  s_status.current_security_version = FLOW_TOUCH_SECURITY_VERSION;
  s_status.min_security_version = floorSec;
  s_status.psram_ok = psramFound();
  s_status.free_psram_bytes = psramFound() ? ESP.getFreePsram() : 0;
  safeCopyStr(s_status.last_event, sizeof(s_status.last_event), lastEvt.c_str());
  unlockOta();
}

void otaConfirmBootSuccess(Preferences &prefs, const char *nvsNamespace) {
  esp_err_t err = esp_ota_mark_app_valid_cancel_rollback();
  if (err == ESP_OK) {
    log_i("[OTA] App boot validated cleanly; rollback cancelled.");
  }

  if (prefs.begin(nvsNamespace, false)) {
    uint32_t stored = prefs.getUInt(NVS_KEY_MIN_SEC, 0);
    if ((uint32_t)FLOW_TOUCH_SECURITY_VERSION > stored) {
      prefs.putUInt(NVS_KEY_MIN_SEC, FLOW_TOUCH_SECURITY_VERSION);
      lockOta();
      s_status.min_security_version = FLOW_TOUCH_SECURITY_VERSION;
      unlockOta();
    }
    prefs.end();
  }
}

String otaConsumeJustUpdatedTag(Preferences &prefs, const char *nvsNamespace) {
  String updatedTag = "";
  if (prefs.begin(nvsNamespace, false)) {
    if (prefs.isKey(NVS_KEY_JUST_TAG)) {
      updatedTag = prefs.getString(NVS_KEY_JUST_TAG, "");
      prefs.remove(NVS_KEY_JUST_TAG);
      if (!updatedTag.isEmpty()) {
        String evt = "UPDATED:" + updatedTag;
        prefs.putString(NVS_KEY_LAST_EVT, evt);
        lockOta();
        safeCopyStr(s_status.last_event, sizeof(s_status.last_event), evt.c_str());
        unlockOta();
      }
    }
    prefs.end();
  }
  return updatedTag;
}

bool otaIsBusy() {
  lockOta();
  bool b = s_status.busy || s_taskRunning;
  unlockOta();
  return b;
}

bool otaIsFlashingFs() {
  lockOta();
  bool f = (strcmp(s_status.phase, "FLASHING_FS") == 0 ||
            strcmp(s_status.phase, "REBOOTING") == 0);
  unlockOta();
  return f;
}

bool otaStartCheck(const char *channel) {
  lockOta();
  if (s_status.busy || s_taskRunning) {
    unlockOta();
    return false;
  }
  const char *ch = (channel && strcmp(channel, "beta") == 0) ? "beta" : "stable";
  safeCopyStr(s_reqChannel, sizeof(s_reqChannel), ch);
  safeCopyStr(s_status.channel, sizeof(s_status.channel), ch);
  safeCopyStr(s_status.phase, sizeof(s_status.phase), "CHECKING");
  s_status.progress = 5;
  s_status.busy = true;
  s_status.safety_blocked = false;
  s_status.last_error[0] = '\0';
  s_status.psram_ok = psramFound();
  s_status.free_psram_bytes = psramFound() ? ESP.getFreePsram() : 0;
  s_taskRunning = true;
  unlockOta();

  BaseType_t ok = xTaskCreatePinnedToCore(
      otaCheckWorkerTask, "ota_check", 16384, nullptr, 1, nullptr, 0);
  if (ok != pdPASS) {
    lockOta();
    s_status.busy = false;
    s_taskRunning = false;
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), "Failed to start OTA check task");
    unlockOta();
    return false;
  }
  return true;
}

bool otaStartInstall(const char *expectedTag, bool confirmed, String &errOut) {
  if (!confirmed) {
    errOut = "Standard confirmation required (confirmed=true)";
    return false;
  }
  if (!expectedTag || !expectedTag[0]) {
    errOut = "Missing expected_tag";
    return false;
  }
  if (s_isSafeFn && !s_isSafeFn()) {
    errOut = "Cannot start OTA while dispenser or engineering command is active";
    return false;
  }

  lockOta();
  if (s_status.busy || s_taskRunning) {
    unlockOta();
    errOut = "OTA task already in progress";
    return false;
  }
  if (!s_candidate.valid || !s_status.manifest_verified) {
    unlockOta();
    errOut = "No verified signed release candidate found; run check first";
    return false;
  }
  if (s_candidate.tag != String(expectedTag)) {
    unlockOta();
    errOut = "Target tag mismatch vs verified candidate";
    return false;
  }
  if (s_candidate.security_version <= (uint32_t)FLOW_TOUCH_SECURITY_VERSION) {
    unlockOta();
    errOut = "Candidate security_version is not newer than running firmware";
    return false;
  }
  if (!psramFound() || ESP.getFreePsram() < s_candidate.fs_size + 65536) {
    unlockOta();
    errOut = "8MB PSRAM required for pre-verified LittleFS OTA not available";
    return false;
  }

  safeCopyStr(s_reqInstallTag, sizeof(s_reqInstallTag), expectedTag);
  safeCopyStr(s_status.phase, sizeof(s_status.phase), "DOWNLOADING_FS");
  s_status.progress = 2;
  s_status.busy = true;
  s_status.safety_blocked = false;
  s_status.last_error[0] = '\0';
  s_taskRunning = true;
  unlockOta();

  BaseType_t ok = xTaskCreatePinnedToCore(
      otaInstallWorkerTask, "ota_install", 16384, nullptr, 1, nullptr, 0);
  if (ok != pdPASS) {
    lockOta();
    s_status.busy = false;
    s_taskRunning = false;
    safeCopyStr(s_status.phase, sizeof(s_status.phase), "ERROR");
    safeCopyStr(s_status.last_error, sizeof(s_status.last_error), "Failed to start OTA install task");
    unlockOta();
    errOut = "Failed to spawn OTA install FreeRTOS task";
    return false;
  }
  return true;
}

void otaGetStatus(OtaStatusSnapshot &out) {
  lockOta();
  s_status.psram_ok = psramFound();
  s_status.free_psram_bytes = psramFound() ? ESP.getFreePsram() : 0;
  s_status.safety_blocked = (s_isSafeFn && !s_isSafeFn());
  out = s_status;
  unlockOta();
}
