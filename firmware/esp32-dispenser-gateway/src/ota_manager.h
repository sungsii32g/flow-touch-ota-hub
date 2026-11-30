/**
 * @file ota_manager.h
 * @brief SHIBURG WORKS - Verified Cryptographic OTA Manager Interface (Stage 2)
 *
 * Enforces:
 *  - Pinned HTTPS source allowlist (GitHub Release flow-touch-ota-hub only)
 *  - Offline Studio ECDSA P-256 (ES256 / SHA-256) manifest signature verification
 *  - Monotonic security_version anti-rollback floor stored in NVS (vft_cfg)
 *  - 8MB PSRAM full pre-download + SHA-256 validation before touching LittleFS flash
 *  - Inactive dual-partition U_FLASH write + streaming SHA-256 verification before boot switch
 */
#ifndef FLOW_TOUCH_OTA_MANAGER_H
#define FLOW_TOUCH_OTA_MANAGER_H

#include <Arduino.h>
#include <Preferences.h>

typedef bool (*OtaSafetyPredicateFn)(void);
typedef void (*OtaPrepareStopFn)(void);

struct OtaStatusSnapshot {
  char phase[24];          // IDLE, CHECKING, AVAILABLE, UP_TO_DATE, DOWNLOADING_FS, DOWNLOADING_FW, FLASHING_FS, REBOOTING, ERROR
  char channel[12];        // stable | beta
  uint8_t progress;        // 0..100
  bool busy;
  bool update_available;
  bool manifest_verified;
  bool safety_blocked;
  bool psram_ok;
  size_t free_psram_bytes;

  char current_version[24];
  uint32_t current_security_version;
  uint32_t min_security_version;

  char candidate_tag[32];
  char candidate_version[24];
  uint32_t candidate_security_version;
  char candidate_channel[12];
  char candidate_key_id[8];
  char candidate_fw_sha256[68];
  uint32_t candidate_fw_size;
  char candidate_fs_sha256[68];
  uint32_t candidate_fs_size;

  char last_error[160];
  char last_event[64];
};

void otaInitOnBoot(Preferences &prefs, const char *nvsNamespace,
                   OtaSafetyPredicateFn isSafeToOtaFn,
                   OtaPrepareStopFn prepareStopFn);
void otaConfirmBootSuccess(Preferences &prefs, const char *nvsNamespace);

bool otaIsBusy();
bool otaIsFlashingFs();
bool otaStartCheck(const char *channel);
bool otaStartInstall(const char *expectedTag, bool confirmed, String &errOut);
void otaGetStatus(OtaStatusSnapshot &out);
String otaConsumeJustUpdatedTag(Preferences &prefs, const char *nvsNamespace);

#endif // FLOW_TOUCH_OTA_MANAGER_H
