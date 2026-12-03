# Flow Touch Open Framework & OTA Hub (v1.6.9)

> **商標免責聲明 (Trademark & Compatibility Disclaimer)**：本專案為獨立開發之開源智慧控制器應用框架，與 **VOCA** 原廠無任何隸屬、授權、贊助或官方合作關係；品牌名稱僅用於客觀標示硬體相容性。本軟體與編譯框架依 **AS-IS（現況交付）** 提供，高溫出水具物理燙傷風險，請務必自行確認硬體接線與安全防護。

---

## 系統運作架構 (System Architecture)

<p align="center">
  <img src="./references/photos/系統運作架構示意圖.jpg" width="100%" alt="Flow Touch 系統運作架構示意圖" />
</p>

---

## 架構定位（Open Application Framework + Closed Binary RF SDK + Signed OTA）

本倉庫專責對外提供 **可直接編譯、二次擴充控制介面與經數位簽章驗證之 OTA 雲端升級** 框架：
- `pwa/`：Vue 3 + Tailwind 控制面板前端（6 款可切換控制錶盤、離線繁中語音引擎、跨手機設定同步與 `.json` 匯出還原工具）。
- `firmware/esp32-dispenser-gateway/src/main.cpp` & `status_rgb.*`：ESP32-S3 雙模式 Wi-Fi（Plan B + Captive Portal）、NVS 持久儲存（`vft_cfg`）、WebSocket 即時控制與 REST API 應用框架。
- `firmware/esp32-dispenser-gateway/sdk/`：預編譯的 ESP32-S3 射頻控制靜態函式庫（`libvoca_rf_sdk.a`）與公開應用介面（`lib/voca_rf_sdk/src/voca_rf_sdk.h`）。底層時序演算法與實測捕捉資料不置於本公開倉庫中。
- `config/ota_public_keys.json` & `firmware/.../src/ota_public_keys.h`：官方只讀 ECDSA P-256 (`ES256`) 驗章公鑰。
- `manifest.json` 與 GitHub Releases：所有正式 `.bin` 映像檔皆由工作室本機編譯後以**離線私鑰簽章**直接發布（公開 CI 工作流僅具唯讀編譯檢查權限，絕不託管簽章私鑰；目前公開版號：`v1.6.9`，安全遞增序號：`1060999`，頻道：`stable`）。

## 本機編譯與燒錄指南（PlatformIO）

1. 先編輯 Wi-Fi 設定範本 `firmware/esp32-dispenser-gateway/data/config/wifi_config.json`（填入您家中的 2.4GHz SSID 與密碼）。
2. 於 `firmware/esp32-dispenser-gateway` 目錄執行編譯與燒錄：
   ```powershell
   pio run
   pio run -t upload
   pio run -t buildfs
   pio run -t uploadfs
   ```
3. 或自 **Releases** 下載已簽章驗證之 `firmware_v1.6.9.bin`、`littlefs_v1.6.9.bin` 與 `manifest.json`。
