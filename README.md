# Flow Touch Open Framework & OTA Hub ($Version)

> **商標免責聲明 (Trademark & Compatibility Disclaimer)**：本專案為獨立開發之開源智慧控制器應用框架，與 **VOCA** 原廠無任何隸屬、授權、贊助或官方合作關係；品牌名稱僅用於客觀標示硬體相容性。本軟體與編譯框架依 **AS-IS（現況交付）** 提供，高溫出水具物理燙傷風險，請務必自行確認硬體接線與安全防護。

---

## 架構定位（Open Application Framework + Closed Binary RF SDK）

本倉庫專責對外提供 **可直接編譯、二次擴充控制介面與 OTA 雲端升級** 的應用框架：
- pwa/：Vue 3 + Tailwind 控制面板前端（6 款可切換控制錶盤、離線繁中語音引擎、跨手機設定同步與 .json 匯出還原工具）。
- irmware/esp32-dispenser-gateway/src/main.cpp & status_rgb.*：ESP32-S3 雙模式 Wi-Fi（Plan B + Captive Portal）、NVS 持久儲存（ft_cfg）、WebSocket 即時控制與 REST API 應用框架。
- irmware/esp32-dispenser-gateway/sdk/：預編譯的 ESP32-S3 射頻控制靜態函式庫（libvoca_rf_sdk.a）與公開應用介面（include/voca_rf_sdk.h）。底層時序演算法與實測捕捉資料不置於本公開倉庫中。
- manifest.json 與 GitHub Releases：提供 ESP32-S3 設備 OTA 版本索引與 .bin 校驗更新包（目前公開版號：$Version，頻道：$Channel）。

## 本機編譯與燒錄指南（PlatformIO）

1. 先複製並編輯 Wi-Fi 設定範本 irmware/esp32-dispenser-gateway/data/config/wifi_config.json（填入您家中的 2.4GHz SSID 與密碼）。
2. 於 irmware/esp32-dispenser-gateway 目錄執行編譯與燒錄：
   `powershell
   pio run
   pio run -t upload
   pio run -t buildfs
   pio run -t uploadfs
   `
3. 或直接自本倉庫 **Releases** 下載已編譯好的 irmware_v1.6.8.bin 與 littlefs_v1.6.8.bin。