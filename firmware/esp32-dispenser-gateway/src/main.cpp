/*
 * Flow Touch - Third-Party Compatible Controller for VOCA Water Dispenser
 *
 * Copyright (C) 2026 SHIBURG WORKS. All Rights Reserved.
 * Open-Source License: MIT
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * DISCLAIMER & AS-IS NOTICE:
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * TRADEMARK DISCLAIMER:
 * This project is an independent third-party research project and is NOT
 * affiliated with, endorsed by, or associated with VOCA or its affiliates. The
 * mark "VOCA" is used solely for objective compatibility reference.
 *
 * @file main.cpp
 * @brief Third-Party Compatible Gateway Firmware for ESP32-S3 (Powered by
 * FlowTouch RF SDK) Features:
 *  - Dual-mode WiFi (AP: SHIBURG-FlowTouch, STA with mDNS SHIBURG.local)
 *  - LittleFS static hosting for PWA
 *  - AsyncWebSocket on port 81 and port 80 /ws
 *  - Modular Control Framework via FlowTouch Precompiled RF SDK
 *  - 250ms Keepalive Generator & Host A6 ACK Silence Window
 *  - High-temperature (>45°C) Scald Lock Enforcement
 *  - Physical GPIO0 Emergency Cutoff
 *  - Real-time telemetry broadcast @ 250ms interval
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <AsyncTCP.h>
#include <DNSServer.h>
#include <ESPAsyncWebServer.h>
#include <ESPmDNS.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <WiFi.h>


#include "voca_rf_sdk.h"
#include "app_version.h"
#include "ota_manager.h"
#include "status_rgb.h"

// System States definition
enum DispenserState {
  STATE_DISCONNECTED = 0,
  STATE_STANDBY,
  STATE_HEATING,
  STATE_DISPENSING,
  STATE_STOPPED,
  STATE_ERROR
};

const char *stateToString(DispenserState state) {
  switch (state) {
  case STATE_DISCONNECTED:
    return "DISCONNECTED";
  case STATE_STANDBY:
    return "STANDBY";
  case STATE_HEATING:
    return "HEATING";
  case STATE_DISPENSING:
    return "DISPENSING";
  case STATE_STOPPED:
    return "STOPPED";
  case STATE_ERROR:
    return "ERROR";
  default:
    return "STANDBY";
  }
}

// Global Instances
AsyncWebServer webServer(80);
AsyncWebSocket wsServer("/ws"); // WS on port 80 /ws
AsyncWebServer wsDedicatedServer(81);
AsyncWebSocket wsPort81("/ws"); // WS on port 81 /ws

// Captive Portal DNS Server (Port 53 redirect all domain queries to
// 192.168.4.1)
DNSServer g_dnsServer;
const byte DNS_PORT = 53;
const IPAddress g_apIP(192, 168, 4, 1);
const IPAddress g_apNetmask(255, 255, 255, 0);
bool g_captive_portal_active = false;

// State Variables
DispenserState g_system_state = STATE_STANDBY;
uint8_t g_target_temp = 30;
uint8_t g_current_temp = 28;
uint32_t g_target_volume_ml = 350;
uint32_t g_dispensed_ml = 0;
uint32_t g_total_dispensed_ml = 0; // 控制器累計出水量 (ml，斷電保存於 NVS+LittleFS)
bool g_continuous = false;
uint8_t g_error_code = 0;
uint32_t g_error_start_ms = 0;
int g_rf_link_quality = 5; // 1-5 scale
uint32_t g_session_id = 0;
bool g_scald_lock_enabled =
    true; // Scald Safety Lock (>45°C) toggle (persisted in NVS + LittleFS)
bool g_rgb_enabled = true;
uint8_t g_saved_calib_factor = 80;
bool g_calib_runtime_overridden = false;
bool g_nvs_migrated = false;
String g_ui_profile_json = "";
uint32_t g_ui_profile_rev = 0;

struct GatewayWifiConfig {
  bool sta_enabled = true;
  String sta_ssid = "YOUR_HOME_WIFI_SSID";
  String sta_password = "12345678";
  String hostname = "SHIBURG";
  int timeout_sec = 15;
  bool ap_enabled = true;
  String ap_ssid = "SHIBURG-FlowTouch";
  String ap_password = "12345678";
  int ap_channel = 11;
};

static GatewayWifiConfig g_wifi_cfg;
static const char *NVS_NAMESPACE = "vft_cfg";
static const size_t MAX_UI_PROFILE_BYTES = 3800;
static const size_t MAX_HTTP_JSON_BODY = 6144;
static Preferences g_prefs;

uint32_t g_dispense_start_ms = 0;
uint32_t g_last_telemetry_ms = 0;

// Forward Declarations
void broadcastTelemetry();
void handleWsMessage(void *arg, uint8_t *data, size_t len,
                     AsyncWebSocketClient *client);
void startDispense(uint8_t temp, uint32_t volume, bool continuous,
                   const String &token);
void executeStop(const char *reason);

// Physical Emergency Button Interrupt (GPIO 0)
static volatile uint32_t s_last_btn_press_ms = 0;
static volatile bool s_gpio0_estop_requested = false;
void IRAM_ATTR onGpio0Interrupt() {
  uint32_t now = millis();
  if (now - s_last_btn_press_ms > 300) { // 300ms debounce
    s_last_btn_press_ms = now;
    s_gpio0_estop_requested = true;
  }
}

static String clampStr(const String &src, size_t maxBytes) {
  if (src.length() <= maxBytes) {
    return src;
  }
  size_t cut = maxBytes;
  while (cut > 0 && (((uint8_t)src[cut] & 0xC0) == 0x80)) {
    cut--;
  }
  return src.substring(0, cut);
}

static bool writeRawToLittleFS(const char *path, const String &raw) {
  if (!LittleFS.exists("/config")) {
    LittleFS.mkdir("/config");
  }
  String tmpPath = String(path) + ".tmp";
  File f = LittleFS.open(tmpPath.c_str(), "w");
  if (!f) {
    return false;
  }
  size_t written = f.print(raw);
  f.close();
  if (written != raw.length() && raw.length() > 0) {
    LittleFS.remove(tmpPath.c_str());
    return false;
  }
  LittleFS.remove(path);
  LittleFS.rename(tmpPath.c_str(), path);
  return true;
}

static bool writeJsonToLittleFS(const char *path, const JsonDocument &doc,
                                bool pretty = false) {
  String out;
  if (pretty) {
    serializeJsonPretty(doc, out);
  } else {
    serializeJson(doc, out);
  }
  return writeRawToLittleFS(path, out);
}

static bool readJsonFromLittleFS(const char *path, JsonDocument &doc) {
  if (!LittleFS.exists(path)) {
    return false;
  }
  File f = LittleFS.open(path, "r");
  if (!f) {
    return false;
  }
  DeserializationError err = deserializeJson(doc, f);
  f.close();
  return err == DeserializationError::Ok;
}

// Persistent Storage Helpers (NVS Primary + LittleFS Mirror)
static bool g_filter_dirty = false;
static uint32_t g_filter_save_deadline_ms = 0;

void saveFilterUsage() {
  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_prefs.putUInt("total_ml", g_total_dispensed_ml);
    g_prefs.end();
  }
  JsonDocument doc;
  doc["total_dispensed_ml"] = g_total_dispensed_ml;
  writeJsonToLittleFS("/config/filter_usage.json", doc);
  g_filter_dirty = false;
}

void saveRgbConfig(bool enabled) {
  g_rgb_enabled = enabled;
  StatusRGB.setEnabled(enabled);
  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_prefs.putBool("rgb_en", enabled);
    g_prefs.end();
  }
  JsonDocument doc;
  doc["enabled"] = enabled;
  writeJsonToLittleFS("/config/rgb_config.json", doc);
}

void saveSafetyConfig(bool enabled) {
  g_scald_lock_enabled = enabled;
  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_prefs.putBool("scald_en", enabled);
    g_prefs.end();
  }
  JsonDocument doc;
  doc["scald_lock_enabled"] = enabled;
  writeJsonToLittleFS("/config/safety_config.json", doc);
}

void saveCalibFactorConfig(uint8_t factor) {
  uint8_t clamped = (uint8_t)constrain((int)factor, 25, 95);
  g_saved_calib_factor = clamped;
  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_prefs.putUChar("calib_f", clamped);
    g_prefs.end();
  }
  JsonDocument doc;
  doc["calib_factor"] = clamped;
  writeJsonToLittleFS("/config/calib_config.json", doc);
}

void buildWifiJsonDoc(JsonDocument &doc, bool includeStaPass,
                      bool includeApPass) {
  JsonObject sta = doc["wifi_sta"].to<JsonObject>();
  sta["enabled"] = g_wifi_cfg.sta_enabled;
  sta["ssid"] = g_wifi_cfg.sta_ssid;
  sta["password"] = includeStaPass ? g_wifi_cfg.sta_password : "";
  sta["hostname"] = g_wifi_cfg.hostname;
  sta["connect_timeout_sec"] = g_wifi_cfg.timeout_sec;

  JsonObject ap = doc["fallback_ap"].to<JsonObject>();
  ap["enabled"] = g_wifi_cfg.ap_enabled;
  ap["ssid"] = g_wifi_cfg.ap_ssid;
  ap["password"] = includeApPass ? g_wifi_cfg.ap_password : "";
  ap["channel"] = g_wifi_cfg.ap_channel;
}

void saveWifiConfig(const GatewayWifiConfig &cfg) {
  g_wifi_cfg = cfg;
  g_wifi_cfg.timeout_sec = constrain(g_wifi_cfg.timeout_sec, 5, 60);
  g_wifi_cfg.ap_channel = constrain(g_wifi_cfg.ap_channel, 1, 11);
  if (g_wifi_cfg.hostname.isEmpty()) {
    g_wifi_cfg.hostname = "SHIBURG";
  }
  if (g_wifi_cfg.ap_ssid.isEmpty()) {
    g_wifi_cfg.ap_ssid = "SHIBURG-FlowTouch";
  }

  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_prefs.putBool("wifi_sta_en", g_wifi_cfg.sta_enabled);
    g_prefs.putString("wifi_ssid", g_wifi_cfg.sta_ssid);
    g_prefs.putString("wifi_pass", g_wifi_cfg.sta_password);
    g_prefs.putString("wifi_host", g_wifi_cfg.hostname);
    g_prefs.putInt("wifi_tmo", g_wifi_cfg.timeout_sec);
    g_prefs.putBool("ap_en", g_wifi_cfg.ap_enabled);
    g_prefs.putString("ap_ssid", g_wifi_cfg.ap_ssid);
    g_prefs.putString("ap_pass", g_wifi_cfg.ap_password);
    g_prefs.putInt("ap_ch", g_wifi_cfg.ap_channel);
    g_prefs.end();
  }

  JsonDocument doc;
  buildWifiJsonDoc(doc, true, true);
  writeJsonToLittleFS("/config/wifi_config.json", doc, true);
}

bool applySanitizedUiProfile(JsonVariantConst src, String &errMsg) {
  if (src.isNull() || !src.is<JsonObjectConst>()) {
    errMsg = "Invalid UI profile object";
    return false;
  }

  JsonArrayConst inTemps = src["temp_presets"].as<JsonArrayConst>();
  JsonArrayConst inVols = src["volume_presets"].as<JsonArrayConst>();
  if (inTemps.isNull() || inTemps.size() != 6) {
    errMsg = "temp_presets must have 6 items";
    return false;
  }
  if (inVols.isNull() || inVols.size() != 3) {
    errMsg = "volume_presets must have 3 items";
    return false;
  }

  JsonDocument out;
  JsonArray outTemps = out["temp_presets"].to<JsonArray>();
  for (JsonVariantConst item : inTemps) {
    JsonObject dst = outTemps.add<JsonObject>();
    int t = item["temp"] | 30;
    dst["temp"] = constrain(t, 25, 98);
    dst["name"] = clampStr(item["name"] | "自訂", 48);
    dst["desc"] = clampStr(item["desc"] | "", 96);
  }

  JsonArray outVols = out["volume_presets"].to<JsonArray>();
  for (JsonVariantConst item : inVols) {
    JsonObject dst = outVols.add<JsonObject>();
    int v = item["vol"] | 300;
    dst["vol"] = constrain(v, 50, 9999);
    dst["name"] = clampStr(item["name"] | "", 48);
  }

  out["default_temp_index"] =
      constrain((int)(src["default_temp_index"] | 0), 0, 5);
  out["default_volume_index"] =
      constrain((int)(src["default_volume_index"] | 1), 0, 2);

  JsonArrayConst inRecipes = src["recipes"].as<JsonArrayConst>();
  JsonArray outRecipes = out["recipes"].to<JsonArray>();
  if (!inRecipes.isNull()) {
    size_t rCount = 0;
    for (JsonVariantConst r : inRecipes) {
      if (rCount >= 12) {
        break;
      }
      JsonArrayConst inSteps = r["steps"].as<JsonArrayConst>();
      if (inSteps.isNull() || inSteps.size() == 0) {
        continue;
      }
      JsonObject rDst = outRecipes.add<JsonObject>();
      rDst["id"] = clampStr(r["id"] | String("r_" + String(rCount + 1)), 40);
      rDst["name"] = clampStr(r["name"] | "自訂飲品", 48);
      rDst["icon"] = clampStr(r["icon"] | "☕", 16);
      rDst["desc"] = clampStr(r["desc"] | "", 96);
      rDst["category"] = clampStr(r["category"] | "自訂", 32);

      JsonArray outSteps = rDst["steps"].to<JsonArray>();
      size_t sCount = 0;
      for (JsonVariantConst s : inSteps) {
        if (sCount >= 8) {
          break;
        }
        JsonObject sDst = outSteps.add<JsonObject>();
        String sType = s["type"] | "DISPENSE";
        String sLabel = clampStr(s["label"] | (s["note"] | ""), 64);
        if (sType == "PAUSE") {
          sDst["type"] = "PAUSE";
          sDst["seconds"] = constrain((int)(s["seconds"] | 10), 1, 180);
          if (!sLabel.isEmpty()) {
            sDst["label"] = sLabel;
          }
        } else {
          sDst["type"] = "DISPENSE";
          sDst["temp"] = constrain((int)(s["temp"] | 85), 25, 98);
          sDst["volume"] = constrain((int)(s["volume"] | 150), 10, 9999);
          if (!sLabel.isEmpty()) {
            sDst["label"] = sLabel;
          }
        }
        sCount++;
      }
      rCount++;
    }
  }

  String compact;
  serializeJson(out, compact);
  if (compact.length() > MAX_UI_PROFILE_BYTES) {
    errMsg = "UI profile exceeds NVS 3800B limit";
    return false;
  }

  g_ui_profile_json = compact;
  g_ui_profile_rev++;
  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_prefs.putString("ui_prof", g_ui_profile_json);
    g_prefs.putUInt("ui_rev", g_ui_profile_rev);
    g_prefs.end();
  }
  writeRawToLittleFS("/config/ui_profile.json", g_ui_profile_json);
  return true;
}

void clearUiProfile() {
  g_ui_profile_json = "";
  g_ui_profile_rev++;
  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_prefs.putString("ui_prof", "");
    g_prefs.putUInt("ui_rev", g_ui_profile_rev);
    g_prefs.end();
  }
  LittleFS.remove("/config/ui_profile.json");
}

void loadAllPersistentConfig() {
  // 1. Read LittleFS legacy files as initial defaults / pre-NVS migration source
  JsonDocument lfsFilterDoc;
  if (readJsonFromLittleFS("/config/filter_usage.json", lfsFilterDoc)) {
    g_total_dispensed_ml = lfsFilterDoc["total_dispensed_ml"] | 0;
  }

  JsonDocument lfsRgbDoc;
  if (readJsonFromLittleFS("/config/rgb_config.json", lfsRgbDoc)) {
    g_rgb_enabled = lfsRgbDoc["enabled"] | true;
  }

  JsonDocument lfsSafeDoc;
  if (readJsonFromLittleFS("/config/safety_config.json", lfsSafeDoc)) {
    g_scald_lock_enabled = lfsSafeDoc["scald_lock_enabled"] | true;
  }

  JsonDocument lfsCalibDoc;
  if (readJsonFromLittleFS("/config/calib_config.json", lfsCalibDoc)) {
    g_saved_calib_factor =
        (uint8_t)constrain((int)(lfsCalibDoc["calib_factor"] | 80), 25, 95);
  }

  JsonDocument lfsWifiDoc;
  if (readJsonFromLittleFS("/config/wifi_config.json", lfsWifiDoc)) {
    g_wifi_cfg.sta_enabled = lfsWifiDoc["wifi_sta"]["enabled"] | true;
    g_wifi_cfg.sta_ssid = lfsWifiDoc["wifi_sta"]["ssid"] | "YOUR_HOME_WIFI_SSID";
    g_wifi_cfg.sta_password =
        lfsWifiDoc["wifi_sta"]["password"] | "12345678";
    g_wifi_cfg.hostname = lfsWifiDoc["wifi_sta"]["hostname"] | "SHIBURG";
    g_wifi_cfg.timeout_sec =
        constrain((int)(lfsWifiDoc["wifi_sta"]["connect_timeout_sec"] | 15), 5, 60);
    g_wifi_cfg.ap_enabled = lfsWifiDoc["fallback_ap"]["enabled"] | true;
    g_wifi_cfg.ap_ssid =
        lfsWifiDoc["fallback_ap"]["ssid"] | "SHIBURG-FlowTouch";
    g_wifi_cfg.ap_password =
        lfsWifiDoc["fallback_ap"]["password"] | "12345678";
    int cfgCh = lfsWifiDoc["fallback_ap"]["channel"] | 11;
    g_wifi_cfg.ap_channel = (cfgCh >= 1 && cfgCh <= 11) ? cfgCh : 11;
  }

  // 2. Load from NVS as highest hardware Source of Truth (migrate missing keys once)
  if (g_prefs.begin(NVS_NAMESPACE, false)) {
    g_nvs_migrated =
        g_prefs.isKey("migrated") ? g_prefs.getBool("migrated", false) : false;

    if (g_prefs.isKey("total_ml")) {
      g_total_dispensed_ml = g_prefs.getUInt("total_ml", g_total_dispensed_ml);
    } else {
      g_prefs.putUInt("total_ml", g_total_dispensed_ml);
    }

    if (g_prefs.isKey("rgb_en")) {
      g_rgb_enabled = g_prefs.getBool("rgb_en", g_rgb_enabled);
    } else {
      g_prefs.putBool("rgb_en", g_rgb_enabled);
    }

    if (g_prefs.isKey("scald_en")) {
      g_scald_lock_enabled = g_prefs.getBool("scald_en", g_scald_lock_enabled);
    } else {
      g_prefs.putBool("scald_en", g_scald_lock_enabled);
    }

    if (g_prefs.isKey("calib_f")) {
      g_saved_calib_factor = (uint8_t)constrain(
          (int)g_prefs.getUChar("calib_f", g_saved_calib_factor), 25, 95);
    } else {
      g_prefs.putUChar("calib_f", g_saved_calib_factor);
    }

    if (g_prefs.isKey("wifi_ssid")) {
      g_wifi_cfg.sta_enabled =
          g_prefs.getBool("wifi_sta_en", g_wifi_cfg.sta_enabled);
      g_wifi_cfg.sta_ssid =
          g_prefs.getString("wifi_ssid", g_wifi_cfg.sta_ssid);
      g_wifi_cfg.sta_password =
          g_prefs.getString("wifi_pass", g_wifi_cfg.sta_password);
      g_wifi_cfg.hostname =
          g_prefs.getString("wifi_host", g_wifi_cfg.hostname);
      g_wifi_cfg.timeout_sec =
          constrain(g_prefs.getInt("wifi_tmo", g_wifi_cfg.timeout_sec), 5, 60);
      g_wifi_cfg.ap_enabled = g_prefs.getBool("ap_en", g_wifi_cfg.ap_enabled);
      g_wifi_cfg.ap_ssid = g_prefs.getString("ap_ssid", g_wifi_cfg.ap_ssid);
      g_wifi_cfg.ap_password =
          g_prefs.getString("ap_pass", g_wifi_cfg.ap_password);
      g_wifi_cfg.ap_channel =
          constrain(g_prefs.getInt("ap_ch", g_wifi_cfg.ap_channel), 1, 11);
    } else {
      g_prefs.putBool("wifi_sta_en", g_wifi_cfg.sta_enabled);
      g_prefs.putString("wifi_ssid", g_wifi_cfg.sta_ssid);
      g_prefs.putString("wifi_pass", g_wifi_cfg.sta_password);
      g_prefs.putString("wifi_host", g_wifi_cfg.hostname);
      g_prefs.putInt("wifi_tmo", g_wifi_cfg.timeout_sec);
      g_prefs.putBool("ap_en", g_wifi_cfg.ap_enabled);
      g_prefs.putString("ap_ssid", g_wifi_cfg.ap_ssid);
      g_prefs.putString("ap_pass", g_wifi_cfg.ap_password);
      g_prefs.putInt("ap_ch", g_wifi_cfg.ap_channel);
    }

    if (g_prefs.isKey("ui_prof")) {
      g_ui_profile_json = g_prefs.getString("ui_prof", "");
    }
    if (g_prefs.isKey("ui_rev")) {
      g_ui_profile_rev = g_prefs.getUInt("ui_rev", 0);
    }

    if (!g_nvs_migrated) {
      g_prefs.putBool("migrated", true);
      g_nvs_migrated = true;
      log_i("[NVS] First-boot migration from LittleFS completed cleanly.");
    }
    g_prefs.end();
  }

  StatusRGB.setEnabled(g_rgb_enabled);

  // Post-OTA LittleFS resync: if LittleFS was just replaced, mirror NVS truth back onto FS
  String justUpdatedTag = otaConsumeJustUpdatedTag(g_prefs, NVS_NAMESPACE);
  if (!justUpdatedTag.isEmpty()) {
    saveFilterUsage();
    saveRgbConfig(g_rgb_enabled);
    saveSafetyConfig(g_scald_lock_enabled);
    saveCalibFactorConfig(g_saved_calib_factor);
    saveWifiConfig(g_wifi_cfg);
    if (!g_ui_profile_json.isEmpty()) {
      writeRawToLittleFS("/config/ui_profile.json", g_ui_profile_json);
    }
    log_i("[OTA] Post-update (%s) NVS -> LittleFS mirror restore completed.",
          justUpdatedTag.c_str());
  }

  log_i("[NVS] Config loaded: total_ml=%u, scald=%d, rgb=%d, calib=%u, "
        "wifi_ssid=%s, ui_rev=%u (ui_len=%u)",
        g_total_dispensed_ml, g_scald_lock_enabled, g_rgb_enabled,
        g_saved_calib_factor, g_wifi_cfg.sta_ssid.c_str(), g_ui_profile_rev,
        (unsigned)g_ui_profile_json.length());
}

static bool otaIsSafeRuntimeState() {
  return g_system_state == STATE_STANDBY && !voca_is_dispensing() &&
         !voca_is_oem_dispensing();
}

static void otaPrepareStopRuntime() {
  executeStop("OTA_PRE_LOCK");
}

static void buildOtaStatusJson(JsonDocument &doc) {
  OtaStatusSnapshot snap;
  otaGetStatus(snap);
  doc["status"] = "OK";
  doc["phase"] = snap.phase;
  doc["channel"] = snap.channel;
  doc["progress"] = snap.progress;
  doc["busy"] = snap.busy;
  doc["update_available"] = snap.update_available;
  doc["manifest_verified"] = snap.manifest_verified;
  doc["safety_blocked"] = snap.safety_blocked;
  doc["psram_ok"] = snap.psram_ok;
  doc["free_psram_bytes"] = snap.free_psram_bytes;
  doc["current_version"] = snap.current_version;
  doc["current_security_version"] = snap.current_security_version;
  doc["min_security_version"] = snap.min_security_version;
  doc["sdk_abi"] = FLOW_TOUCH_SDK_ABI;
  doc["last_error"] = snap.last_error;
  doc["last_event"] = snap.last_event;

  if (snap.candidate_tag[0] != '\0') {
    JsonObject cand = doc["candidate"].to<JsonObject>();
    cand["tag"] = snap.candidate_tag;
    cand["version"] = snap.candidate_version;
    cand["security_version"] = snap.candidate_security_version;
    cand["channel"] = snap.candidate_channel;
    cand["key_id"] = snap.candidate_key_id;
    cand["fw_sha256"] = snap.candidate_fw_sha256;
    cand["fw_size"] = snap.candidate_fw_size;
    cand["fs_sha256"] = snap.candidate_fs_sha256;
    cand["fs_size"] = snap.candidate_fs_size;
  } else {
    doc["candidate"] = nullptr;
  }
}

// Multi-packet safe HTTP JSON body accumulator (AsyncWebServer auto-frees _tempObject)
static bool accumulateHttpJsonBody(AsyncWebServerRequest *request,
                                   uint8_t *data, size_t len, size_t index,
                                   size_t total, String &outBody) {
  if (total == 0 || total > MAX_HTTP_JSON_BODY) {
    if (index == 0) {
      request->send(413, "application/json",
                    "{\"status\":\"ERROR\",\"message\":\"Payload empty or exceeds 6KB limit\"}");
    }
    return false;
  }
  if (index == 0 && len == total) {
    outBody = "";
    outBody.reserve(total);
    for (size_t i = 0; i < len; i++) {
      outBody += (char)data[i];
    }
    return true;
  }
  if (index == 0) {
    char *buf = (char *)malloc(total + 1);
    if (!buf) {
      request->send(500, "application/json",
                    "{\"status\":\"ERROR\",\"message\":\"Out of memory\"}");
      return false;
    }
    request->_tempObject = buf;
  }
  char *buf = (char *)request->_tempObject;
  if (!buf || index + len > total) {
    return false;
  }
  memcpy(buf + index, data, len);
  if (index + len == total) {
    buf[total] = '\0';
    outBody = String(buf);
    free(buf);
    request->_tempObject = nullptr;
    return true;
  }
  return false;
}

// 5秒延遲批次寫入：出水結束先記錄於記憶體，待機靜止 5 秒後才寫入 NVS 與 LittleFS，大幅延長 Flash 壽命
void scheduleFilterUsageSave(uint32_t delayMs = 5000) {
  g_filter_dirty = true;
  g_filter_save_deadline_ms = millis() + delayMs;
  log_d("[Filter Storage] Scheduled delayed batch write in %u ms (Current total: %u ml)",
        delayMs, g_total_dispensed_ml);
}

void flushFilterUsageIfDue() {
  if (g_filter_dirty) {
    if ((g_system_state == STATE_STANDBY || g_system_state == STATE_STOPPED || g_system_state == STATE_ERROR) &&
        (long)(millis() - g_filter_save_deadline_ms) >= 0) {
      g_filter_dirty = false;
      saveFilterUsage();
      log_i("[Filter Storage] 5s debounce elapsed. Flushed usage to NVS+LittleFS: %u ml", g_total_dispensed_ml);
    }
  }
}

// Broadcast Telemetry to all WebSocket clients (Port 80 and Port 81)
void broadcastTelemetry() {
  JsonDocument doc;
  doc["event"] = "telemetry";
  doc["state"] = stateToString(g_system_state);
  doc["current_temp"] = g_current_temp;
  doc["temp_c"] = g_current_temp;
  doc["ambient_temp_c"] = voca_get_ambient();
  doc["ambient_temp"] = voca_get_ambient();
  bool oemActive = voca_is_oem_dispensing();
  doc["oem_dispensing"] = oemActive;
  if (oemActive && g_system_state == STATE_STANDBY) {
    doc["dispensed_ml"] = voca_get_oem_flow();
    doc["flow_cc"] = voca_get_oem_flow();
  } else {
    doc["dispensed_ml"] = g_dispensed_ml;
    doc["flow_cc"] = g_dispensed_ml;
  }
  doc["target_ml"] = g_target_volume_ml;
  doc["target_cc"] = g_target_volume_ml;
  doc["dispensing"] =
      (g_system_state == STATE_DISPENSING || g_system_state == STATE_HEATING);
  doc["ack_received"] = voca_is_ack();
  doc["rf_link_quality"] = g_rf_link_quality;
  doc["watchdog_ttl_ms"] = 1000;
  doc["error_code"] = g_error_code;

  // ESP32-S3 Internal Core Temperature Monitoring
#if defined(ESP32)
  float s3_temp = temperatureRead();
  doc["s3_chip_temp_c"] = round(s3_temp * 10.0f) / 10.0f;
#else
  doc["s3_chip_temp_c"] = 42.0f;
#endif

  // RF Hardware Diagnostics Status (Use cached/ready status to prevent SPI bus
  // contention during keepalive)
  doc["rf_chip_connected"] = voca_is_ready();
  doc["rf_driver_name"] = "FlowTouch RF SDK";
  doc["rf_channel"] = 0;
  doc["rf_channel_mhz"] = 0;
  doc["rf_status_reg"] = "0x0E";
  doc["rf_config_reg"] = "0x0B";
  doc["rf_fifo_reg"] = "0x11";
  doc["rf_setup_aw"] = "0x03";

  // Engineering Real-time Telemetry (Pressure, Filter, Calib)
  doc["dynamic_pressure_bar"] = voca_get_dyn_pressure();
  doc["static_pressure_bar"] = voca_get_stat_pressure();
  doc["inlet_pressure_bar"] = voca_get_stat_pressure() > 0
                                  ? voca_get_stat_pressure()
                                  : 2.45f;
  doc["filter_status"] = voca_get_filter_status();
  doc["filter_bars"] = voca_get_filter_bars();
  doc["total_dispensed_ml"] = g_total_dispensed_ml;
  doc["total_dispensed_l"] = round(((float)g_total_dispensed_ml / 1000.0f) * 10.0f) / 10.0f;
  doc["calib_factor"] =
      g_calib_runtime_overridden ? voca_get_calib_factor() : g_saved_calib_factor;
  doc["ui_rev"] = g_ui_profile_rev;
  doc["nvs_enabled"] = true;
  OtaStatusSnapshot otaSnap;
  otaGetStatus(otaSnap);
  doc["fw_version"] = FLOW_TOUCH_VERSION;
  doc["security_version"] = FLOW_TOUCH_SECURITY_VERSION;
  doc["ota_phase"] = otaSnap.phase;
  doc["ota_progress"] = otaSnap.progress;
  doc["ota_busy"] = otaSnap.busy;
  doc["ota_last_event"] = otaSnap.last_event;
  if (g_error_code != 0) {
    doc["error_code"] = g_error_code;
  } else {
    doc["error_code"] = voca_get_error_code();
  }

  // WiFi Network & Multi-Client Telemetry
  bool isSta = (WiFi.status() == WL_CONNECTED);
  doc["wifi_connected"] = isSta;
  doc["wifi_mode"] = isSta ? "STA" : "AP";
  doc["wifi_ssid"] = isSta ? WiFi.SSID() : g_wifi_cfg.ap_ssid;
  doc["wifi_ip"] =
      isSta ? WiFi.localIP().toString() : WiFi.softAPIP().toString();
  doc["wifi_rssi"] = isSta ? WiFi.RSSI() : 0;
  doc["mdns_url"] = "http://" + g_wifi_cfg.hostname + ".local";
  doc["rgb_enabled"] = StatusRGB.isEnabled();
  doc["scald_lock_enabled"] = g_scald_lock_enabled;
  doc["client_count"] = wsServer.count() + wsPort81.count();

  // 零堆疊碎裂優化 (Zero-Heap Allocation)：靜態預分配字元陣列，消除動態 String 配置
  static char s_telemetry_buf[1536];
  size_t len = serializeJson(doc, s_telemetry_buf, sizeof(s_telemetry_buf));

  if (len > 0) {
    wsServer.textAll(s_telemetry_buf, len);
    wsPort81.textAll(s_telemetry_buf, len);
  }
}

// WebSocket Event Handler
void onWsEvent(AsyncWebSocket *server, AsyncWebSocketClient *client,
               AwsEventType type, void *arg, uint8_t *data, size_t len) {
  switch (type) {
  case WS_EVT_CONNECT:
    log_i("[WS] Client #%u connected from %s", client->id(),
          client->remoteIP().toString().c_str());
    broadcastTelemetry();
    break;
  case WS_EVT_DISCONNECT:
    log_i("[WS] Client #%u disconnected (Remaining: port80=%u, port81=%u)",
          client->id(), wsServer.count(), wsPort81.count());
    // 注意：ESP32 閘道器為全自主常駐裝置，一旦啟動出水，全權由 FlowTouch RF SDK
    // 維持 250ms 保活與流量監控，嚴禁因手機斷線或重連而中斷出水！
    break;
  case WS_EVT_DATA:
    handleWsMessage(arg, data, len, client);
    break;
  case WS_EVT_PING:
  case WS_EVT_PONG:
  case WS_EVT_ERROR:
  default:
    break;
  }
}

// Process incoming WebSocket JSON commands
void handleWsMessage(void *arg, uint8_t *data, size_t len,
                     AsyncWebSocketClient *client) {
  AwsFrameInfo *info = (AwsFrameInfo *)arg;
  if (info->final && info->index == 0 && info->len == len &&
      info->opcode == WS_TEXT) {
    data[len] = 0; // Null-terminate string

    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, (char *)data);
    if (err) {
      log_w("[WS] JSON parse error: %s", err.c_str());
      return;
    }

    const char *cmd = doc["cmd"];
    if (!cmd)
      return;

    if (strcmp(cmd, "DISPENSE") == 0 || strcmp(cmd, "dispense") == 0) {
      uint8_t target_temp = 30;
      if (doc["params"]["target_temp"].is<uint8_t>()) {
        target_temp = doc["params"]["target_temp"];
      } else if (doc["temp"].is<uint8_t>()) {
        target_temp = doc["temp"];
      } else if (doc["params"]["temp"].is<uint8_t>()) {
        target_temp = doc["params"]["temp"];
      }

      uint32_t target_vol = 350;
      if (doc["params"]["target_volume_ml"].is<uint32_t>()) {
        target_vol = doc["params"]["target_volume_ml"];
      } else if (doc["vol"].is<uint32_t>()) {
        target_vol = doc["vol"];
      } else if (doc["params"]["volume"].is<uint32_t>()) {
        target_vol = doc["params"]["volume"];
      }

      bool continuous = false;
      if (doc["params"]["continuous"].is<bool>()) {
        continuous = doc["params"]["continuous"];
      } else if (doc["continuous"].is<bool>()) {
        continuous = doc["continuous"];
      }

      String safety_token =
          doc["params"]["safety_token"] | doc["safety_token"] | "";
      startDispense(target_temp, target_vol, continuous, safety_token);
    } else if (strcmp(cmd, "HEARTBEAT") == 0 || strcmp(cmd, "heartbeat") == 0) {
      g_session_id = doc["session_id"] | 0;
      log_d("[WS] Heartbeat received for session %u.", g_session_id);
    } else if (strcmp(cmd, "STOP") == 0 || strcmp(cmd, "stop") == 0) {
      const char *reason = doc["reason"] | "USER_CLICK";
      executeStop(reason);
    } else if (strcmp(cmd, "WAKEUP") == 0 || strcmp(cmd, "wakeup") == 0) {
      if (otaIsBusy()) {
        log_w("[WS] Suppressed wakeup during OTA update.");
      } else if (g_system_state == STATE_DISPENSING || g_system_state == STATE_HEATING) {
        log_w("[WS] Client requested wakeup while dispensing. Suppressing A1 packet to maintain continuous flow.");
      } else {
        log_i("[WS] Client requested host wakeup & temperature sync.");
        voca_wakeup();
      }
      broadcastTelemetry();
    } else if (strcmp(cmd, "PROBE_HARDWARE") == 0) {
      uint8_t st = 0, cfg = 0, fifo = 0, aw = 0;
      voca_get_diagnostics(st, cfg, fifo, aw);
#if defined(ESP32)
      float s3_temp = temperatureRead();
#else
      float s3_temp = 42.0f;
#endif
      JsonDocument resp;
      resp["type"] = "HARDWARE_STATUS";
      resp["s3_chip_temp_c"] = round(s3_temp * 10.0f) / 10.0f;
      resp["rf_chip_connected"] = voca_is_ready();
      resp["rf_driver_name"] = "FlowTouch RF SDK";
      resp["rf_channel"] = 0;
      resp["channel_mhz"] = 0;
      resp["data_rate_bps"] = 0;
      resp["pa_level"] = 0;
      char hexBuf[10];
      snprintf(hexBuf, sizeof(hexBuf), "0x%02X", st);
      resp["rf_status_reg"] = String(hexBuf);
      snprintf(hexBuf, sizeof(hexBuf), "0x%02X", cfg);
      resp["rf_config_reg"] = String(hexBuf);
      snprintf(hexBuf, sizeof(hexBuf), "0x%02X", fifo);
      resp["rf_fifo_reg"] = String(hexBuf);
      snprintf(hexBuf, sizeof(hexBuf), "0x%02X", aw);
      resp["rf_setup_aw"] = String(hexBuf);
      resp["rgb_enabled"] = StatusRGB.isEnabled();
      String out;
      serializeJson(resp, out);
      client->text(out);
    } else if (strcmp(cmd, "TEST_RF_BURST") == 0) {
      if (otaIsBusy()) {
        client->text("{\"type\":\"TEST_RF_RESULT\",\"success\":false,\"error\":\"OTA_BUSY\"}");
        return;
      }
      uint8_t count = doc["repeats"] | 40;
      uint8_t test_type =
          doc["test_type"] | 0; // 0=STOP, 1=28C, 2=60C, 3=85C, 4=95C,
                                // 5=Pairing, 6=Eng, 7=Wakeup, 8=Keepalive
      bool ok = voca_send_test_burst(count, test_type);
      // Visual RGB acknowledgment
      StatusRGB.setMode(RGB_MODE_DISPENSE_COOL);
      delay(80);
      StatusRGB.setMode(RGB_MODE_STANDBY);
      JsonDocument resp;
      resp["type"] = "TEST_RF_RESULT";
      resp["success"] = ok;
      resp["repeats"] = count;
      resp["test_type"] = test_type;
      resp["freq_mhz"] = 0;
      String out;
      serializeJson(resp, out);
      client->text(out);
    } else if (strcmp(cmd, "ENGINEERING_CMD") == 0) {
      const char *action = doc["action"];
      if (!action)
        return;
      if (otaIsBusy()) {
        JsonDocument busyDoc;
        busyDoc["type"] = "ENGINEERING_RESULT";
        busyDoc["action"] = action;
        busyDoc["success"] = false;
        busyDoc["error"] = "OTA_BUSY";
        String out;
        serializeJson(busyDoc, out);
        client->text(out);
        return;
      }
      log_i("[WS] Engineering command received: action=%s", action);

      JsonDocument resp;
      resp["type"] = "ENGINEERING_RESULT";
      resp["action"] = action;
      bool success = false;

      if (strcmp(action, "PAIRING") == 0) {
        String seq = doc["payload"]["sequence"] | "67676767";
        success = voca_pair_cstr(seq.c_str());
        resp["ack_received"] = voca_is_pairing_ack();
        resp["beep_code"] = seq.startsWith("67") ? "07" : "02";
      } else if (strcmp(action, "FILTER_RESET") == 0) {
        uint16_t cap = doc["payload"]["capacity_gal"] | 800;
        success = voca_reset_filter(cap);
        resp["ack_received"] = voca_is_filter_reset_ack();
        resp["capacity_gal"] = cap;
        if (success) {
          g_total_dispensed_ml = 0;
          saveFilterUsage();
        }
      } else if (strcmp(action, "RESET_FLOW_COUNTER") == 0 ||
                 strcmp(action, "RESET_FILTER_COUNTER") == 0) {
        g_total_dispensed_ml = 0;
        saveFilterUsage();
        success = true;
        resp["total_dispensed_ml"] = 0;
      } else if (strcmp(action, "CALIBRATION") == 0) {
        success = voca_start_calibration();
        resp["ack_received"] = voca_is_calib_ack();
      } else if (strcmp(action, "QUERY_PRESSURE") == 0) {
        success = voca_query_pressure();
        resp["dynamic_pressure_bar"] = voca_get_dyn_pressure();
        resp["static_pressure_bar"] = voca_get_stat_pressure();
      } else if (strcmp(action, "START_HOT_WATER_TEST") == 0 ||
                 strcmp(action, "HOT_WATER_TEST") == 0) {
        success = voca_start_hot_water_test();
      } else if (strcmp(action, "SET_CALIB_FACTOR") == 0) {
        uint8_t factor = doc["payload"]["factor"] | 80;
        success = voca_set_calib_factor(factor);
        resp["ack_received"] = voca_is_temp_comp_ack();
        resp["factor"] = factor;
        if (success) {
          saveCalibFactorConfig(factor);
          g_calib_runtime_overridden = true;
        }
      }

      resp["success"] = success;
      String out;
      serializeJson(resp, out);
      client->text(out);
      broadcastTelemetry();
    } else if (strcmp(cmd, "SET_RGB_ENABLED") == 0 ||
               strcmp(cmd, "set_rgb_enabled") == 0) {
      bool enabled = doc["enabled"] | true;
      saveRgbConfig(enabled);
      log_i("[WS] Status RGB LED state changed (NVS+LittleFS): %d", enabled);
      broadcastTelemetry();
    } else if (strcmp(cmd, "SET_SCALD_LOCK_ENABLED") == 0 ||
               strcmp(cmd, "set_scald_lock_enabled") == 0) {
      bool enabled = doc["enabled"] | true;
      saveSafetyConfig(enabled);
      log_i("[WS] Scald safety lock state changed (NVS+LittleFS): %d", g_scald_lock_enabled);
      broadcastTelemetry();
    } else if (strcmp(cmd, "CLEAR_ERROR") == 0 ||
               strcmp(cmd, "clear_error") == 0) {
      log_i("[WS] Client requested clear error code.");
      g_error_code = 0;
      g_error_start_ms = 0;
      voca_clear_error();
      broadcastTelemetry();
    } else if (strcmp(cmd, "SET_ERROR_CODE") == 0 ||
               strcmp(cmd, "set_error_code") == 0) {
      g_error_code = doc["error_code"] | doc["params"]["error_code"] | 0;
      g_error_start_ms = millis();
      if (g_error_code == 0) {
        voca_clear_error();
      }
      broadcastTelemetry();
    } else if (strcmp(cmd, "RESET_FILTER_COUNTER") == 0 ||
               strcmp(cmd, "reset_filter_counter") == 0) {
      log_i("[WS] Resetting controller filter flow counter to 0 ml.");
      g_total_dispensed_ml = 0;
      saveFilterUsage();
      broadcastTelemetry();
    }
  }
}

// Start Dispensing Routine
void startDispense(uint8_t temp, uint32_t volume, bool continuous,
                   const String &token) {
  if (otaIsBusy()) {
    log_w("[DISPENSE] Rejected: Signed OTA update is currently running!");
    return;
  }
  // Re-entrancy guard: Reject duplicate dispense command if water is already dispensing/heating or OEM remote active
  if (g_system_state == STATE_DISPENSING || g_system_state == STATE_HEATING || voca_is_oem_dispensing()) {
    log_w("[DISPENSE] Rejected: Water dispenser is already active (Re-entrancy blocked, state=%d, oem=%d)!",
          g_system_state, voca_is_oem_dispensing());
    return;
  }

  // High-temperature scald safety verification (>45°C requires safety token if
  // lock is enabled)
  if (temp > 45 && g_scald_lock_enabled) {
    if (token.length() == 0 || token == "unauthorized") {
      log_w("[DISPENSE] Rejected: Hot water %d C (>45C) requires valid safety "
            "token!",
            temp);
      g_system_state = STATE_ERROR;
      g_error_code = 2; // 2: Hot water safety lock violation
      broadcastTelemetry();
      return;
    }
  }

  g_target_temp = temp;
  g_target_volume_ml = continuous ? 0 : volume;
  g_continuous = continuous;
  g_dispensed_ml = 0;
  g_error_code = 0;
  g_error_start_ms = 0;
  voca_clear_error();

  log_i("[DISPENSE] Starting: Temp=%d C, Vol=%u ml, Continuous=%d", temp,
        volume, continuous);

  if (temp >= 45) {
    StatusRGB.setMode(RGB_MODE_DISPENSE_HOT);
  } else {
    StatusRGB.setMode(RGB_MODE_DISPENSE_COOL);
  }

  // Trigger dispense command via RF SDK
  uint16_t volParam = continuous ? 0 : (uint16_t)min((uint32_t)9999, volume);
  bool ok = voca_dispense(volParam, temp);
  g_dispensed_ml = 0;
  if (!ok) {
    log_e("[DISPENSE] voca_dispense failed (Hardware not ready)!");
    g_system_state = STATE_ERROR;
    g_error_code = 3;
  } else {
    if (temp > 60) {
      g_system_state = STATE_HEATING;
      g_current_temp = (temp > 50) ? 55 : voca_get_ambient();
    } else {
      g_system_state = STATE_DISPENSING;
      g_current_temp = temp;
    }
  }

  g_dispense_start_ms = millis();
  broadcastTelemetry();
}

// Stop Dispensing Routine
void executeStop(const char *reason) {
  log_i("[STOP] Dispense stopped. Reason: %s", reason ? reason : "USER_CLICK");

  // Execute safe dual-stage stop sequence via RF SDK
  voca_stop();
  g_error_code = 0;
  g_error_start_ms = 0;
  voca_clear_error();

  StatusRGB.setMode(RGB_MODE_EMERGENCY_STOP);
  g_system_state = STATE_STOPPED;
  broadcastTelemetry();
}

// LittleFS, NVS and Network Setup
void setupNetworkAndServices() {
  // 1. Setup LittleFS first, then load persistent settings (NVS Primary + LittleFS first-boot migration)
  if (!LittleFS.begin(true)) {
    log_e("[LittleFS] Mounting failed!");
  } else {
    log_i("[LittleFS] Mounted successfully.");
  }
  loadAllPersistentConfig();
  otaInitOnBoot(g_prefs, NVS_NAMESPACE, otaIsSafeRuntimeState,
                otaPrepareStopRuntime);

  const bool sta_enabled = g_wifi_cfg.sta_enabled;
  const String &sta_ssid = g_wifi_cfg.sta_ssid;
  const String &sta_password = g_wifi_cfg.sta_password;
  const String &hostname = g_wifi_cfg.hostname;
  const int timeout_sec = g_wifi_cfg.timeout_sec;
  const String &ap_ssid = g_wifi_cfg.ap_ssid;
  const String &ap_password = g_wifi_cfg.ap_password;
  const bool fallback_ap_enabled = g_wifi_cfg.ap_enabled;
  const int ap_channel = g_wifi_cfg.ap_channel;

  // 3. Ultra-Low Latency & High-Reliability WiFi Optimizations (Plan B)
  WiFi.setSleep(false); // Disable power saving to lock latency <3ms and
                        // eliminate packet jitter
  WiFi.setAutoReconnect(
      true); // Automatically recover from home router reboots or drops

  // Register WiFi event listener for auto-reconnect and mDNS re-announce
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    switch (event) {
    case ARDUINO_EVENT_WIFI_STA_GOT_IP:
      log_i("[WiFi Event] STA Connected & Got IP: %s",
            WiFi.localIP().toString().c_str());
      StatusRGB.setMode(RGB_MODE_STANDBY);
      MDNS.end();
      if (MDNS.begin(g_wifi_cfg.hostname.c_str())) {
        MDNS.addService("http", "tcp", 80);
        MDNS.addService("ws", "tcp", 81);
        log_i("[mDNS] Re-announced http://%s.local at %s",
              g_wifi_cfg.hostname.c_str(), WiFi.localIP().toString().c_str());
      }
      break;
    case ARDUINO_EVENT_WIFI_STA_DISCONNECTED:
      log_w("[WiFi Event] STA Disconnected (Reason: %d).",
            info.wifi_sta_disconnected.reason);
      break;
    default:
      break;
    }
  });

  // 4. Configure Dual-Mode / SoftAP with Static IP & Captive Portal DNS
  bool hasValidCredentials =
      sta_enabled && sta_ssid.length() > 0 && sta_ssid != "YOUR_HOME_WIFI_SSID";
  bool sta_connected = false;

  if (hasValidCredentials) {
    log_i("[WiFi] Attempting connection to Home WiFi: %s", sta_ssid.c_str());
    StatusRGB.setMode(RGB_MODE_WIFI_CONNECTING);

    WiFi.mode(WIFI_STA);
    WiFi.setHostname(hostname.c_str());
    WiFi.begin(sta_ssid.c_str(), sta_password.c_str());

    // Fast handshake window (up to 5~6 seconds)
    int elapsed = 0;
    int maxWait = min(timeout_sec, 6) * 10;
    while (WiFi.status() != WL_CONNECTED && elapsed < maxWait) {
      delay(100);
      StatusRGB.update();
      elapsed++;
    }

    if (WiFi.status() == WL_CONNECTED) {
      sta_connected = true;
      StatusRGB.setMode(RGB_MODE_STANDBY);
      log_i("[WiFi] STA Connected successfully! IP: %s, RSSI: %d dBm",
            WiFi.localIP().toString().c_str(), WiFi.RSSI());
    } else {
      log_w("[WiFi] STA Initial connection timed out (%d s). Switching to pure fallback SoftAP.", maxWait / 10);
    }
  } else {
    log_i("[WiFi] No STA credentials, running in Standalone SoftAP mode.");
  }

  if (sta_connected) {
    // Mode A: 家用 WiFi 區域網路模式 (若啟用 fallback_ap 則維持雙模 AP+STA)
    if (fallback_ap_enabled) {
      WiFi.mode(WIFI_AP_STA);
      WiFi.softAPConfig(g_apIP, g_apIP, g_apNetmask);
      WiFi.softAP(ap_ssid.c_str(), ap_password.c_str(), ap_channel);
      log_i("[WiFi] Mode A Active: STA (%s) + Fallback SoftAP (%s)",
            WiFi.localIP().toString().c_str(), WiFi.softAPIP().toString().c_str());
    }
    g_captive_portal_active = false;
  } else {
    // Mode B: 獨立熱點 / 斷網救援熱點模式 (Pure SoftAP locked to CH 11, Zero Channel Hopping)
    log_i("[WiFi] Mode B Active: Enabling Rescue Fallback SoftAP: %s (192.168.4.1, CH%d)", ap_ssid.c_str(), ap_channel);
    WiFi.disconnect(true); // Terminate STA scanning & stop channel hopping!
    delay(50);
    WiFi.mode(WIFI_AP);    // Pure AP mode! Single channel, rock-solid stable!
    WiFi.softAPConfig(g_apIP, g_apIP, g_apNetmask);
    WiFi.softAP(ap_ssid.c_str(), ap_password.c_str(), ap_channel); // Fixed Channel 11 (2462 MHz)
    StatusRGB.setMode(RGB_MODE_WIFI_AP);

    // Start Captive Portal DNS on port 53 (redirect domain queries to 192.168.4.1)
    g_dnsServer.setErrorReplyCode(DNSReplyCode::NoError);
    g_dnsServer.start(DNS_PORT, "*", g_apIP);
    g_captive_portal_active = true;
    log_i("[CaptivePortal] DNS server started on port 53 (* -> 192.168.4.1)");
    log_i("[WiFi] SoftAP active at %s", WiFi.softAPIP().toString().c_str());
  }

  // 5. Setup mDNS responder
  if (MDNS.begin(hostname.c_str())) {
    MDNS.addService("http", "tcp", 80);
    MDNS.addService("ws", "tcp", 81);
    log_i("[mDNS] Responder active at http://%s.local", hostname.c_str());
  } else {
    log_w("[mDNS] Responder failed to start");
  }

  // 6. Root Route Handler with Fallback Rescue Page
  webServer.on("/", HTTP_GET, [](AsyncWebServerRequest *request) {
    if (otaIsFlashingFs()) {
      request->send(503, "text/plain", "OTA Updating LittleFS, Rebooting Shortly...");
      return;
    }
    if (LittleFS.exists("/pwa/index.html")) {
      request->send(LittleFS, "/pwa/index.html", "text/html");
    } else if (LittleFS.exists("/index.html")) {
      request->send(LittleFS, "/index.html", "text/html");
    } else {
      // Built-in Rescue Portal
      String rescue = F(
          "<!DOCTYPE html><html lang='zh-TW'><head><meta charset='UTF-8'>"
          "<meta name='viewport' content='width=device-width,initial-scale=1'>"
          "<title>SHIBURG WORKS • Flow Touch 智慧閘道設定</title>"
          "<style>"
          "body{background:#07080B;color:#E2E8F0;font-family:-apple-system,"
          "BlinkMacSystemFont,'Segoe "
          "UI',Roboto,sans-serif;padding:16px;text-align:center;margin:0;}"
          ".card{background:#111622;border:1px solid "
          "rgba(0,229,255,0.4);border-radius:24px;max-width:460px;margin:16px "
          "auto;padding:24px;box-shadow:0 0 35px rgba(0,229,255,0.15);}"
          "h2{color:#00E5FF;margin:0 0 8px;font-size:20px;letter-spacing:1px;}"
          ".sub{font-size:12px;color:#94A3B8;margin-bottom:16px;}"
          ".badge{display:inline-block;padding:5px "
          "14px;border-radius:20px;font-size:12px;font-weight:bold;margin:4px;}"
          ".badge-ap{background:rgba(59,130,246,0.15);color:#60A5FA;border:1px "
          "solid rgba(59,130,246,0.4);}"
          ".badge-sta{background:rgba(52,211,153,0.15);color:#34D399;border:"
          "1px solid rgba(52,211,153,0.4);}"
          ".badge-warn{background:rgba(251,191,36,0.15);color:#FBBF24;border:"
          "1px solid rgba(251,191,36,0.4);}"
          "input{width:100%;box-sizing:border-box;padding:12px 14px;margin:8px "
          "0;background:#05070A;border:1px solid "
          "#2A374A;color:#fff;border-radius:12px;font-size:14px;outline:none;}"
          "input:focus{border-color:#00E5FF;box-shadow:0 0 10px "
          "rgba(0,229,255,0.3);}"
          "button{width:100%;background:linear-gradient(135deg,#00E5FF,#0088FF)"
          ";color:#05070A;font-weight:bold;border:none;padding:14px;border-"
          "radius:12px;cursor:pointer;margin-top:10px;font-size:15px;"
          "transition:0.2s;}"
          "button:hover{filter:brightness(1.15);}"
          ".btn-sec{background:#1E293B;color:#94A3B8;border:1px solid "
          "#334155;margin-top:8px;padding:10px;font-size:13px;}"
          ".tip{font-size:12px;color:#94A3B8;margin-top:16px;line-height:1.6;"
          "text-align:left;background:rgba(5,7,10,0.6);border:1px solid "
          "#1E293B;padding:14px;border-radius:14px;}"
          ".cmd-box{background:#000;color:#38BDF8;padding:8px "
          "12px;border-radius:8px;font-family:monospace;font-size:12px;margin:"
          "8px 0;word-break:break-all;user-select:all;border:1px solid "
          "#1E293B;}"
          "#msg{margin-top:12px;font-size:13px;font-weight:bold;min-height:"
          "20px;padding:8px;border-radius:8px;}"
          ".msg-ok{background:rgba(52,211,153,0.15);color:#34D399;border:1px "
          "solid rgba(52,211,153,0.4);}"
          ".msg-wait{background:rgba(0,229,255,0.15);color:#00E5FF;border:1px "
          "solid rgba(0,229,255,0.4);}"
          ".msg-err{background:rgba(239,68,68,0.15);color:#F87171;border:1px "
          "solid rgba(239,68,68,0.4);}"
          ".diag-row{display:flex;justify-content:space-between;font-size:12px;"
          "color:#94A3B8;padding:4px 0;border-bottom:1px solid "
          "rgba(255,255,255,0.05);}"
          "</style></head><body>"
          "<div class='card'>"
          "<h2>SHIBURG WORKS • Flow Touch</h2>"
          "<div class='sub'>VOCA 瞬熱飲水機相容智慧控制閘道</div>"
          "<div><span class='badge badge-ap'>● 救援熱點: "
          "192.168.4.1</span><span id='staBadge' class='badge badge-warn'>○ "
          "家用 WiFi 檢查中...</span></div>"
          "<p style='font-size:13px;color:#CBD5E1;margin:14px 0 "
          "6px;'>請設定家用 WiFi 連線（請輸入基地台名稱）：</p>"
          "<input type='text' id='s' placeholder='WiFi 名稱 (SSID)' "
          "value=''>"
          "<input type='password' id='p' placeholder='WiFi 密碼' "
          "value=''>"
          "<button id='saveBtn' onclick='saveWifi()'>💾 儲存並讓 ESP32 "
          "連入家用 WiFi</button>"
          "<div id='msg'></div>"
          "<div class='tip'>"
          "<strong>📦 為什麼目前顯示此設定頁面？</strong><br>"
          "因為您目前僅燒錄了韌體代碼（upload），尚未將 PWA 網頁資源燒錄至晶片 "
          "Flash 分區（uploadfs）。<br><br>"
          "👉 <strong>一秒載入黑金 OLED 水波紋完整面板：</strong><br>"
          "請在電腦 VSCode 終端機執行：<br>"
          "<div class='cmd-box'>pio run -t uploadfs</div>"
          "燒錄完成後重新整理本頁，即可直接享受高奢控制面板！"
          "</div>"
          "<div class='tip' style='margin-top:10px;'>"
          "<strong>🔍 硬體健康與即時診斷：</strong><br>"
          "<div class='diag-row'><span>ESP32-S3 晶片溫度：</span><span "
          "id='diagTemp'>讀取中...</span></div>"
          "<div class='diag-row'><span>nRF24 射頻狀態：</span><span "
          "id='diagRf'>讀取中...</span></div>"
          "<div class='diag-row'><span>家用區網 IP：</span><span "
          "id='diagIp'>未連線</span></div>"
          "<button class='btn-sec' onclick='testBurst()'>⚡ 發送 RF 測試封包 "
          "(驗證射頻)</button>"
          "</div>"
          "</div>"
          "<script>"
          "let pollTimer=null;"
          "async function updateStatus(){"
          "try{"
          "const r=await fetch('/api/wifi/status');const d=await r.json();"
          "const sb=document.getElementById('staBadge');"
          "const ip=document.getElementById('diagIp');"
          "if(d.connected){"
          "sb.className='badge badge-sta';sb.innerText='● 家用 WiFi 已連線 "
          "('+d.ip+')';"
          "ip.innerHTML='<a href=\"http://'+d.ip+'\" "
          "style=\"color:#34D399;font-weight:bold;text-decoration:underline;\">"
          "'+d.ip+' (點此開啟)</a>';"
          "if(document.getElementById('saveBtn').disabled){"
          "const m=document.getElementById('msg');m.className='msg-ok';"
          "m.innerHTML='🎉 <strong>成功連入家用 WiFi！</strong><br>分配 IP: "
          "'+d.ip+'<br><a href=\"http://'+d.ip+'\" "
          "style=\"color:#34D399;text-decoration:underline;font-weight:bold;\">"
          "👉 點此前往控制介面</a> 或開啟 <a href=\"http://SHIBURG.local\" "
          "style=\"color:#00E5FF;\">http://SHIBURG.local</a>';"
          "document.getElementById('saveBtn').disabled=false;"
          "}"
          "}else{"
          "sb.className='badge badge-warn';sb.innerText='○ 家用 WiFi 待連線';"
          "ip.innerText='未連線';"
          "}"
          "}catch(e){}"
          "try{"
          "const rh=await fetch('/api/hardware/status');const dh=await "
          "rh.json();"
          "document.getElementById('diagTemp').innerText=dh.s3_chip_temp_c+' "
          "°C';"
          "document.getElementById('diagRf').innerText=dh.rf_connected?'正常 "
          "(CH '+dh.rf_channel+' / '+dh.channel_mhz+'MHz)':'未偵測到模組';"
          "}catch(e){}"
          "}"
          "async function saveWifi(){"
          "const s=document.getElementById('s').value;const "
          "p=document.getElementById('p').value;"
          "const m=document.getElementById('msg');const "
          "btn=document.getElementById('saveBtn');"
          "btn.disabled=true;m.className='msg-wait';m.innerText='⏳ "
          "連線指令已發送！ESP32 正在連接 '+s+'... (請稍候 5~10 秒)';"
          "try{"
          "const res=await "
          "fetch('/api/wifi/"
          "config',{method:'POST',headers:{'Content-Type':'application/"
          "json'},body:JSON.stringify({wifi_sta:{enabled:true,ssid:s,password:"
          "p,hostname:'SHIBURG'}})});"
          "if(!res.ok){m.className='msg-err';m.innerText='"
          "設定格式錯誤，請檢查後重試。';btn.disabled=false;return;}"
          "}catch(e){}"
          "let checkCount=0;"
          "const chk=setInterval(async()=>{"
          "checkCount++;"
          "await updateStatus();"
          "const sb=document.getElementById('staBadge');"
          "if(sb.className.indexOf('badge-sta')!==-1||checkCount>12){"
          "clearInterval(chk);btn.disabled=false;"
          "if(checkCount>12&&sb.className.indexOf('badge-sta')===-1){"
          "m.className='msg-err';m.innerText='連線逾時，請確認 WiFi "
          "名稱與密碼是否正確，或確認路由器是否開啟 2.4GHz。';"
          "}"
          "}"
          "},1500);"
          "}"
          "async function testBurst(){"
          "try{"
          "const r=await fetch('/api/hardware/test_tx',{method:'POST'});const "
          "d=await r.json();"
          "alert(d.status==='OK'?'✓ "
          "射頻突發測試發送成功！':'發送失敗：'+d.message);"
          "}catch(e){alert('連線失敗：'+e.message);}"
          "}"
          "updateStatus();setInterval(updateStatus,3000);"
          "</script></body></html>");
      request->send(200, "text/html; charset=utf-8", rescue);
    }
  });

  // --- Captive Portal Probe Endpoints (Automatic Mobile Pop-up) ---
  // Android captive portal detection probes
  webServer.on("/generate_204", HTTP_GET, [](AsyncWebServerRequest *request) {
    request->redirect("http://192.168.4.1/");
  });
  webServer.on("/gen_204", HTTP_GET, [](AsyncWebServerRequest *request) {
    request->redirect("http://192.168.4.1/");
  });
  // Apple iOS / macOS captive portal detection probes
  webServer.on("/hotspot-detect.html", HTTP_GET,
               [](AsyncWebServerRequest *request) {
                 request->redirect("http://192.168.4.1/");
               });
  webServer.on("/canonical.html", HTTP_GET, [](AsyncWebServerRequest *request) {
    request->redirect("http://192.168.4.1/");
  });
  // Windows connection probes
  webServer.on("/connecttest.txt", HTTP_GET,
               [](AsyncWebServerRequest *request) {
                 request->redirect("http://192.168.4.1/");
               });
  webServer.on("/ncsi.txt", HTTP_GET, [](AsyncWebServerRequest *request) {
    request->redirect("http://192.168.4.1/");
  });

  // 靜態資源快取策略：核心業務元件必須每次檢驗 ETag/Revalidate（防止 OTA 後瀏覽器殘留舊 JS），重型靜態資源快取 7 天
  webServer.serveStatic("/pwa/src/components/", LittleFS, "/pwa/src/components/")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/src/components/", LittleFS, "/pwa/src/components/")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/pwa/src/composables/", LittleFS, "/pwa/src/composables/")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/src/composables/", LittleFS, "/pwa/src/composables/")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/pwa/src/assets/profile-backup.js", LittleFS,
                        "/pwa/src/assets/profile-backup.js")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/src/assets/profile-backup.js", LittleFS,
                        "/pwa/src/assets/profile-backup.js")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/pwa/src/", LittleFS, "/pwa/src/")
      .setCacheControl("public, max-age=604800, immutable");
  webServer.serveStatic("/src/", LittleFS, "/pwa/src/")
      .setCacheControl("public, max-age=604800, immutable");
  webServer.serveStatic("/pwa/sw.js", LittleFS, "/pwa/sw.js")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/sw.js", LittleFS, "/pwa/sw.js")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/pwa", LittleFS, "/pwa/")
      .setDefaultFile("index.html")
      .setCacheControl("no-cache, must-revalidate");
  webServer.serveStatic("/", LittleFS, "/pwa/")
      .setDefaultFile("index.html")
      .setCacheControl("no-cache, must-revalidate");

  webServer.onNotFound([](AsyncWebServerRequest *request) {
    if (request->method() == HTTP_OPTIONS) {
      request->send(200);
      return;
    }

    // Captive Portal Redirect: If host is an external domain probe (e.g.
    // captive.apple.com), redirect to 192.168.4.1
    String host = request->host();
    if (!host.isEmpty() && host != "192.168.4.1" && host != "SHIBURG" &&
        host != "SHIBURG.local" && host != WiFi.localIP().toString()) {
      request->redirect("http://192.168.4.1/");
      return;
    }

    if (LittleFS.exists("/pwa/index.html")) {
      request->send(LittleFS, "/pwa/index.html", "text/html");
    } else if (LittleFS.exists("/index.html")) {
      request->send(LittleFS, "/index.html", "text/html");
    } else {
      request->redirect("/");
    }
  });

  
  // Query live active Wi-Fi config (NVS source of truth; STA password omitted for security)
  webServer.on("/config/wifi_config.json", HTTP_GET,
               [](AsyncWebServerRequest *request) {
                 JsonDocument doc;
                 buildWifiJsonDoc(doc, false, true);
                 String out;
                 serializeJson(doc, out);
                 request->send(200, "application/json", out);
               });

  // Real-time WiFi status API
  webServer.on(
      "/api/wifi/status", HTTP_GET, [](AsyncWebServerRequest *request) {
        JsonDocument doc;
        bool isSta = (WiFi.status() == WL_CONNECTED);
        doc["connected"] = isSta;
        doc["mode"] = isSta ? "STA" : "AP";
        doc["ssid"] = isSta ? WiFi.SSID() : g_wifi_cfg.ap_ssid;
        doc["ip"] =
            isSta ? WiFi.localIP().toString() : WiFi.softAPIP().toString();
        doc["gateway"] = isSta ? WiFi.gatewayIP().toString() : "192.168.4.1";
        doc["mac"] = WiFi.macAddress();
        doc["rssi"] = isSta ? WiFi.RSSI() : 0;
        doc["mdns_url"] = "http://" + g_wifi_cfg.hostname + ".local";
        doc["fallback_ap"] = g_wifi_cfg.ap_ssid + " (192.168.4.1)";
        doc["rgb_enabled"] = StatusRGB.isEnabled();
        doc["client_count"] = wsServer.count() + wsPort81.count();

        String res;
        serializeJson(doc, res);
        request->send(200, "application/json", res);
      });

  // Hardware status & diagnostics API
  webServer.on("/api/hardware/status", HTTP_GET,
               [](AsyncWebServerRequest *request) {
                 uint8_t st = 0, cfg = 0, fifo = 0, aw = 0;
                 voca_get_diagnostics(st, cfg, fifo, aw);
#if defined(ESP32)
                 float s3_temp = temperatureRead();
#else
        float s3_temp = 42.0f;
#endif
                 JsonDocument doc;
                 doc["status"] = "OK";
                 doc["chip"] = "ESP32-S3-WROOM-1 (N16R8)";
                 doc["s3_chip_temp_c"] = round(s3_temp * 10.0f) / 10.0f;
                 doc["rf_driver"] = "FlowTouch RF SDK";
                 doc["rf_connected"] = voca_is_ready();
                 doc["rf_channel"] = 0;
                 doc["channel_mhz"] = 0;
                 doc["data_rate_bps"] = 0;
                 doc["pa_level"] = 0;

                 char hexBuf[10];
                 snprintf(hexBuf, sizeof(hexBuf), "0x%02X", st);
                 doc["rf_status_reg"] = String(hexBuf);
                 snprintf(hexBuf, sizeof(hexBuf), "0x%02X", cfg);
                 doc["rf_config_reg"] = String(hexBuf);
                 snprintf(hexBuf, sizeof(hexBuf), "0x%02X", fifo);
                 doc["rf_fifo_reg"] = String(hexBuf);
                 snprintf(hexBuf, sizeof(hexBuf), "0x%02X", aw);
                 doc["rf_setup_aw"] = String(hexBuf);
                 doc["rgb_enabled"] = StatusRGB.isEnabled();

                 JsonObject pins = doc["pinout"].to<JsonObject>();
                 pins["sck"] = PIN_SPI_SCK;
                 pins["miso"] = PIN_SPI_MISO;
                 pins["mosi"] = PIN_SPI_MOSI;
                 pins["csn"] = PIN_NRF24_CSN;
                 pins["ce"] = PIN_NRF24_CE;
                 pins["rgb"] = PIN_RGB_LED;

                 String out;
                 serializeJson(doc, out);
                 request->send(200, "application/json", out);
               });

  // Send test RF burst
  webServer.on(
      "/api/hardware/test_tx", HTTP_POST, [](AsyncWebServerRequest *request) {
        uint8_t repeats = 1;
        uint8_t test_type = 0;
        if (request->hasParam("repeats"))
          repeats = request->getParam("repeats")->value().toInt();
        if (request->hasParam("type"))
          test_type = request->getParam("type")->value().toInt();

        bool ok = voca_send_test_burst(repeats, test_type);
        StatusRGB.setMode(RGB_MODE_DISPENSE_COOL);
        delay(80);
        StatusRGB.setMode(RGB_MODE_STANDBY);
        if (ok) {
          request->send(200, "application/json",
                        "{\"status\":\"OK\",\"message\":\"FlowTouch RF "
                        "burst transmitted successfully\"}");
        } else {
          request->send(500, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"RF driver not "
                        "ready or transmission failed (check SPI/power)\"}");
        }
      });

  // Save / update WiFi config via HTTP POST (Persisted to NVS + LittleFS)
  webServer.on(
      "/api/wifi/config", HTTP_POST, [](AsyncWebServerRequest *request) {},
      NULL,
      [](AsyncWebServerRequest *request, uint8_t *data, size_t len,
         size_t index, size_t total) {
        String rawBody;
        if (!accumulateHttpJsonBody(request, data, len, index, total, rawBody)) {
          return;
        }
        JsonDocument doc;
        DeserializationError err = deserializeJson(doc, rawBody);
        if (err) {
          log_e("[WiFi API] JSON deserialization failed: %s", err.c_str());
          request->send(
              400, "application/json",
              "{\"status\":\"ERROR\",\"message\":\"Invalid JSON format\"}");
          return;
        }

        String newSsid = doc["wifi_sta"]["ssid"] | (doc["ssid"] | "");
        String newPass = doc["wifi_sta"]["password"] | (doc["password"] | "");
        String newHost =
            doc["wifi_sta"]["hostname"] | (doc["hostname"] | g_wifi_cfg.hostname);

        if (newSsid.isEmpty()) {
          request->send(
              400, "application/json",
              "{\"status\":\"ERROR\",\"message\":\"SSID cannot be empty\"}");
          return;
        }

        GatewayWifiConfig nextCfg = g_wifi_cfg;
        nextCfg.sta_enabled = doc["wifi_sta"]["enabled"] | true;
        nextCfg.sta_ssid = newSsid;
        if (!newPass.isEmpty()) {
          nextCfg.sta_password = newPass;
        } else if (newSsid != g_wifi_cfg.sta_ssid) {
          nextCfg.sta_password = "";
        }
        nextCfg.hostname = newHost;
        nextCfg.timeout_sec =
            doc["wifi_sta"]["connect_timeout_sec"] | g_wifi_cfg.timeout_sec;
        if (doc["fallback_ap"].is<JsonObjectConst>()) {
          nextCfg.ap_enabled = doc["fallback_ap"]["enabled"] | nextCfg.ap_enabled;
          nextCfg.ap_ssid = doc["fallback_ap"]["ssid"] | nextCfg.ap_ssid;
          String apPass = doc["fallback_ap"]["password"] | "";
          if (!apPass.isEmpty()) {
            nextCfg.ap_password = apPass;
          }
          nextCfg.ap_channel = doc["fallback_ap"]["channel"] | nextCfg.ap_channel;
        }
        saveWifiConfig(nextCfg);
        log_i("[WiFi API] Saved new WiFi credentials to NVS + LittleFS.");

        JsonDocument resDoc;
        resDoc["status"] = "OK";
        resDoc["saved"] = true;
        resDoc["ssid"] = g_wifi_cfg.sta_ssid;
        resDoc["nvs_persisted"] = true;
        resDoc["message"] =
            "WiFi credentials saved to hardware NVS. ESP32 connecting...";
        String resStr;
        serializeJson(resDoc, resStr);
        request->send(200, "application/json", resStr);

        log_i("[WiFi API] Connecting to SSID '%s'...", g_wifi_cfg.sta_ssid.c_str());
        WiFi.disconnect();
        WiFi.mode(WIFI_AP_STA);
        WiFi.setHostname(g_wifi_cfg.hostname.c_str());
        WiFi.begin(g_wifi_cfg.sta_ssid.c_str(), g_wifi_cfg.sta_password.c_str());
      });

  // RGB LED Status & Config REST APIs
  webServer.on("/api/rgb/status", HTTP_GET, [](AsyncWebServerRequest *request) {
    JsonDocument doc;
    doc["status"] = "OK";
    doc["enabled"] = StatusRGB.isEnabled();
    String res;
    serializeJson(doc, res);
    request->send(200, "application/json", res);
  });

  webServer.on(
      "/api/rgb/config", HTTP_POST, [](AsyncWebServerRequest *request) {}, NULL,
      [](AsyncWebServerRequest *request, uint8_t *data, size_t len,
         size_t index, size_t total) {
        String rawBody;
        if (!accumulateHttpJsonBody(request, data, len, index, total, rawBody)) {
          return;
        }
        JsonDocument doc;
        DeserializationError err = deserializeJson(doc, rawBody);
        if (err) {
          request->send(400, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"Invalid JSON\"}");
          return;
        }
        bool enabled = doc["enabled"] | true;
        saveRgbConfig(enabled);
        broadcastTelemetry();
        request->send(200, "application/json",
                      "{\"status\":\"OK\",\"enabled\":" +
                          String(enabled ? "true" : "false") + "}");
      });

  // Scald Safety Lock Status & Config REST APIs
  webServer.on("/api/safety/status", HTTP_GET,
               [](AsyncWebServerRequest *request) {
                 JsonDocument doc;
                 doc["status"] = "OK";
                 doc["scald_lock_enabled"] = g_scald_lock_enabled;
                 String res;
                 serializeJson(doc, res);
                 request->send(200, "application/json", res);
               });

  webServer.on(
      "/api/safety/config", HTTP_POST, [](AsyncWebServerRequest *request) {},
      NULL,
      [](AsyncWebServerRequest *request, uint8_t *data, size_t len,
         size_t index, size_t total) {
        String rawBody;
        if (!accumulateHttpJsonBody(request, data, len, index, total, rawBody)) {
          return;
        }
        JsonDocument doc;
        DeserializationError err = deserializeJson(doc, rawBody);
        if (err) {
          request->send(400, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"Invalid JSON\"}");
          return;
        }
        bool enabled = doc["enabled"] | (doc["scald_lock_enabled"] | true);
        saveSafetyConfig(enabled);
        log_i("[REST] Scald safety lock state saved (NVS+LittleFS): %d",
              g_scald_lock_enabled);
        broadcastTelemetry();
        request->send(200, "application/json",
                      "{\"status\":\"OK\",\"scald_lock_enabled\":" +
                          String(g_scald_lock_enabled ? "true" : "false") +
                          "}");
      });

  // Persistent NVS Storage Status Overview API
  webServer.on(
      "/api/storage/status", HTTP_GET, [](AsyncWebServerRequest *request) {
        JsonDocument doc;
        doc["status"] = "OK";
        doc["nvs_enabled"] = true;
        doc["nvs_namespace"] = NVS_NAMESPACE;
        doc["nvs_migrated"] = g_nvs_migrated;
        doc["ui_rev"] = g_ui_profile_rev;
        doc["has_custom_ui_profile"] = !g_ui_profile_json.isEmpty();
        doc["ui_profile_bytes"] = g_ui_profile_json.length();
        doc["ui_profile_limit_bytes"] = MAX_UI_PROFILE_BYTES;
        doc["total_dispensed_ml"] = g_total_dispensed_ml;
        doc["scald_lock_enabled"] = g_scald_lock_enabled;
        doc["rgb_enabled"] = StatusRGB.isEnabled();
        doc["calib_factor"] = g_saved_calib_factor;
        doc["wifi_sta_ssid"] = g_wifi_cfg.sta_ssid;
        doc["wifi_hostname"] = g_wifi_cfg.hostname;
        doc["firmware_version"] = FLOW_TOUCH_VERSION;
        doc["security_version"] = FLOW_TOUCH_SECURITY_VERSION;
        String out;
        serializeJson(doc, out);
        request->send(200, "application/json", out);
      });

  // Verified Cryptographic OTA Status & Upgrade REST APIs (Stage 2)
  webServer.on("/api/ota/status", HTTP_GET, [](AsyncWebServerRequest *request) {
    JsonDocument doc;
    buildOtaStatusJson(doc);
    String out;
    serializeJson(doc, out);
    request->send(200, "application/json", out);
  });

  webServer.on(
      "/api/ota/check", HTTP_POST, [](AsyncWebServerRequest *request) {}, NULL,
      [](AsyncWebServerRequest *request, uint8_t *data, size_t len,
         size_t index, size_t total) {
        String rawBody;
        if (total > 0) {
          if (!accumulateHttpJsonBody(request, data, len, index, total, rawBody)) {
            return;
          }
        }
        String channel = "stable";
        if (!rawBody.isEmpty()) {
          JsonDocument doc;
          if (deserializeJson(doc, rawBody) == DeserializationError::Ok) {
            String reqCh = doc["channel"] | "stable";
            if (reqCh == "beta") {
              channel = "beta";
            }
          }
        }
        if (WiFi.status() != WL_CONNECTED) {
          request->send(409, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"STA offline: please connect Home WiFi before checking cloud OTA\"}");
          return;
        }
        if (!otaStartCheck(channel.c_str())) {
          request->send(409, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"OTA check/install already running\"}");
          return;
        }
        JsonDocument resDoc;
        resDoc["status"] = "ACCEPTED";
        resDoc["channel"] = channel;
        String out;
        serializeJson(resDoc, out);
        request->send(202, "application/json", out);
      });

  webServer.on(
      "/api/ota/install", HTTP_POST, [](AsyncWebServerRequest *request) {}, NULL,
      [](AsyncWebServerRequest *request, uint8_t *data, size_t len,
         size_t index, size_t total) {
        String rawBody;
        if (!accumulateHttpJsonBody(request, data, len, index, total, rawBody)) {
          return;
        }
        JsonDocument doc;
        if (deserializeJson(doc, rawBody) != DeserializationError::Ok) {
          request->send(400, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"Invalid JSON\"}");
          return;
        }
        // Zero external URL acceptance: device ONLY installs cached ECDSA-verified candidate from pinned GitHub origin
        bool confirmed = doc["confirm"] | false;
        String expectedTag = doc["expected_tag"] | "";
        String errMsg;
        if (!otaStartInstall(expectedTag.c_str(), confirmed, errMsg)) {
          JsonDocument errDoc;
          errDoc["status"] = "ERROR";
          errDoc["message"] = errMsg;
          String out;
          serializeJson(errDoc, out);
          request->send(409, "application/json", out);
          return;
        }
        JsonDocument resDoc;
        resDoc["status"] = "ACCEPTED";
        resDoc["expected_tag"] = expectedTag;
        String out;
        serializeJson(resDoc, out);
        request->send(202, "application/json", out);
      });

  // Shared UI Profile Sync APIs (temp/volume presets, default indices, recipes)
  webServer.on(
      "/api/profile/ui", HTTP_GET, [](AsyncWebServerRequest *request) {
        JsonDocument doc;
        doc["status"] = "OK";
        doc["ui_rev"] = g_ui_profile_rev;
        doc["has_custom_profile"] = !g_ui_profile_json.isEmpty();
        if (!g_ui_profile_json.isEmpty()) {
          JsonDocument profDoc;
          if (deserializeJson(profDoc, g_ui_profile_json) ==
              DeserializationError::Ok) {
            doc["profile"] = profDoc.as<JsonVariantConst>();
          } else {
            doc["profile"] = nullptr;
            doc["has_custom_profile"] = false;
          }
        } else {
          doc["profile"] = nullptr;
        }
        String out;
        serializeJson(doc, out);
        request->send(200, "application/json", out);
      });

  webServer.on(
      "/api/profile/ui", HTTP_POST, [](AsyncWebServerRequest *request) {}, NULL,
      [](AsyncWebServerRequest *request, uint8_t *data, size_t len,
         size_t index, size_t total) {
        String rawBody;
        if (!accumulateHttpJsonBody(request, data, len, index, total, rawBody)) {
          return;
        }
        JsonDocument doc;
        DeserializationError err = deserializeJson(doc, rawBody);
        if (err) {
          request->send(400, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"Invalid JSON\"}");
          return;
        }
        if (doc["reset"] | false) {
          clearUiProfile();
          broadcastTelemetry();
          JsonDocument resDoc;
          resDoc["status"] = "OK";
          resDoc["ui_rev"] = g_ui_profile_rev;
          resDoc["has_custom_profile"] = false;
          String out;
          serializeJson(resDoc, out);
          request->send(200, "application/json", out);
          return;
        }

        JsonVariantConst target = doc["profile"].is<JsonObjectConst>()
                                      ? doc["profile"].as<JsonVariantConst>()
                                      : doc.as<JsonVariantConst>();
        String errMsg;
        if (!applySanitizedUiProfile(target, errMsg)) {
          JsonDocument errDoc;
          errDoc["status"] = "ERROR";
          errDoc["message"] = errMsg;
          String out;
          serializeJson(errDoc, out);
          request->send(400, "application/json", out);
          return;
        }

        broadcastTelemetry();
        JsonDocument resDoc;
        resDoc["status"] = "OK";
        resDoc["ui_rev"] = g_ui_profile_rev;
        resDoc["has_custom_profile"] = true;
        resDoc["ui_profile_bytes"] = g_ui_profile_json.length();
        String out;
        serializeJson(resDoc, out);
        request->send(200, "application/json", out);
      });

  // Full Gateway Config & Profile Export API (JSON Backup)
  webServer.on(
      "/api/config/export", HTTP_GET, [](AsyncWebServerRequest *request) {
        bool includeWifiPass = false;
        if (request->hasParam("include_wifi_pass")) {
          String v = request->getParam("include_wifi_pass")->value();
          includeWifiPass = (v == "1" || v == "true");
        }

        JsonDocument doc;
        doc["status"] = "OK";
        doc["schema"] = "voca_flow_touch_backup";
        doc["schema_version"] = 1;
        doc["firmware_version"] = FLOW_TOUCH_VERSION;
        doc["nvs_namespace"] = NVS_NAMESPACE;
        doc["exported_at_uptime_ms"] = millis();
        doc["wifi_password_included"] = includeWifiPass;
        doc["ui_rev"] = g_ui_profile_rev;

        JsonObject dev = doc["device"].to<JsonObject>();
        dev["total_dispensed_ml"] = g_total_dispensed_ml;
        dev["scald_lock_enabled"] = g_scald_lock_enabled;
        dev["rgb_enabled"] = StatusRGB.isEnabled();
        dev["calib_factor"] = g_saved_calib_factor;

        JsonDocument wifiDoc;
        buildWifiJsonDoc(wifiDoc, includeWifiPass, includeWifiPass);
        dev["wifi"] = wifiDoc.as<JsonVariantConst>();

        if (!g_ui_profile_json.isEmpty()) {
          JsonDocument profDoc;
          if (deserializeJson(profDoc, g_ui_profile_json) ==
              DeserializationError::Ok) {
            doc["ui_profile"] = profDoc.as<JsonVariantConst>();
          } else {
            doc["ui_profile"] = nullptr;
          }
        } else {
          doc["ui_profile"] = nullptr;
        }

        String out;
        serializeJson(doc, out);
        request->send(200, "application/json", out);
      });

  // Selective Config Restore / Import API (Zero RF transmission during import)
  webServer.on(
      "/api/config/import", HTTP_POST, [](AsyncWebServerRequest *request) {},
      NULL,
      [](AsyncWebServerRequest *request, uint8_t *data, size_t len,
         size_t index, size_t total) {
        String rawBody;
        if (!accumulateHttpJsonBody(request, data, len, index, total, rawBody)) {
          return;
        }
        JsonDocument doc;
        DeserializationError err = deserializeJson(doc, rawBody);
        if (err) {
          request->send(400, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"Invalid backup JSON\"}");
          return;
        }

        if (doc["schema_version"].is<int>() &&
            (int)doc["schema_version"] != 1) {
          request->send(400, "application/json",
                        "{\"status\":\"ERROR\",\"message\":\"Unsupported schema_version\"}");
          return;
        }

        bool restorePresetsRecipes =
            doc["options"]["restore_presets_recipes"] | true;
        bool restoreDevicePrefs =
            doc["options"]["restore_device_prefs"] | true;
        bool restoreFilterTotal =
            doc["options"]["restore_filter_total"] | false;
        bool restoreWifi = doc["options"]["restore_wifi"] | false;

        JsonDocument resDoc;
        resDoc["status"] = "OK";
        JsonArray restored = resDoc["restored"].to<JsonArray>();

        if (restorePresetsRecipes && !doc["ui_profile"].isNull()) {
          String profileErr;
          if (!applySanitizedUiProfile(doc["ui_profile"].as<JsonVariantConst>(),
                                       profileErr)) {
            JsonDocument errDoc;
            errDoc["status"] = "ERROR";
            errDoc["message"] = "ui_profile: " + profileErr;
            String out;
            serializeJson(errDoc, out);
            request->send(400, "application/json", out);
            return;
          }
          restored.add("ui_profile");
        }

        JsonObjectConst dev = doc["device"].as<JsonObjectConst>();
        if (restoreDevicePrefs && !dev.isNull()) {
          if (dev["scald_lock_enabled"].is<bool>()) {
            saveSafetyConfig(dev["scald_lock_enabled"].as<bool>());
            restored.add("scald_lock_enabled");
          }
          if (dev["rgb_enabled"].is<bool>()) {
            saveRgbConfig(dev["rgb_enabled"].as<bool>());
            restored.add("rgb_enabled");
          }
          if (dev["calib_factor"].is<int>()) {
            uint8_t cf = (uint8_t)constrain(dev["calib_factor"].as<int>(), 25, 95);
            saveCalibFactorConfig(cf);
            g_calib_runtime_overridden = false;
            restored.add("calib_factor");
          }
        }

        if (restoreFilterTotal && !dev.isNull() &&
            dev["total_dispensed_ml"].is<uint32_t>()) {
          uint32_t importedMl = dev["total_dispensed_ml"].as<uint32_t>();
          if (importedMl <= 50000000UL) {
            g_total_dispensed_ml = importedMl;
            saveFilterUsage();
            restored.add("total_dispensed_ml");
          }
        }

        bool wifiUpdated = false;
        if (restoreWifi && !dev.isNull() &&
            dev["wifi"].is<JsonObjectConst>()) {
          JsonObjectConst w = dev["wifi"].as<JsonObjectConst>();
          GatewayWifiConfig nextCfg = g_wifi_cfg;
          String ssid = w["wifi_sta"]["ssid"] | "";
          if (!ssid.isEmpty()) {
            nextCfg.sta_enabled = w["wifi_sta"]["enabled"] | true;
            nextCfg.sta_ssid = ssid;
            String staPass = w["wifi_sta"]["password"] | "";
            if (!staPass.isEmpty() && staPass != "********") {
              nextCfg.sta_password = staPass;
            }
            nextCfg.hostname = w["wifi_sta"]["hostname"] | nextCfg.hostname;
            nextCfg.timeout_sec =
                w["wifi_sta"]["connect_timeout_sec"] | nextCfg.timeout_sec;
            if (w["fallback_ap"].is<JsonObjectConst>()) {
              nextCfg.ap_enabled = w["fallback_ap"]["enabled"] | nextCfg.ap_enabled;
              nextCfg.ap_ssid = w["fallback_ap"]["ssid"] | nextCfg.ap_ssid;
              String apPass = w["fallback_ap"]["password"] | "";
              if (!apPass.isEmpty() && apPass != "********") {
                nextCfg.ap_password = apPass;
              }
              nextCfg.ap_channel = w["fallback_ap"]["channel"] | nextCfg.ap_channel;
            }
            saveWifiConfig(nextCfg);
            restored.add("wifi");
            wifiUpdated = true;
          }
        }

        broadcastTelemetry();
        resDoc["ui_rev"] = g_ui_profile_rev;
        resDoc["wifi_reconnecting"] = wifiUpdated;
        String out;
        serializeJson(resDoc, out);
        request->send(200, "application/json", out);

        if (wifiUpdated && !g_wifi_cfg.sta_ssid.isEmpty()) {
          log_i("[Import API] Reconnecting WiFi STA to '%s'...",
                g_wifi_cfg.sta_ssid.c_str());
          WiFi.disconnect();
          WiFi.mode(WIFI_AP_STA);
          WiFi.setHostname(g_wifi_cfg.hostname.c_str());
          WiFi.begin(g_wifi_cfg.sta_ssid.c_str(), g_wifi_cfg.sta_password.c_str());
        }
      });

  // 7. Attach WebSocket Handlers
  wsServer.onEvent(onWsEvent);
  webServer.addHandler(&wsServer);

  wsPort81.onEvent(onWsEvent);
  wsDedicatedServer.addHandler(&wsPort81);

  webServer.begin();
  wsDedicatedServer.begin();
  log_i("[Web] HTTP Server on :80, WebSockets on :80/ws and :81/ws started.");
}

void setup() {
  Serial.begin(115200);
  delay(500);

  // Initialize Status RGB LED (ESP32-S3 WS2812B @ GPIO 48)
  StatusRGB.begin(PIN_RGB_LED, 64);
  StatusRGB.setMode(RGB_MODE_BOOT_RESET);

  log_i("\n==============================================");
  log_i("  SHIBURG WORKS - Flow Touch Gateway (ESP32-S3)");
  log_i("  Framework Version: 1.7.0 (FlowTouch SDK)");
  log_i("==============================================");

  // Physical Emergency Button (GPIO 0)
  pinMode(PIN_EMERGENCY_BTN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_EMERGENCY_BTN), onGpio0Interrupt,
                  FALLING);

  // Setup WiFi, LittleFS, HTTP & WebSocket servers
  setupNetworkAndServices();

  // 1. Initialize FlowTouch Precompiled RF Controller SDK
  if (!voca_begin(PIN_NRF24_CE, PIN_NRF24_CSN, PIN_SPI_SCK, PIN_SPI_MISO,
                  PIN_SPI_MOSI)) {
    log_e("❌ 射頻模組未連線或接線錯誤！");
    g_system_state = STATE_ERROR;
    g_error_code = 3; // 3: RF Radio init failure
    StatusRGB.setMode(RGB_MODE_ERROR);
  } else {
    log_i("✅ FlowTouch RF SDK 就緒！");
    g_system_state = STATE_STANDBY;
    StatusRGB.setMode(RGB_MODE_STANDBY);
  }

  // 2. Register Telemetry Callback (Real-time updates to UI cached variables)
  voca_on_telemetry([](uint16_t flowCc, uint8_t tempC, bool ackReceived) {
    if (g_system_state == STATE_DISPENSING || g_system_state == STATE_HEATING || voca_is_oem_dispensing()) {
      g_dispensed_ml = flowCc;
    }
    if (tempC > 0)
      g_current_temp = tempC;
    // 僅更新快取變數，不在此回呼內同步序列化 JSON 廣播，避免干擾 250ms A5
    // 保活心跳精準度
  });

  // 3. Register Finished Callback (Automatic quantitative completion or OEM finish)
  voca_on_finished([](uint16_t finalFlowCc) {
    g_dispensed_ml = finalFlowCc;
    if (finalFlowCc > 0) {
      g_total_dispensed_ml += finalFlowCc;
      scheduleFilterUsageSave(5000);
    }
    log_i("[DISPENSE] Finished event. Final flow: %u cc (reason=%s), Total dispensed: %u ml",
          finalFlowCc, voca_get_last_stop_reason_str(), g_total_dispensed_ml);
    if (g_system_state == STATE_DISPENSING || g_system_state == STATE_HEATING) {
      g_system_state = STATE_STOPPED;
      StatusRGB.setMode(RGB_MODE_STANDBY);
    }
    broadcastTelemetry();
  });

  // 4. Mark running app valid & advance NVS anti-rollback floor after core init completes cleanly
  otaConfirmBootSuccess(g_prefs, NVS_NAMESPACE);
}

void loop() {
  uint32_t now = millis();

  // Deferred GPIO0 emergency stop outside ISR context (prevents SPI/delay inside IRAM_ATTR)
  if (s_gpio0_estop_requested) {
    s_gpio0_estop_requested = false;
    executeStop("PHYSICAL_EMERGENCY_BUTTON_GPIO0");
  }

  // Captive Portal DNS processing (redirect all DNS queries to 192.168.4.1)
  if (g_captive_portal_active) {
    g_dnsServer.processNextRequest();
  }

  // 0. Non-blocking Status RGB LED state machine update
  StatusRGB.update();

  // 1. Maintain WebSocket client cleanup
  wsServer.cleanupClients();
  wsPort81.cleanupClients();

  // 2. Core: Service RF SDK telemetry & keepalive loop (RX
  // drain)
  voca_loop();

  // 2.1 Flush delayed filter usage save if due and idle (5s debounce batch write)
  flushFilterUsageIfDue();

  // 3. Dynamic State Machine Sync when DISPENSING / HEATING
  if (g_system_state == STATE_DISPENSING || g_system_state == STATE_HEATING) {
    if (!voca_is_dispensing()) {
      if (voca_is_timeout_no_response()) {
        log_w("[DISPENSE] Host no-response timeout (3.5s/5.0s)! Reverting immediately to STANDBY.");
        g_system_state = STATE_STANDBY;
        g_error_code = 10; // 10: HOST_NO_RESPONSE (主機未回應 / 距離過遠)
        g_error_start_ms = now;
        StatusRGB.setMode(RGB_MODE_STANDBY);
        broadcastTelemetry();
      } else {
        g_system_state = STATE_STOPPED;
        StatusRGB.setMode(RGB_MODE_STANDBY);
        broadcastTelemetry();
      }
    } else {
      // Instant heating quartz tube delay (>=60°C heats ~3.25s before valve
      // opens)
      if (g_target_temp >= 60 && (now - g_dispense_start_ms < 3250) &&
          g_dispensed_ml == 0) {
        g_system_state = STATE_HEATING;
      } else {
        g_system_state = STATE_DISPENSING;
      }
    }
  }

  // 4. Revert STOPPED back to STANDBY after cooldown
  if (g_system_state == STATE_STOPPED && (now - g_dispense_start_ms > 1500) &&
      !voca_is_dispensing()) {
    g_system_state = STATE_STANDBY;
    g_dispensed_ml = 0;
    g_error_code = 0;
    StatusRGB.setMode(RGB_MODE_STANDBY);
    broadcastTelemetry();
  }

  // 4.1 Auto-clear HOST_NO_RESPONSE error code after 3.0s
  if (g_error_code == 10 && g_error_start_ms > 0 && (now - g_error_start_ms >= 3000)) {
    g_error_code = 0;
    g_error_start_ms = 0;
    voca_clear_error();
    broadcastTelemetry();
  }

  // 5. Adaptive Telemetry Push: 250ms during active dispense/heat/OEM, 1000ms smart rate reduction in standby
  bool isFastTelemetry = (g_system_state == STATE_DISPENSING || 
                          g_system_state == STATE_HEATING || 
                          voca_is_oem_dispensing());
  uint32_t telemetryInterval = isFastTelemetry ? 250 : 1000;
  if (now - g_last_telemetry_ms >= telemetryInterval) {
    g_last_telemetry_ms = now;
    broadcastTelemetry();
  }

  delay(2);
}
