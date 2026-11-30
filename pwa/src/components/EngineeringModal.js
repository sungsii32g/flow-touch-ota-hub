/*
 * Flow Touch - Third-Party Compatible Controller for VOCA Water Dispenser
 * 
 * Copyright (C) 2026 SHIBURG WORKS. All Rights Reserved.
 * Open-Source License: MIT
 * DISCLAIMER & AS-IS NOTICE:
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 * 
 * TRADEMARK DISCLAIMER:
 * Independent third-party project. Not affiliated with, authorized, or endorsed by VOCA.
 * The term "VOCA" is used solely for objective compatibility reference.
 */

// --- Engineering Modal Component (All Maintenance Tools as Step-by-Step SOP Wizards with Manual Verification) ---
    const EngineeringModal = {
      props: ['dispenser', 'initialTab'],
      emits: ['close'],
      setup(props, { emit }) {
        const activeTab = ref(props.initialTab || 'wifi');
        watch(() => props.initialTab, (newTab) => {
          if (newTab) activeTab.value = newTab;
        });

        // --- TAB 0: Home WiFi Network (Plan B) ---
        const wifiSsid = ref('ArubaWifi');
        const wifiPassword = ref('Welcome0987');
        const wifiHostname = ref('SHIBURG');
        const fallbackApPass = ref('12345678');
        const isSavingWifi = ref(false);
        const wifiSaveSuccess = ref(false);
        const copyMdnsSuccess = ref(false);

        // --- TAB RF HARDWARE & S3 TEMP DIAGNOSTICS ---
        const activeModuleView = ref('standard');
        const isTestingTx = ref(false);
        const isProbingHw = ref(false);
        const hwLogList = ref([
          { time: new Date().toLocaleTimeString(), text: '系統就緒，可點擊下方按鈕進行硬體探測或射頻發射測試。', type: 'info' }
        ]);

        const manualHwDiag = ref(null);
        const selectedVocTestType = ref(0); // 0=STOP, 1=28C, 2=60C, 3=85C, 4=95C, 5=Pairing, 6=Eng, 7=Wakeup, 8=Keepalive

        const vocTestPayloads = [
                  { type: 0, name: '安全停水測試', hex: 'SDK 停水控制序列' },
        { type: 1, name: '常溫出水測試 (28°C)', hex: 'SDK 定溫定量控制' },
        { type: 2, name: '溫水出水測試 (60°C)', hex: 'SDK 定溫定量控制' },
        { type: 3, name: '熱水出水測試 (85°C)', hex: 'SDK 定溫定量控制' },
        { type: 4, name: '沸水出水測試 (95°C)', hex: 'SDK 定溫定量控制' },
        { type: 5, name: '對頻配對信號 A', hex: 'SDK 配對程序' },
        { type: 6, name: '工程模式信號', hex: 'SDK 維護指令' },
        { type: 7, name: '待機喚醒測試', hex: 'SDK 狀態同步' },
        { type: 8, name: '保活心跳信號', hex: 'SDK 連線保活' }
        ];

        const s3ChipTemp = computed(() => {
          const t = props.dispenser?.telemetry || {};
          const d = manualHwDiag.value || {};
          if (d.s3_chip_temp_c !== undefined && d.s3_chip_temp_c !== null) return d.s3_chip_temp_c;
          if (t.s3_chip_temp_c !== undefined && t.s3_chip_temp_c !== null) return t.s3_chip_temp_c;
          return '42.0';
        });

        const rfChipStatus = computed(() => {
          const t = props.dispenser?.telemetry || {};
          const d = manualHwDiag.value || {};

          // Authentic status calculation: NO fake true fallback
          let isConnected = false;
          if (d.rf_connected !== undefined) {
            isConnected = !!d.rf_connected;
          } else if (t.rf_chip_connected !== undefined) {
            isConnected = !!t.rf_chip_connected;
          }

          const channelMhz = d.channel_mhz || (t.rf_channel_mhz || 2415);
          const statusReg = d.rf_status_reg || t.rf_status_reg || (isConnected ? '0x0E' : '0xFF');
          const configReg = d.rf_config_reg || t.rf_config_reg || (isConnected ? '0x0E' : '0xFF');
          const fifoReg = d.rf_fifo_reg || t.rf_fifo_reg || (isConnected ? '0x11' : '0xFF');

          return {
            connected: isConnected,
            frequency: (channelMhz > 0 ? channelMhz + ' MHz' : '2.4 GHz SDK'),
            status_reg: statusReg,
            config_reg: configReg,
            fifo_reg: fifoReg
          };
        });

        async function probeHardware() {
          isProbingHw.value = true;
          try {
            if (props.dispenser?.ws && props.dispenser.ws.readyState === WebSocket.OPEN) {
              props.dispenser.ws.send(JSON.stringify({ cmd: 'PROBE_HARDWARE' }));
            }
            const res = await fetch('/api/hardware/status');
            if (res.ok) {
              const data = await res.json();
              manualHwDiag.value = data;
              const regSummary = `STATUS: ${data.rf_status_reg || '0xFF'} | CONFIG: ${data.rf_config_reg || '0xFF'} | FIFO: ${data.rf_fifo_reg || '0xFF'}`;
              hwLogList.value.unshift({
                time: new Date().toLocaleTimeString(),
                text: `[探測回饋] nRF24L01+: ${data.rf_connected ? '🟢 通訊正常' : '🔴 未檢測到 (SPI回傳0xFF，請檢查接線/供電)'} | S3核心溫度: ${data.s3_chip_temp_c}°C | 頻率: ${data.channel_mhz}MHz | ${regSummary}`,
                type: data.rf_connected ? 'success' : 'warn'
              });
            } else {
              hwLogList.value.unshift({
                time: new Date().toLocaleTimeString(),
                text: `[探測回饋] 晶片探測訊號已送出，當前溫度: ${s3ChipTemp.value}°C。`,
                type: 'info'
              });
            }
          } catch (e) {
            hwLogList.value.unshift({
              time: new Date().toLocaleTimeString(),
              text: `[探測回饋] 探測請求異常: ${e.message}`,
              type: 'warn'
            });
          } finally {
            setTimeout(() => { isProbingHw.value = false; }, 400);
          }
        }

        async function testRfBurst(repeats = 1) {
          isTestingTx.value = true;
          const curPkt = vocTestPayloads.find(p => p.type === selectedVocTestType.value) || vocTestPayloads[0];
          try {
            if (props.dispenser?.ws && props.dispenser.ws.readyState === WebSocket.OPEN) {
              props.dispenser.ws.send(JSON.stringify({
                cmd: 'TEST_RF_BURST',
                repeats,
                test_type: selectedVocTestType.value
              }));
            } else {
              await fetch(`/api/hardware/test_tx?repeats=${repeats}&type=${selectedVocTestType.value}`, { method: 'POST' });
            }
            hwLogList.value.unshift({
              time: new Date().toLocaleTimeString(),
              text: `[發射測試] 發送 ${repeats} 次 VOCA 射頻封包 (SDK | ${curPkt.name} | Hex: ${curPkt.hex})，板載 WS2812B 亮青藍光。`,
              type: 'success'
            });
            audioHaptics.playBeep(2093, 0.1);
          } catch (e) {
            hwLogList.value.unshift({
              time: new Date().toLocaleTimeString(),
              text: `[發射測試] ⚠️ 發射請求異常: ${e.message}`,
              type: 'warn'
            });
          } finally {
            setTimeout(() => { isTestingTx.value = false; }, 300);
          }
        }

        function testEmergencyStopBurst() {
          props.dispenser?.stopDispense('HARDWARE_TEST_STOP');
          hwLogList.value.unshift({
            time: new Date().toLocaleTimeString(),
            text: `[急停測試] 已連續發送 5 次 STOP 停水封包，板載 WS2812B 紅光爆閃。`,
            type: 'warn'
          });
        }

        // --- ONBOARD WS2812B RGB LED CONTROL ---
        const rgbEnabled = ref(true);

        watch(() => props.dispenser?.telemetry?.rgb_enabled, (val) => {
          if (val !== undefined && val !== null) {
            rgbEnabled.value = !!val;
          }
        }, { immediate: true });

        async function toggleRgb(enabled) {
          rgbEnabled.value = enabled;
          audioHaptics.playClick();
          try {
            if (props.dispenser?.ws && props.dispenser.ws.readyState === WebSocket.OPEN) {
              props.dispenser.ws.send(JSON.stringify({ cmd: 'SET_RGB_ENABLED', enabled: enabled }));
            }
            fetch('/api/rgb/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ enabled: enabled })
            }).catch(() => {});

            hwLogList.value.unshift({
              time: new Date().toLocaleTimeString(),
              text: `[RGB設定] 板載 WS2812B RGB 指示燈已切換為：${enabled ? '🟢 開啟 (狀態動態指示)' : '⚪ 關閉 (全時靜默熄滅)'}，設定已存入晶片。`,
              type: enabled ? 'success' : 'info'
            });
            audioHaptics.playSuccess();
          } catch (e) {
            console.error('Failed to set RGB state', e);
          }
        }

        // --- Verified Cryptographic OTA Panel Controller (Stage 2) ---
        const otaCtrl = window.FlowTouchOta
          ? window.FlowTouchOta.createOtaPanelController({ ref, computed, dispenser: props.dispenser, audioHaptics })
          : {
              otaChannel: ref('stable'), otaConfirmChecked: ref(false), otaConfirmStage: ref(false),
              otaActionMsg: ref(null), otaRebootReadyToReload: ref(false),
              otaState: ref({ phase: 'IDLE', progress: 0, busy: false, current_version: '1.6.9', psram_ok: false }),
              otaPhaseLabel: ref('待命'), shortHash: (s) => s || '-', formatBytesMB: () => '0 KB',
              refreshOtaStatus: async () => {}, checkOtaNow: async () => {},
              prepareOtaConfirm: () => {}, cancelOtaConfirm: () => {}, confirmAndInstallOta: async () => {},
              reloadAppNow: () => {}, stopPolling: () => {}
            };
        watch(activeTab, (tabId) => {
          if (tabId === 'ota') otaCtrl.refreshOtaStatus();
        });
        if (typeof onUnmounted === 'function') {
          onUnmounted(() => otaCtrl.stopPolling());
        }

        // Fetch /config/wifi_config.json on mount if available
        onMounted(async () => {
          try {
            const res = await fetch('/config/wifi_config.json');
            if (res.ok) {
              const cfg = await res.json();
              if (cfg?.wifi_sta?.ssid) wifiSsid.value = cfg.wifi_sta.ssid;
              if (cfg?.wifi_sta?.hostname) wifiHostname.value = cfg.wifi_sta.hostname;
              if (cfg?.fallback_ap?.password) fallbackApPass.value = cfg.fallback_ap.password;
            }
          } catch (e) {
            // Offline or fallback to defaults
          }

          // Fetch RGB status on mount
          try {
            const rRes = await fetch('/api/rgb/status');
            if (rRes.ok) {
              const rData = await rRes.json();
              if (rData && rData.enabled !== undefined) {
                rgbEnabled.value = !!rData.enabled;
              }
            }
          } catch (e) {
            // Ignore
          }

          // Refresh NVS storage overview & OTA status on mount when online
          props.dispenser?.fetchStorageStatus?.();
          otaCtrl.refreshOtaStatus?.();
        });

        // --- Persistent NVS Sync & Backup/Restore Tab ---
        const isSyncingProfile = ref(false);
        const isExportingBackup = ref(false);
        const isImportingBackup = ref(false);
        const includeWifiPassInExport = ref(false);
        const backupActionMsg = ref(null);
        const importPreview = ref(null);
        const importFileName = ref('');
        const importRawText = ref('');
        const importOptions = (typeof reactive === 'function' ? reactive : Vue.reactive)({
          restore_presets_recipes: true,
          restore_client_prefs: true,
          restore_device_prefs: true,
          restore_filter_total: false,
          restore_wifi: false
        });

        async function refreshStorageStatus() {
          const st = await props.dispenser?.fetchStorageStatus?.();
          if (st) {
            backupActionMsg.value = { type: 'info', text: `已更新硬體 NVS 狀態 (設定版次 r${st.ui_rev ?? 0}，累計 ${(Number(st.total_dispensed_ml || 0) / 1000).toFixed(1)} L)` };
          } else {
            backupActionMsg.value = { type: 'info', text: '目前為離線模擬模式，僅顯示本機瀏覽器設定狀態。' };
          }
        }

        async function syncProfileNow() {
          if (!props.dispenser?.syncUiProfileFromGateway) return;
          isSyncingProfile.value = true;
          try {
            const res = await props.dispenser.syncUiProfileFromGateway({ pushLocalIfServerEmpty: true, applyDefaults: true });
            if (res?.ok) {
              audioHaptics.playSuccess();
              backupActionMsg.value = { type: 'success', text: `✓ 已與 ESP32 硬體完成同步 (版次 r${res.ui_rev ?? 0}，模式：${res.action})` };
            } else {
              backupActionMsg.value = { type: 'error', text: res?.skipped ? '離線模擬模式無法向 ESP32 同步。' : '同步失敗，請確認閘道連線。' };
            }
          } finally {
            isSyncingProfile.value = false;
          }
        }

        async function pushProfileNow() {
          if (!props.dispenser?.pushUiProfileToGateway) return;
          isSyncingProfile.value = true;
          try {
            const res = await props.dispenser.pushUiProfileToGateway();
            if (res?.ok) {
              audioHaptics.playSuccess();
              backupActionMsg.value = { type: 'success', text: `✓ 目前手機的常用水溫/水量與配方已寫入硬體 NVS (版次 r${res.ui_rev ?? 0}，占用 ${res.ui_profile_bytes ?? 0} B)。` };
            } else {
              backupActionMsg.value = { type: 'error', text: '寫入硬體失敗，請確認閘道連線或資料大小未超過 3800 B。' };
            }
          } finally {
            isSyncingProfile.value = false;
          }
        }

        async function handleExportBackup() {
          if (!props.dispenser?.exportBackupConfig) return;
          isExportingBackup.value = true;
          backupActionMsg.value = null;
          try {
            const res = await props.dispenser.exportBackupConfig({ includeWifiPass: includeWifiPassInExport.value });
            if (!res?.ok) {
              audioHaptics.playEmergency();
              backupActionMsg.value = { type: 'error', text: res?.error || '匯出失敗' };
              return;
            }
            const blob = new Blob([res.jsonText], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = res.filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            audioHaptics.playSuccess();
            backupActionMsg.value = {
              type: 'success',
              text: `✓ 已下載完整備份檔：${res.filename} (${res.document.wifi_password_included ? '含 Wi-Fi 密碼' : '已遮罩 Wi-Fi 密碼'})`
            };
          } catch (e) {
            audioHaptics.playEmergency();
            backupActionMsg.value = { type: 'error', text: `匯出發生錯誤: ${e.message}` };
          } finally {
            isExportingBackup.value = false;
          }
        }

        function handleBackupFileSelect(event) {
          const file = event?.target?.files?.[0];
          if (!file) return;
          importFileName.value = file.name;
          backupActionMsg.value = null;
          const reader = new FileReader();
          reader.onload = () => {
            const raw = String(reader.result || '');
            const parsed = props.dispenser?.parseBackupPreview?.(raw);
            if (!parsed || !parsed.ok) {
              importPreview.value = null;
              importRawText.value = '';
              audioHaptics.playEmergency();
              backupActionMsg.value = { type: 'error', text: parsed?.error || '無法解析備份檔' };
              return;
            }
            importRawText.value = raw;
            importPreview.value = parsed.summary;
            audioHaptics.playClick();
          };
          reader.readAsText(file, 'utf-8');
        }

        function clearImportPreview() {
          importPreview.value = null;
          importFileName.value = '';
          importRawText.value = '';
        }

        async function applyImportedBackup() {
          if (!importRawText.value || !props.dispenser?.importBackupConfig) return;
          isImportingBackup.value = true;
          try {
            const res = await props.dispenser.importBackupConfig(importRawText.value, { ...importOptions });
            if (!res?.ok) {
              audioHaptics.playEmergency();
              backupActionMsg.value = { type: 'error', text: res?.error || '還原失敗' };
              return;
            }
            backupActionMsg.value = {
              type: 'success',
              text: `✓ 設定還原成功 (${res.online ? '已寫入硬體 NVS' : '已套用本機模擬'})：${(res.restored || []).join(', ')}${res.wifiReconnecting ? ' — Wi-Fi 正在重連中' : ''}`
            };
            clearImportPreview();
          } catch (e) {
            audioHaptics.playEmergency();
            backupActionMsg.value = { type: 'error', text: `還原發生錯誤: ${e.message}` };
          } finally {
            isImportingBackup.value = false;
          }
        }

        // Read current WiFi telemetry or fallback
        const currentWifiInfo = computed(() => {
          const t = props.dispenser?.telemetry || {};
          return {
            connected: t.wifi_connected ?? true,
            mode: t.wifi_mode || (props.dispenser?.isSimulationMode?.value ? 'STA (模擬)' : 'STA'),
            ssid: t.wifi_ssid || wifiSsid.value || 'ArubaWifi',
            ip: t.wifi_ip || '192.168.1.108',
            rssi: t.wifi_rssi || -55,
            mdns_url: t.mdns_url || 'http://SHIBURG.local',
            client_count: t.client_count || 1,
            fallback_password: fallbackApPass.value || '12345678'
          };
        });

        async function saveWifiConfig() {
          isSavingWifi.value = true;
          wifiSaveSuccess.value = false;
          audioHaptics.playClick();

          try {
            if (!props.dispenser.isSimulationMode.value) {
              const res = await fetch('/api/wifi/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  wifi_sta: {
                    enabled: true,
                    ssid: wifiSsid.value,
                    password: wifiPassword.value,
                    hostname: wifiHostname.value,
                    connect_timeout_sec: 15
                  }
                })
              });
              if (res.ok) {
                wifiSaveSuccess.value = true;
                audioHaptics.playSuccess();
              } else {
                audioHaptics.playEmergency();
                alert('儲存 WiFi 設定失敗，請檢查網路連線與參數！');
              }
            } else {
              setTimeout(() => {
                wifiSaveSuccess.value = true;
                audioHaptics.playSuccess();
              }, 400);
            }
          } catch (e) {
            if (props.dispenser.isSimulationMode.value) {
              console.warn('[WiFi] Save fallback to local simulate in demo mode:', e);
              wifiSaveSuccess.value = true;
              audioHaptics.playSuccess();
            } else {
              console.error('[WiFi] Real hardware save error:', e);
              audioHaptics.playEmergency();
              alert(`儲存 WiFi 發生錯誤: ${e.message}`);
            }
          } finally {
            isSavingWifi.value = false;
          }
        }

        function copyMdnsUrl() {
          const url = currentWifiInfo.value.mdns_url || 'http://SHIBURG.local';
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(() => {
              copyMdnsSuccess.value = true;
              audioHaptics.playSuccess();
              setTimeout(() => { copyMdnsSuccess.value = false; }, 2000);
            }).catch(() => {
              copyMdnsSuccess.value = true;
              setTimeout(() => { copyMdnsSuccess.value = false; }, 2000);
            });
          } else {
            copyMdnsSuccess.value = true;
            setTimeout(() => { copyMdnsSuccess.value = false; }, 2000);
          }
        }

        // --- TAB 1: Wireless Pairing Wizard (4 Steps with Manual Auditory Gate) ---
        const pairingStep = ref(1); // 1: 斷電10s, 2: 插電開機逼聲, 3: 發送頻率序列, 4: 手動聽音確認
        const pairingCountdown = ref(10);
        const isPairingCounting = ref(false);
        const pairingSelectedCode = ref('67'); // '67' or '44'
        const isPairingSent = ref(false);
        const isPairingSuccess = ref(false);
        let pairingTimer = null;

        function startPairingWait() {
          isPairingCounting.value = true;
          pairingCountdown.value = 10;
          audioHaptics.playBeep(1760, 0.12);

          if (pairingTimer) clearInterval(pairingTimer);
          pairingTimer = setInterval(() => {
            pairingCountdown.value--;
            if (pairingCountdown.value <= 0) {
              clearInterval(pairingTimer);
              pairingTimer = null;
              isPairingCounting.value = false;
              audioHaptics.playSuccess();
            }
          }, 1000);
        }

        async function triggerPairingCode(type) {
          pairingSelectedCode.value = type;
          isPairingSent.value = true;
          await props.dispenser.sendPairingSequence(type);
          // Advance to Step 4 for manual sound verification
          pairingStep.value = 4;
        }

        function confirmPairingSuccess() {
          isPairingSuccess.value = true;
          audioHaptics.playSuccess();
          audioHaptics.playAckBeep(pairingSelectedCode.value === '67' ? '07' : '02');
        }

        function resetPairingWizard() {
          if (pairingTimer) clearInterval(pairingTimer);
          pairingStep.value = 1;
          isPairingCounting.value = false;
          pairingCountdown.value = 10;
          isPairingSent.value = false;
          isPairingSuccess.value = false;
          audioHaptics.playClick();
        }

        // --- TAB 2: Filter Reset Wizard (4 Steps with Authentic Remote Control Acoustics) ---
        const filterStep = ref(1); // 1: 更換實體濾芯, 2: 輸入工程授權碼 22222222, 3: 設定加侖數, 4: 發送與遙控器嗶聲確認
        const filterPinInput = ref('');
        const isFilterPinValid = computed(() => filterPinInput.value === '22222222');
        const isFilterSent = ref(false);
        const isFilterResetDone = ref(false);
        const filterCapacityGal = ref(800); // 預設 800 加侖
        const isFilterSending = ref(false);

        function fillFilterPin() {
          filterPinInput.value = '22222222';
          audioHaptics.playClick();
        }

        function appendFilterPin(digit) {
          if (filterPinInput.value.length < 8) {
            filterPinInput.value += String(digit);
            audioHaptics.playClick();
          }
        }

        function clearFilterPin() {
          filterPinInput.value = '';
          audioHaptics.playClick();
        }

        function unlockFilterPin() {
          if (isFilterPinValid.value) {
            audioHaptics.hapticUnlockSuccess();
            audioHaptics.playSuccess();
            filterStep.value = 3;
          } else {
            audioHaptics.hapticEmergency();
            audioHaptics.playEmergency();
          }
        }

        function setCapacity(gal) {
          filterCapacityGal.value = gal;
          audioHaptics.playClick();
        }

        async function triggerFilterProtocol() {
          isFilterSending.value = true;
          isFilterSent.value = true;
          audioHaptics.playClick();
          try {
            if (props.dispenser.resetFilterCapacity) {
              await props.dispenser.resetFilterCapacity(filterCapacityGal.value);
            } else {
              await props.dispenser.resetFilterTo800Gal();
            }
            isFilterResetDone.value = true;
          } finally {
            isFilterSending.value = false;
          }
        }

        function confirmFilterSuccess() {
          isFilterResetDone.value = true;
          audioHaptics.playSuccess();
        }

        function resetFilterWizard() {
          filterStep.value = 1;
          filterPinInput.value = '';
          isFilterSent.value = false;
          isFilterResetDone.value = false;
          isFilterSending.value = false;
          audioHaptics.playClick();
        }

        // --- TAB 3: Host Self-Calibration Wizard (3 Steps with Manual Sound Gate) ---
        const calibStep = ref(1); // 1: 環境檢查, 2: 發送 88888888 檢驗進度, 3: 手動判定聲響 (長嗶 vs 三短嗶)
        const calibProgress = ref(0);
        const calibCountdown = ref(56);
        const isCalibRunning = ref(false);
        const calibResult = ref(null); // 'PASS' or 'FAIL'
        let calibTimer = null;

        async function triggerCalibrationRun() {
          isCalibRunning.value = true;
          calibProgress.value = 0;
          calibCountdown.value = 56;
          calibResult.value = null;

          await props.dispenser.startSelfCalibration();

          if (calibTimer) clearInterval(calibTimer);
          calibTimer = setInterval(() => {
            calibCountdown.value--;
            calibProgress.value = Math.round(((56 - calibCountdown.value) / 56) * 100);
            if (calibCountdown.value <= 0) {
              clearInterval(calibTimer);
              calibTimer = null;
              calibProgress.value = 100;
              isCalibRunning.value = false;
              // Advance to Step 3 for manual sound determination
              calibStep.value = 3;
            }
          }, 1000);
        }

        function confirmCalibResult(result) {
          if (calibTimer) {
            clearInterval(calibTimer);
            calibTimer = null;
          }
          calibResult.value = result;
          if (result === 'PASS') {
            audioHaptics.playLongBeep();
            props.dispenser.setErrorCode(0);
          } else {
            audioHaptics.playTripleBeep();
            props.dispenser.setErrorCode(7);
          }
        }

        function resetCalibWizard() {
          if (calibTimer) {
            clearInterval(calibTimer);
            calibTimer = null;
          }
          calibStep.value = 1;
          calibProgress.value = 0;
          calibCountdown.value = 56;
          isCalibRunning.value = false;
          calibResult.value = null;
          audioHaptics.playClick();
        }

        // --- TAB 4: Hot Water Temp & Flow Wizard (4 Steps with Manual Water Gate) ---
        const waterCalibStep = ref(1); // 1: 放置量杯, 2: 執行 60°C 100cc 基準出水, 3: 手動確認出水結束, 4: 設定補償係數
        const isHotWaterRunning = ref(false);
        const hotWaterProgress = ref(0);
        const isHotWaterTested = ref(false);
        const localCalibFactor = ref(props.dispenser.calibFactor.value);
        let waterFlowWatcher = null;

        function startHotWaterTest() {
          isHotWaterRunning.value = true;
          hotWaterProgress.value = 0;
          props.dispenser.setPresetTemp(60);
          audioHaptics.playWarmUp();

          if (!props.dispenser.isSimulationMode.value) {
            props.dispenser.startHotWaterTestFlow();
            if (waterFlowWatcher) clearInterval(waterFlowWatcher);
            waterFlowWatcher = setInterval(() => {
              const ml = (props.dispenser.telemetry && props.dispenser.telemetry.dispensed_ml) || 0;
              hotWaterProgress.value = Math.min(100, Math.round((ml / 100) * 100));
              const st = props.dispenser.telemetry && props.dispenser.telemetry.state;
              if ((ml >= 100 || (ml >= 80 && st === 'IDLE')) && hotWaterProgress.value > 0) {
                clearInterval(waterFlowWatcher);
                waterFlowWatcher = null;
                hotWaterProgress.value = 100;
                isHotWaterRunning.value = false;
                isHotWaterTested.value = true;
                audioHaptics.playSuccess();
                waterCalibStep.value = 3;
              }
            }, 200);
          } else {
            let simMl = 0;
            if (waterFlowWatcher) clearInterval(waterFlowWatcher);
            waterFlowWatcher = setInterval(() => {
              simMl += 10;
              hotWaterProgress.value = Math.min(100, simMl);
              if (simMl >= 100) {
                clearInterval(waterFlowWatcher);
                waterFlowWatcher = null;
                isHotWaterRunning.value = false;
                isHotWaterTested.value = true;
                audioHaptics.playSuccess();
                waterCalibStep.value = 3;
              }
            }, 300);
          }
        }

        function confirmWaterTestDone() {
          if (waterFlowWatcher) {
            clearInterval(waterFlowWatcher);
            waterFlowWatcher = null;
          }
          isHotWaterRunning.value = false;
          waterCalibStep.value = 4;
          audioHaptics.playClick();
        }

        function saveFactor() {
          props.dispenser.saveCalibFactor(localCalibFactor.value);
          audioHaptics.playSuccess();
          alert(`已成功儲存熱水補償係數: ${localCalibFactor.value}！\n(提示: 數值越小出水量越大)`);
        }

        function resetWaterCalibWizard() {
          if (waterFlowWatcher) clearInterval(waterFlowWatcher);
          waterCalibStep.value = 1;
          isHotWaterRunning.value = false;
          hotWaterProgress.value = 0;
          isHotWaterTested.value = false;
          audioHaptics.playClick();
        }

        // --- TAB 5: Citric Acid Descaling Wizard (6 Steps Standard SOP) ---
        const citricStep = ref(1); // 1 to 6
        const citricCycle = ref(1); // 1 or 2 in Step 3
        const isCitricRunning = ref(false);
        const citricDispensed = ref(0);
        const citricPhase1Done = ref(false);
        const citricPhase2Done = ref(false);
        let citricFlowWatcher = null;

        function startCitricHotWash(cycleNum) {
          isCitricRunning.value = true;
          citricDispensed.value = 0;
          citricCycle.value = cycleNum;
          props.dispenser.setPresetTemp(60);
          props.dispenser.updateCustomVolume ? props.dispenser.updateCustomVolume(9999) : null;
          audioHaptics.playWarmUp();

          if (!props.dispenser.isSimulationMode.value) {
            props.dispenser.ws.sendDispense(60, 9999, false, 'citric_acid_cleaning_token');
            if (citricFlowWatcher) clearInterval(citricFlowWatcher);
            citricFlowWatcher = setInterval(() => {
              const ml = (props.dispenser.telemetry && props.dispenser.telemetry.dispensed_ml) || 0;
              citricDispensed.value = ml;
              const st = props.dispenser.telemetry && props.dispenser.telemetry.state;
              if (ml >= 9999 || (st === 'IDLE' && ml > 500 && !props.dispenser.isDispensing.value)) {
                clearInterval(citricFlowWatcher);
                citricFlowWatcher = null;
                isCitricRunning.value = false;
                audioHaptics.playSuccess();
                audioHaptics.playBeep(2093, 0.2);
                if (cycleNum === 1) {
                  citricCycle.value = 2;
                } else {
                  citricPhase1Done.value = true;
                }
              }
            }, 300);
          } else {
            if (citricFlowWatcher) clearInterval(citricFlowWatcher);
            citricFlowWatcher = setInterval(() => {
              citricDispensed.value += 25;
              if (citricDispensed.value >= 9999) {
                citricDispensed.value = 9999;
                clearInterval(citricFlowWatcher);
                citricFlowWatcher = null;
                isCitricRunning.value = false;
                audioHaptics.playSuccess();
                if (cycleNum === 1) {
                  citricCycle.value = 2;
                } else {
                  citricPhase1Done.value = true;
                }
              }
            }, 100);
          }
        }

        function startCitricRinse() {
          isCitricRunning.value = true;
          citricDispensed.value = 0;
          props.dispenser.setPresetTemp(28);
          props.dispenser.updateCustomVolume ? props.dispenser.updateCustomVolume(9999) : null;
          audioHaptics.playClick();

          if (!props.dispenser.isSimulationMode.value) {
            props.dispenser.ws.sendDispense(28, 9999, false, 'citric_acid_rinse_token');
            if (citricFlowWatcher) clearInterval(citricFlowWatcher);
            citricFlowWatcher = setInterval(() => {
              const ml = (props.dispenser.telemetry && props.dispenser.telemetry.dispensed_ml) || 0;
              citricDispensed.value = ml;
              const st = props.dispenser.telemetry && props.dispenser.telemetry.state;
              if (ml >= 9999 || (st === 'IDLE' && ml > 500 && !props.dispenser.isDispensing.value)) {
                clearInterval(citricFlowWatcher);
                citricFlowWatcher = null;
                isCitricRunning.value = false;
                citricPhase2Done.value = true;
                audioHaptics.playSuccess();
                audioHaptics.playLongBeep();
              }
            }, 300);
          } else {
            if (citricFlowWatcher) clearInterval(citricFlowWatcher);
            citricFlowWatcher = setInterval(() => {
              citricDispensed.value += 25;
              if (citricDispensed.value >= 9999) {
                citricDispensed.value = 9999;
                clearInterval(citricFlowWatcher);
                citricFlowWatcher = null;
                isCitricRunning.value = false;
                citricPhase2Done.value = true;
                audioHaptics.playSuccess();
              }
            }, 100);
          }
        }

        function stopCitricDispense() {
          if (citricFlowWatcher) {
            clearInterval(citricFlowWatcher);
            citricFlowWatcher = null;
          }
          isCitricRunning.value = false;
          audioHaptics.playEmergency();
          if (!props.dispenser.isSimulationMode.value) {
            props.dispenser.triggerEmergencyStop('USER_CITRIC_STOP');
          }
        }

        function resetCitricWizard() {
          if (citricFlowWatcher) clearInterval(citricFlowWatcher);
          isCitricRunning.value = false;
          citricStep.value = 1;
          citricCycle.value = 1;
          citricDispensed.value = 0;
          citricPhase1Done.value = false;
          citricPhase2Done.value = false;
          audioHaptics.playClick();
        }

        // --- TAB 6: Pressure & Diagnostics ---
        const psiValue = computed(() => {
          const bar = (props.dispenser.telemetry && props.dispenser.telemetry.static_pressure_bar) || props.dispenser.inletPressureBar.value || 0;
          return (bar * 14.5038).toFixed(1);
        });

        const dynamicPsiValue = computed(() => {
          const bar = (props.dispenser.telemetry && props.dispenser.telemetry.dynamic_pressure_bar) || 0;
          return (bar * 14.5038).toFixed(1);
        });

        const pressureStatus = computed(() => {
          const p = (props.dispenser.telemetry && props.dispenser.telemetry.static_pressure_bar) || props.dispenser.inletPressureBar.value || 0;
          if (p < 1.0) return { label: '水壓嚴重過低 (E04)', color: 'text-red-400', badge: 'bg-red-950/60 border-red-500' };
          if (p < 1.8) return { label: '水壓稍低 (建議檢查供水)', color: 'text-amber-400', badge: 'bg-amber-950/60 border-amber-500' };
          if (p <= 3.5) return { label: '水壓正常穩定 (最佳運作)', color: 'text-emerald-400', badge: 'bg-emerald-950/60 border-emerald-500' };
          return { label: '水壓偏高 (建議加裝減壓閥)', color: 'text-rose-400', badge: 'bg-rose-950/60 border-rose-500' };
        });

        const currentError = computed(() => {
          return props.dispenser?.currentErrorMatrix?.value || props.dispenser?.currentErrorMatrix || {
            code: 'E00', name: 'NORMAL', severity: 'NORMAL', desc: '系統正常待命', fix: '無需動作'
          };
        });

        function injectError(code) {
          props.dispenser.setErrorCode(code);
        }

        function clearAllErrors() {
          props.dispenser.setErrorCode(0);
        }

        function toggleScaldLock(enabled) {
          props.dispenser?.setScaldLockEnabled?.(enabled);
          hwLogList.value.unshift({
            time: new Date().toLocaleTimeString(),
            text: `[防燙安全鎖] 高溫安全鎖已切換為：${enabled ? '🔒 開啟 (>45°C 需滑動/長按解鎖)' : '🔓 關閉 (高溫免解鎖直接出水)'}。`,
            type: enabled ? 'warn' : 'info'
          });
        }

        return {
          activeTab,
          activeModuleView, isTestingTx, isProbingHw, hwLogList, s3ChipTemp, rfChipStatus,
          selectedVocTestType, vocTestPayloads,
          probeHardware, testRfBurst, testEmergencyStopBurst,
          wifiSsid, wifiPassword, wifiHostname, isSavingWifi, wifiSaveSuccess, copyMdnsSuccess, currentWifiInfo, saveWifiConfig, copyMdnsUrl,
          pairingStep, pairingCountdown, isPairingCounting, pairingSelectedCode, isPairingSent, isPairingSuccess,
          startPairingWait, triggerPairingCode, confirmPairingSuccess, resetPairingWizard,
          filterStep, filterPinInput, isFilterPinValid, fillFilterPin, appendFilterPin, clearFilterPin, unlockFilterPin,
          isFilterSent, isFilterResetDone, filterCapacityGal, isFilterSending, setCapacity, triggerFilterProtocol, confirmFilterSuccess, resetFilterWizard,
          calibStep, calibProgress, calibCountdown, isCalibRunning, calibResult, triggerCalibrationRun, confirmCalibResult, resetCalibWizard,
          waterCalibStep, isHotWaterRunning, hotWaterProgress, isHotWaterTested, localCalibFactor,
          startHotWaterTest, confirmWaterTestDone, saveFactor, resetWaterCalibWizard,
          citricStep, citricCycle, isCitricRunning, citricDispensed, citricPhase1Done, citricPhase2Done,
          startCitricHotWash, startCitricRinse, stopCitricDispense, resetCitricWizard,
          psiValue, dynamicPsiValue, pressureStatus, injectError, clearAllErrors, currentError,
          rgbEnabled, toggleRgb, toggleScaldLock,
          isSyncingProfile, isExportingBackup, isImportingBackup, includeWifiPassInExport,
          backupActionMsg, importPreview, importFileName, importOptions,
          refreshStorageStatus, syncProfileNow, pushProfileNow, handleExportBackup,
          handleBackupFileSelect, clearImportPreview, applyImportedBackup,
          ...otaCtrl
        };
      },
      template: `
        <div class="fixed inset-0 z-50 bg-black/80 backdrop-blur-xl flex items-center justify-center p-3 sm:p-6 animate-fade-in select-none">
          <div class="w-full max-w-3xl max-h-[92vh] bg-[#0c1017] border border-cyan-500/30 rounded-3xl shadow-[0_0_50px_rgba(0,229,255,0.2)] flex flex-col overflow-hidden">
            
            <!-- Modal Header -->
            <div class="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-black/40">
              <div class="flex items-center space-x-3">
                <div class="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/>
                    <circle cx="12" cy="12" r="3" stroke-width="2"/>
                  </svg>
                </div>
                <div>
                  <h2 class="text-base font-extrabold text-white tracking-wide">第三方相容工程向導與診斷中樞</h2>
                  <p class="text-[11px] text-gray-400 font-mono">COMPATIBLE WITH VOCA R2 PROTOCOL • AUDITORY VERIFICATION</p>
                </div>
              </div>
              <button 
                @click="$emit('close')"
                class="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-gray-400 hover:text-white transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <!-- Tab Navigation Bar -->
            <div class="flex items-center space-x-1 px-4 py-2 bg-black/30 border-b border-white/5 overflow-x-auto">
              <button
                v-for="t in [
                  { id: 'wifi', name: '📶 區網 WiFi' },
                  { id: 'backup', name: '💾 備份與同步' },
                  { id: 'ota', name: '🚀 安全更新' },
                  { id: 'rf_hardware', name: '📡 射頻硬體與溫度' },
                  { id: 'pairing', name: '無線配對' },
                  { id: 'filter', name: '更換濾芯' },
                  { id: 'calibration', name: '主機自我校正' },
                  { id: 'water_temp', name: '水溫流量微調' },
                  { id: 'citric_acid', name: '🍋 檸檬酸清洗' },
                  { id: 'pressure', name: '進水水壓監控' },
                  { id: 'diagnostics', name: '錯誤碼診斷' }
                ]"
                :key="t.id"
                @click="activeTab = t.id"
                class="px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer"
                :class="activeTab === t.id 
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-[0_0_12px_rgba(0,229,255,0.2)]' 
                  : 'text-gray-400 hover:text-white hover:bg-white/5'"
              >
                {{ t.name }}
              </button>
            </div>

            <!-- Tab Content Area -->
            <div class="flex-1 overflow-y-auto p-5 space-y-4">

              <!-- ========================================== -->
              <!-- TAB 0: HOME WIFI & LAN ACCESS (Plan B)      -->
              <!-- ========================================== -->
              <div v-if="activeTab === 'wifi'" class="space-y-4">
                <!-- Status Banner -->
                <div class="p-4 bg-gradient-to-r from-emerald-950/40 via-cyan-950/20 to-black border border-emerald-500/40 rounded-2xl shadow-[0_0_25px_rgba(16,185,129,0.15)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div class="flex items-center space-x-3.5">
                    <div class="relative w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-500/50 flex items-center justify-center text-emerald-400">
                      <span class="absolute -top-1 -right-1 flex h-3 w-3">
                        <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span class="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                      </span>
                      <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0"/>
                      </svg>
                    </div>
                    <div>
                      <div class="flex items-center space-x-2">
                        <h4 class="text-sm font-black text-white">家用 WiFi 區域網路中樞 (Plan B)</h4>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          {{ currentWifiInfo.mode }}
                        </span>
                      </div>
                      <p class="text-xs text-gray-400 mt-0.5">
                        SSID: <span class="font-mono text-cyan-300 font-semibold">{{ currentWifiInfo.ssid }}</span> 
                        • 訊號: <span class="font-mono text-emerald-300">{{ currentWifiInfo.rssi }} dBm</span>
                      </p>
                    </div>
                  </div>
                  <div class="flex items-center space-x-2">
                    <div class="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-right">
                      <div class="text-[10px] text-gray-400 font-mono">分配 IP 位址</div>
                      <div class="text-xs font-mono font-bold text-white tracking-wider">{{ currentWifiInfo.ip }}</div>
                    </div>
                    <div class="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-right">
                      <div class="text-[10px] text-gray-400 font-mono">在線裝置</div>
                      <div class="text-xs font-mono font-bold text-cyan-300">{{ currentWifiInfo.client_count }} 台</div>
                    </div>
                  </div>
                </div>

                <!-- mDNS Quick URL & Guide -->
                <div class="p-4 bg-cyan-950/20 border border-cyan-500/30 rounded-2xl space-y-3">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-bold text-cyan-300 flex items-center space-x-1.5">
                      <span>🔗 區域網路專屬直達網址 (mDNS)</span>
                    </span>
                    <span class="text-[10px] text-gray-400 font-mono">免記 IP • 全家隨開即用</span>
                  </div>
                  
                  <div class="flex items-center space-x-2 bg-black/50 p-2 rounded-xl border border-white/10">
                    <input 
                      type="text" 
                      readonly 
                      :value="currentWifiInfo.mdns_url" 
                      class="flex-1 bg-transparent text-sm font-mono text-cyan-300 font-bold px-2 py-1 outline-none select-all"
                    />
                    <button 
                      @click="copyMdnsUrl"
                      class="px-3 py-1.5 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 rounded-lg text-xs font-semibold active:scale-95 transition cursor-pointer flex items-center space-x-1"
                    >
                      <span>{{ copyMdnsSuccess ? '✓ 已複製' : '📋 複製網址' }}</span>
                    </button>
                    <a 
                      :href="currentWifiInfo.mdns_url" 
                      target="_blank"
                      class="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-gray-300 rounded-lg text-xs font-semibold active:scale-95 transition cursor-pointer flex items-center space-x-1"
                    >
                      <span>↗ 前往</span>
                    </a>
                  </div>

                  <!-- Multi-Device Safety Instructions -->
                  <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-[11px]">
                    <div class="p-2.5 bg-black/40 rounded-xl border border-white/5 space-y-1">
                      <div class="text-white font-bold flex items-center space-x-1">
                        <span>🏡</span><span>家中全設備免切換</span>
                      </div>
                      <p class="text-gray-400 text-[10px] leading-relaxed">
                        手機、iPad、筆電只要連自家 WiFi，隨時開瀏覽器即可控制，手機外網完全不受影響。
                      </p>
                    </div>

                    <div class="p-2.5 bg-black/40 rounded-xl border border-white/5 space-y-1">
                      <div class="text-amber-300 font-bold flex items-center space-x-1">
                        <span>🛡️</span><span>出水互斥鎖與全域拍停</span>
                      </div>
                      <p class="text-gray-400 text-[10px] leading-relaxed">
                        任一裝置出水時鎖定溫度防干擾；全家任何設備點擊 STOP 或拍擊螢幕皆可無條件立即急停！
                      </p>
                    </div>

                    <div class="p-2.5 bg-black/40 rounded-xl border border-white/5 space-y-1">
                      <div class="text-emerald-300 font-bold flex items-center space-x-1">
                        <span>🔒</span><span>外網實體隔離防護</span>
                      </div>
                      <p class="text-gray-400 text-[10px] leading-relaxed">
                        預設外網無法連線，將高溫 95°C 瞬熱出水限制在家中操作，徹底杜絕外網誤觸水災與燙傷。
                      </p>
                    </div>
                  </div>
                </div>

                <!-- WiFi Config Editor (Plan B) -->
                <div class="p-4 bg-white/[0.03] border border-white/10 rounded-2xl space-y-3">
                  <div class="flex items-center justify-between">
                    <h5 class="text-xs font-bold text-white flex items-center space-x-1.5">
                      <span>⚙️ 家用 WiFi 設定檔 (config/wifi_config.json)</span>
                    </h5>
                    <span class="text-[10px] text-gray-500 font-mono">僅支援 2.4GHz WiFi</span>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div class="space-y-1">
                      <label class="text-[11px] text-gray-400">家中 WiFi 名稱 (SSID)</label>
                      <input 
                        type="text" 
                        v-model="wifiSsid" 
                        placeholder="例如: MyHome_WiFi_2.4G"
                        class="w-full px-3 py-2 bg-black/50 border border-white/10 rounded-xl font-mono text-white focus:border-cyan-400 outline-none"
                      />
                    </div>
                    <div class="space-y-1">
                      <label class="text-[11px] text-gray-400">WiFi 連線密碼 (Password)</label>
                      <input 
                        type="password" 
                        v-model="wifiPassword" 
                        placeholder="請輸入密碼 (留空則不修改)"
                        class="w-full px-3 py-2 bg-black/50 border border-white/10 rounded-xl font-mono text-white focus:border-cyan-400 outline-none"
                      />
                    </div>
                  </div>

                  <div class="flex items-center justify-between pt-1">
                    <div class="flex items-center space-x-2">
                      <span class="text-[10px] text-gray-400">主機名稱 (mDNS):</span>
                      <input 
                        type="text" 
                        v-model="wifiHostname" 
                        class="w-24 px-2 py-1 bg-black/50 border border-white/10 rounded-lg font-mono text-cyan-300 text-[11px] outline-none"
                      />
                      <span class="text-[10px] text-gray-500">.local</span>
                    </div>

                    <button 
                      @click="saveWifiConfig"
                      :disabled="isSavingWifi"
                      class="px-4 py-2 bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-black font-extrabold rounded-xl text-xs shadow-[0_0_15px_rgba(16,185,129,0.3)] active:scale-95 transition cursor-pointer flex items-center space-x-1"
                    >
                      <span v-if="isSavingWifi">連線儲存中...</span>
                      <span v-else>💾 儲存並套用連線 (Plan B)</span>
                    </button>
                  </div>

                  <div v-if="wifiSaveSuccess" class="p-2.5 bg-emerald-950/40 border border-emerald-500/40 rounded-xl text-[11px] text-emerald-300 flex items-center justify-between">
                    <span>✓ WiFi 設定已寫入硬體 NVS 與 LittleFS（更新韌體或檔案系統不遺失）！ESP32 正在嘗試連線家中路由器，連線完成後請使用 http://{{ wifiHostname }}.local 開啟。</span>
                  </div>
                </div>

                <!-- Fallback AP Info Card -->
                <div class="p-3 bg-amber-950/20 border border-amber-500/30 rounded-2xl flex items-center justify-between text-xs text-amber-200/90">
                  <div class="flex items-center space-x-2">
                    <span class="text-amber-400 text-base">⚠️</span>
                    <span><strong>斷網救援熱點 (Fail-Safe)</strong>：若家中路由器關閉或改密碼，ESP32 於 15 秒內自動喚醒熱點 <strong>SHIBURG-FlowTouch</strong> (密碼: {{ currentWifiInfo.fallback_password || '12345678' }})，永不變磚。</span>
                  </div>
                </div>
              </div>

              <!-- ========================================== -->
              <!-- TAB: HARDWARE NVS SYNC & JSON BACKUP      -->
              <!-- ========================================== -->
              <div v-if="activeTab === 'backup'" class="space-y-4">
                <div class="p-4 bg-gradient-to-r from-indigo-950/40 via-cyan-950/20 to-black border border-cyan-500/40 rounded-2xl space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div class="flex items-center space-x-2">
                        <h4 class="text-sm font-black text-white">💾 ESP32 硬體 NVS 持久儲存與跨手機同步</h4>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border"
                          :class="!dispenser.isSimulationMode.value ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-amber-500/20 text-amber-300 border-amber-500/40'">
                          {{ !dispenser.isSimulationMode.value ? 'NVS 硬體即時保護中' : '離線模擬模式' }}
                        </span>
                      </div>
                      <p class="text-[11px] text-gray-400 mt-1">
                        Wi-Fi 帳密、累計濾芯水量、防燙安全鎖、RGB 設定與各支手機共用的常用水溫/水量/飲品配方，已獨立保存於 ESP32 NVS 分區，更新韌體或網頁不遺失。
                      </p>
                    </div>
                    <div class="flex flex-wrap gap-2 shrink-0">
                      <button @click="refreshStorageStatus"
                        class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-white/10 hover:bg-white/15 text-gray-200 transition cursor-pointer">
                        ↻ 更新狀態
                      </button>
                      <button @click="syncProfileNow" :disabled="isSyncingProfile || dispenser.isSimulationMode.value"
                        class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 disabled:opacity-40 transition cursor-pointer">
                        ⬇️ 從硬體拉取
                      </button>
                      <button @click="pushProfileNow" :disabled="isSyncingProfile || dispenser.isSimulationMode.value"
                        class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 disabled:opacity-40 transition cursor-pointer">
                        ⬆️ 推送本機至硬體
                      </button>
                    </div>
                  </div>

                  <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div class="p-2.5 bg-black/40 border border-white/10 rounded-xl">
                      <div class="text-[10px] text-gray-500">共享設定版次</div>
                      <div class="font-mono font-bold text-cyan-300 mt-0.5">r{{ dispenser.storageStatus?.value?.ui_rev ?? dispenser.uiProfileRev?.value ?? 0 }}</div>
                    </div>
                    <div class="p-2.5 bg-black/40 border border-white/10 rounded-xl">
                      <div class="text-[10px] text-gray-500">NVS 配方空間</div>
                      <div class="font-mono font-bold text-white mt-0.5">{{ dispenser.storageStatus?.value?.ui_profile_bytes ?? 0 }} / {{ dispenser.storageStatus?.value?.ui_profile_limit_bytes ?? 3800 }} B</div>
                    </div>
                    <div class="p-2.5 bg-black/40 border border-white/10 rounded-xl">
                      <div class="text-[10px] text-gray-500">硬體累計出水量</div>
                      <div class="font-mono font-bold text-emerald-300 mt-0.5">{{ dispenser.totalDispensedLText?.value || '0.0' }} L</div>
                    </div>
                    <div class="p-2.5 bg-black/40 border border-white/10 rounded-xl">
                      <div class="text-[10px] text-gray-500">最近同步時間</div>
                      <div class="font-mono font-bold text-gray-200 mt-0.5 truncate">{{ dispenser.lastSyncAt?.value || '尚未同步' }}</div>
                    </div>
                  </div>
                </div>

                <div v-if="backupActionMsg"
                  class="p-3 rounded-2xl border text-xs flex items-center justify-between"
                  :class="backupActionMsg.type === 'error'
                    ? 'bg-red-950/40 border-red-500/50 text-red-200'
                    : (backupActionMsg.type === 'success' ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-200' : 'bg-cyan-950/30 border-cyan-500/40 text-cyan-200')">
                  <span>{{ backupActionMsg.text }}</span>
                  <button @click="backupActionMsg = null" class="text-xs opacity-70 hover:opacity-100 ml-3 cursor-pointer">✕</button>
                </div>

                <div class="p-4 bg-white/[0.03] border border-white/10 rounded-2xl space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h5 class="text-xs font-bold text-white">📤 一鍵匯出完整設定備份檔 (.json)</h5>
                      <p class="text-[11px] text-gray-400 mt-0.5">
                        將自訂水溫/水量快捷、飲品配方、面板樣式/語音偏好與主機設定封裝為含 FNV-1a 校驗碼的單一 JSON 檔保存至手機。
                      </p>
                    </div>
                    <button @click="handleExportBackup" :disabled="isExportingBackup"
                      class="px-4 py-2.5 bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-black font-extrabold rounded-xl text-xs shadow-lg active:scale-95 transition cursor-pointer whitespace-nowrap">
                      {{ isExportingBackup ? '產生備份檔中...' : '📥 下載備份 (.json)' }}
                    </button>
                  </div>

                  <label class="flex items-center space-x-2 text-[11px] text-gray-300 cursor-pointer pt-1">
                    <input type="checkbox" v-model="includeWifiPassInExport" class="rounded border-white/20 bg-black/50 text-cyan-400">
                    <span>同時匯出 Wi-Fi 明文密碼（僅供私人更換主機或本機保存；若要分享設定檔給親友請勿勾選）</span>
                  </label>
                </div>

                <div class="p-4 bg-white/[0.03] border border-white/10 rounded-2xl space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h5 class="text-xs font-bold text-white">📥 從備份檔檢視並還原設定</h5>
                      <p class="text-[11px] text-gray-400 mt-0.5">
                        先預覽並通過校驗碼檢查，再自行勾選需要覆蓋的項目（預設不會覆蓋原本的濾芯累積公升數與 Wi-Fi）。
                      </p>
                    </div>
                    <label class="px-4 py-2 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl text-xs font-bold text-white cursor-pointer whitespace-nowrap text-center transition">
                      📂 選擇 .json 備份檔
                      <input type="file" accept=".json,application/json" @change="handleBackupFileSelect" class="hidden">
                    </label>
                  </div>

                  <div v-if="importPreview" class="p-3.5 bg-black/50 border border-cyan-500/30 rounded-2xl space-y-3">
                    <div class="flex items-center justify-between border-b border-white/10 pb-2">
                      <div class="text-xs font-bold text-cyan-300">
                        📄 {{ importFileName }}
                        <span v-if="importPreview.checksumVerified" class="ml-2 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-mono">✓ 校驗通過</span>
                      </div>
                      <button @click="clearImportPreview" class="text-[11px] text-gray-400 hover:text-white cursor-pointer">清除重選</button>
                    </div>

                    <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-gray-300">
                      <div>匯出時間：<span class="font-mono text-white">{{ importPreview.exportedAt }}</span></div>
                      <div>配方數量：<span class="font-mono text-cyan-300">{{ importPreview.recipeCount }} 組</span></div>
                      <div>累計用水：<span class="font-mono text-emerald-300">{{ importPreview.totalDispensedL }} L</span></div>
                      <div>面板樣式：<span class="font-mono text-white">{{ importPreview.dashboardStyle || '-' }}</span></div>
                      <div>溫補係數：<span class="font-mono text-white">{{ importPreview.calibFactor }}</span></div>
                      <div>Wi-Fi SSID：<span class="font-mono text-white">{{ importPreview.wifiSsid || '未包含' }}</span></div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-200 pt-1">
                      <label class="flex items-center space-x-2 cursor-pointer">
                        <input type="checkbox" v-model="importOptions.restore_presets_recipes" class="rounded bg-black/60 text-cyan-400">
                        <span>還原水溫/水量快捷與飲品配方</span>
                      </label>
                      <label class="flex items-center space-x-2 cursor-pointer">
                        <input type="checkbox" v-model="importOptions.restore_client_prefs" class="rounded bg-black/60 text-cyan-400">
                        <span>還原手機錶盤樣式與語音偏好</span>
                      </label>
                      <label class="flex items-center space-x-2 cursor-pointer">
                        <input type="checkbox" v-model="importOptions.restore_device_prefs" class="rounded bg-black/60 text-cyan-400">
                        <span>還原防燙鎖、RGB 燈與溫補係數</span>
                      </label>
                      <label class="flex items-center space-x-2 cursor-pointer text-amber-300">
                        <input type="checkbox" v-model="importOptions.restore_filter_total" class="rounded bg-black/60 text-amber-400">
                        <span>覆蓋硬體濾芯累計公升數 ({{ importPreview.totalDispensedL }} L)</span>
                      </label>
                      <label v-if="importPreview.hasWifi" class="flex items-center space-x-2 cursor-pointer text-amber-300 sm:col-span-2">
                        <input type="checkbox" v-model="importOptions.restore_wifi" class="rounded bg-black/60 text-amber-400">
                        <span>覆蓋 Wi-Fi 設定 ({{ importPreview.wifiSsid }}，{{ importPreview.hasWifiPassword ? '含密碼' : '未含密碼將沿用原密碼' }})</span>
                      </label>
                    </div>

                    <div class="flex justify-end pt-1">
                      <button @click="applyImportedBackup" :disabled="isImportingBackup"
                        class="px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-extrabold rounded-xl text-xs shadow-lg active:scale-95 transition cursor-pointer">
                        {{ isImportingBackup ? '寫入還原中...' : '⚡ 套用勾選項目並寫入硬體' }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- ========================================== -->
              <!-- TAB: VERIFIED CRYPTOGRAPHIC OTA UPGRADE     -->
              <!-- ========================================== -->
              <div v-if="activeTab === 'ota'" class="space-y-4">
                <div class="p-4 bg-gradient-to-r from-cyan-950/40 via-emerald-950/20 to-black border border-cyan-500/40 rounded-2xl space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div class="flex items-center space-x-2">
                        <h4 class="text-sm font-black text-white">🚀 官方簽章雲端安全更新 (Verified OTA)</h4>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          ES256 P-256
                        </span>
                      </div>
                      <p class="text-[11px] text-gray-400 mt-1">
                        僅允許自 SHIBURG WORKS 官方 HTTPS 發布倉下載，須通過離線 ECDSA 數位簽章、防降級序號與 PSRAM 整包 SHA-256 核對才准寫入；原 NVS 累計出水量與 Wi-Fi 將保留。
                      </p>
                    </div>
                    <div class="flex items-center space-x-2 shrink-0">
                      <select v-model="otaChannel" :disabled="otaState.busy"
                        class="px-2.5 py-2 bg-black/60 border border-white/15 rounded-xl text-xs text-white focus:border-cyan-400 focus:outline-none">
                        <option value="stable">穩定正式版 (Stable)</option>
                        <option value="beta">測試先行版 (Beta RC)</option>
                      </select>
                      <button @click="checkOtaNow" :disabled="otaState.busy"
                        class="px-3.5 py-2 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 rounded-xl text-xs font-bold text-cyan-300 cursor-pointer disabled:opacity-50 whitespace-nowrap transition">
                        {{ otaState.phase === 'CHECKING' ? '驗證簽章中...' : '🔍 檢查官方簽章更新' }}
                      </button>
                    </div>
                  </div>

                  <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div class="p-2.5 bg-black/40 rounded-xl border border-white/5">
                      <div class="text-[10px] text-gray-400">目前韌體版號</div>
                      <div class="font-mono font-bold text-cyan-300 mt-0.5">v{{ otaState.current_version }}</div>
                    </div>
                    <div class="p-2.5 bg-black/40 rounded-xl border border-white/5">
                      <div class="text-[10px] text-gray-400">防降級安全地板</div>
                      <div class="font-mono font-bold text-white mt-0.5">#{{ otaState.min_security_version || otaState.current_security_version }}</div>
                    </div>
                    <div class="p-2.5 bg-black/40 rounded-xl border border-white/5">
                      <div class="text-[10px] text-gray-400">8MB PSRAM 預檢緩衝</div>
                      <div class="font-mono font-bold mt-0.5" :class="otaState.psram_ok ? 'text-emerald-400' : 'text-amber-300'">
                        {{ otaState.psram_ok ? formatBytesMB(otaState.free_psram_bytes) : '未偵測' }}
                      </div>
                    </div>
                    <div class="p-2.5 bg-black/40 rounded-xl border border-white/5">
                      <div class="text-[10px] text-gray-400">最近更新狀態</div>
                      <div class="font-mono font-bold text-gray-200 mt-0.5 truncate">{{ otaState.last_event || 'NONE' }}</div>
                    </div>
                  </div>
                </div>

                <!-- Feedback & Live Progress -->
                <div v-if="otaActionMsg"
                  class="p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2"
                  :class="otaActionMsg.type === 'error' ? 'bg-red-950/50 border-red-500/40 text-red-300' : (otaActionMsg.type === 'success' ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300' : 'bg-cyan-950/40 border-cyan-500/40 text-cyan-200')">
                  <span>{{ otaActionMsg.text }}</span>
                  <div class="flex items-center space-x-2 shrink-0">
                    <button v-if="otaRebootReadyToReload" @click="reloadAppNow"
                      class="px-3 py-1 bg-emerald-500 text-black font-bold rounded-lg text-[11px] cursor-pointer">
                      立即重載介面
                    </button>
                    <button @click="otaActionMsg = null" class="text-xs opacity-70 hover:opacity-100 cursor-pointer">✕</button>
                  </div>
                </div>

                <div v-if="otaState.busy || otaState.phase === 'REBOOTING'"
                  class="p-4 bg-black/50 border border-cyan-500/40 rounded-2xl space-y-2.5">
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-bold text-cyan-300">{{ otaPhaseLabel }}</span>
                    <span class="font-mono font-black text-white">{{ otaState.progress }}%</span>
                  </div>
                  <div class="w-full h-2.5 bg-black/70 rounded-full overflow-hidden border border-white/10">
                    <div class="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-300"
                      :style="{ width: otaState.progress + '%' }"></div>
                  </div>
                </div>

                <!-- Verified Candidate Card + Standard Confirmation -->
                <div v-if="otaState.candidate && otaState.manifest_verified"
                  class="p-4 bg-white/[0.03] border border-emerald-500/40 rounded-2xl space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                    <div class="flex items-center space-x-2">
                      <span class="text-sm font-black text-white">{{ otaState.candidate.tag }}</span>
                      <span class="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold">
                        🛡️ Verified by SHIBURG WORKS ({{ otaState.candidate.key_id }})
                      </span>
                    </div>
                    <span class="text-[11px] font-mono text-gray-300">sec_ver: {{ otaState.candidate.security_version }}</span>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-gray-300 bg-black/40 p-3 rounded-xl border border-white/5">
                    <div>Firmware ({{ formatBytesMB(otaState.candidate.fw_size) }}): <span class="text-cyan-300">{{ shortHash(otaState.candidate.fw_sha256) }}</span></div>
                    <div>LittleFS ({{ formatBytesMB(otaState.candidate.fs_size) }}): <span class="text-cyan-300">{{ shortHash(otaState.candidate.fs_sha256) }}</span></div>
                  </div>

                  <div v-if="otaState.update_available" class="space-y-3 pt-1">
                    <label class="flex items-start space-x-2.5 text-xs text-gray-200 cursor-pointer">
                      <input type="checkbox" v-model="otaConfirmChecked" :disabled="otaState.busy"
                        class="mt-0.5 rounded bg-black/60 border-white/20 text-cyan-400">
                      <span>我已確認現場無人取水，並同意更新期間暫停出水與工程操作，寫入驗證完成後自動重啟（預設高溫鎖與 NVS 設定將自動保留）。</span>
                    </label>

                    <div v-if="!otaConfirmStage" class="flex justify-end">
                      <button @click="prepareOtaConfirm" :disabled="otaState.busy || dispenser?.isDispensing?.value || dispenser?.isHeating?.value"
                        class="px-4 py-2 bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-black font-extrabold rounded-xl text-xs shadow-lg active:scale-95 transition cursor-pointer disabled:opacity-40">
                        🛡️ 準備驗證並安裝更新 ({{ otaState.candidate.tag }})
                      </button>
                    </div>

                    <!-- Standard Double Confirmation Prompt -->
                    <div v-else class="p-3 bg-amber-950/40 border border-amber-400/50 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div class="text-xs text-amber-200">
                        <div class="font-bold">⚠️ 二次安全確認：即將升級至 {{ otaState.candidate.tag }}</div>
                        <div class="text-[11px] opacity-80 mt-0.5">過程中請勿拔除 USB-C / 主機電源；若檢驗異常系統將自動保留原版本。</div>
                      </div>
                      <div class="flex items-center space-x-2 shrink-0">
                        <button @click="cancelOtaConfirm"
                          class="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-gray-200 cursor-pointer">
                          取消
                        </button>
                        <button @click="confirmAndInstallOta"
                          class="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-xs cursor-pointer">
                          ⚡ 確認立即寫入更新
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- ========================================== -->
              <!-- TAB: RF HARDWARE & S3 TEMPERATURE         -->
              <!-- ========================================== -->
              <div v-if="activeTab === 'rf_hardware'" class="space-y-4">
                
                <!-- S3 Core & RF Header -->
                <div class="p-4 bg-gradient-to-r from-blue-950/40 via-cyan-950/20 to-black border border-cyan-500/40 rounded-2xl shadow-[0_0_25px_rgba(0,229,255,0.15)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div class="flex items-center space-x-3.5">
                    <div class="relative w-12 h-12 rounded-2xl bg-cyan-500/20 border border-cyan-500/50 flex items-center justify-center text-cyan-300">
                      <span class="text-2xl">📡</span>
                    </div>
                    <div>
                      <div class="flex items-center space-x-2">
                        <h3 class="text-sm font-bold text-white">ESP32-S3 核心與 nRF24L01+ 射頻診斷中樞</h3>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono border"
                          :class="rfChipStatus.connected ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-red-500/20 text-red-300 border-red-500/40'">
                          {{ rfChipStatus.connected ? '● RF 晶片通訊正常' : '✕ RF 晶片未連線' }}
                        </span>
                      </div>
                      <p class="text-xs text-gray-400 mt-0.5">
                        ESP32-S3-WROOM-1 (N16R8) • FSPI 原生 IOMUX 匯流排 • WS2812B RGB 指示燈 (GPIO 48)
                      </p>
                    </div>
                  </div>
                  <div class="flex items-center space-x-2">
                    <button
                      @click="probeHardware"
                      :disabled="isProbingHw"
                      class="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <span>{{ isProbingHw ? '探測中...' : '🔍 重新探測硬體' }}</span>
                    </button>
                  </div>
                </div>

                <!-- Metrics Grid: S3 Temp & RF Connection -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <!-- S3 Core Temperature Card -->
                  <div class="p-4 bg-black/40 border border-white/10 rounded-2xl relative overflow-hidden">
                    <div class="flex items-center justify-between text-xs text-gray-400">
                      <span class="flex items-center space-x-1.5">
                        <span>🌡️</span>
                        <span class="font-semibold">ESP32-S3 晶片核心溫度</span>
                      </span>
                      <span class="font-mono text-[10px] text-gray-400">temperatureRead()</span>
                    </div>
                    <div class="mt-2 flex items-baseline space-x-2">
                      <span class="text-3xl font-black font-mono"
                        :class="Number(s3ChipTemp) > 75 ? 'text-red-400' : (Number(s3ChipTemp) > 55 ? 'text-amber-300' : 'text-emerald-400')">
                        {{ s3ChipTemp }}
                      </span>
                      <span class="text-sm font-bold text-gray-400">°C</span>
                      <span class="ml-2 px-2 py-0.5 rounded text-[10px] font-mono border"
                        :class="Number(s3ChipTemp) > 75 ? 'bg-red-500/20 text-red-300 border-red-500/40' : (Number(s3ChipTemp) > 55 ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40')">
                        {{ Number(s3ChipTemp) > 75 ? '高溫警戒' : (Number(s3ChipTemp) > 55 ? '正常溫升' : '低溫運作') }}
                      </span>
                    </div>
                    <p class="text-[11px] text-gray-400 mt-2">
                      晶片內建熱敏傳感器即時監控。常態運作溫度約 40°C ~ 58°C，安全閾值上限 85°C。
                    </p>
                  </div>

                  <!-- nRF24L01+ RF Status Card -->
                  <div class="p-4 bg-black/40 border border-white/10 rounded-2xl">
                    <div class="flex items-center justify-between text-xs text-gray-400">
                      <span class="flex items-center space-x-1.5">
                        <span>📻</span>
                        <span class="font-semibold">nRF24L01+ 射頻晶片狀態</span>
                      </span>
                      <span class="font-mono text-[10px] text-cyan-400">{{ rfChipStatus.frequency || '2408 MHz' }}</span>
                    </div>
                    <div class="mt-2 flex items-baseline space-x-2">
                      <span class="text-xl font-black font-mono"
                        :class="rfChipStatus.connected ? 'text-emerald-400' : 'text-red-400'">
                        {{ rfChipStatus.connected ? 'CONNECTED' : 'DISCONNECTED' }}
                      </span>
                      <span v-if="!rfChipStatus.connected" class="text-[10px] text-amber-400/90 font-sans">
                        (暫存器 0xFF - 請檢查接線/供電)
                      </span>
                    </div>
                    <div class="grid grid-cols-3 gap-1.5 mt-2 text-[10px] font-mono">
                      <div class="bg-white/5 p-1.5 rounded border border-white/5">
                        <div class="text-gray-400">STATUS Reg</div>
                        <div :class="rfChipStatus.status_reg === '0xFF' ? 'text-red-400' : 'text-cyan-300'" class="font-bold">{{ rfChipStatus.status_reg }}</div>
                      </div>
                      <div class="bg-white/5 p-1.5 rounded border border-white/5">
                        <div class="text-gray-400">CONFIG Reg</div>
                        <div :class="rfChipStatus.config_reg === '0xFF' ? 'text-red-400' : 'text-cyan-300'" class="font-bold">{{ rfChipStatus.config_reg }}</div>
                      </div>
                      <div class="bg-white/5 p-1.5 rounded border border-white/5">
                        <div class="text-gray-400">FIFO Reg</div>
                        <div :class="rfChipStatus.fifo_reg === '0xFF' ? 'text-red-400' : 'text-cyan-300'" class="font-bold">{{ rfChipStatus.fifo_reg }}</div>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Onboard WS2812B RGB Indicator Lighting Card -->
                <div class="p-4 bg-black/40 border border-white/10 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div class="flex items-center space-x-3">
                    <div class="w-10 h-10 rounded-xl flex items-center justify-center border transition-all"
                      :class="rgbEnabled ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300 shadow-[0_0_12px_rgba(0,229,255,0.3)]' : 'bg-gray-800/40 border-white/10 text-gray-500'">
                      <span class="text-xl">{{ rgbEnabled ? '💡' : '🌑' }}</span>
                    </div>
                    <div>
                      <div class="flex items-center space-x-2">
                        <h4 class="text-xs font-bold text-white uppercase tracking-wider">板載 WS2812B RGB 狀態指示燈 (GPIO 48)</h4>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono border"
                          :class="rgbEnabled ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-gray-500/20 text-gray-400 border-gray-500/40'">
                          {{ rgbEnabled ? '● 顯示已啟用' : '○ 顯示已關閉 (全黑熄滅)' }}
                        </span>
                      </div>
                      <p class="text-[11px] text-gray-400 mt-0.5">
                        控制 ESP32-S3 開發板載彩色狀態指示燈。關閉後狀態燈全時熄滅，夜間或暗處無光害干擾。
                      </p>
                    </div>
                  </div>
                  <div class="flex items-center space-x-2 shrink-0">
                    <button
                      @click="toggleRgb(!rgbEnabled)"
                      class="px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center space-x-1.5 active:scale-95"
                      :class="rgbEnabled ? 'bg-red-500/20 hover:bg-red-500/30 text-red-300 border-red-500/40' : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40'"
                    >
                      <span>{{ rgbEnabled ? '🚫 關閉 RGB 燈光 (全熄滅)' : '💡 開啟 RGB 燈光' }}</span>
                    </button>
                  </div>
                </div>

                <!-- High-temperature Scald Safety Lock Setting Card -->
                <div class="p-4 bg-black/40 border border-white/10 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div class="flex items-center space-x-3">
                    <div class="w-10 h-10 rounded-xl flex items-center justify-center border transition-all"
                      :class="dispenser.scaldLockEnabled?.value ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.3)]' : 'bg-gray-800/40 border-white/10 text-gray-500'">
                      <span class="text-xl">{{ dispenser.scaldLockEnabled?.value ? '🔒' : '🔓' }}</span>
                    </div>
                    <div>
                      <div class="flex items-center space-x-2">
                        <h4 class="text-xs font-bold text-white uppercase tracking-wider">高溫防燙安全鎖 (>45°C)</h4>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono border"
                          :class="dispenser.scaldLockEnabled?.value ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-gray-500/20 text-gray-400 border-gray-500/40'">
                          {{ dispenser.scaldLockEnabled?.value ? '● 防燙保護已啟用' : '○ 保護已關閉 (高溫直接出水)' }}
                        </span>
                      </div>
                      <p class="text-[11px] text-gray-400 mt-0.5">
                        若啟用，水溫 >45°C 需滑動解鎖或長按 1.2 秒；若關閉，選定高溫可直接點擊開始出水。
                      </p>
                    </div>
                  </div>
                  <div class="flex items-center space-x-2 shrink-0">
                    <button
                      @click="toggleScaldLock(!dispenser.scaldLockEnabled?.value)"
                      class="px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center space-x-1.5 active:scale-95"
                      :class="dispenser.scaldLockEnabled?.value ? 'bg-red-500/20 hover:bg-red-500/30 text-red-300 border-red-500/40' : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/40'"
                    >
                      <span>{{ dispenser.scaldLockEnabled?.value ? '🔓 關閉防燙安全鎖' : '🔒 開啟防燙安全鎖' }}</span>
                    </button>
                  </div>
                </div>

                <!-- Hardware Action & Test Command Suite -->
                <div class="p-4 bg-black/40 border border-white/10 rounded-2xl space-y-3">
                  <div class="flex items-center justify-between">
                    <h4 class="text-xs font-bold text-white uppercase tracking-wider flex items-center space-x-1.5">
                      <span>⚡ 硬體動作測試指令 (動作與 LED 反饋驗證)</span>
                    </h4>
                    <span class="text-[10px] font-mono text-cyan-400">WS2812B: GPIO 48 | 急停: GPIO 0</span>
                  </div>
                  <p class="text-xs text-gray-300">
                    點擊下方測試按鈕，韌體將執行實際射頻封包發射，並透過板載 WS2812B RGB 指示燈即時反饋視覺效果：
                  </p>

                  <!-- VOCA Protocol Payload Selector -->
                  <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-cyan-950/20 border border-cyan-500/20 rounded-xl text-xs">
                    <span class="text-cyan-300 font-semibold flex items-center space-x-1.5">
                      <span>🎯</span>
                      <span>測試封包 (2408MHz GFSK)：</span>
                    </span>
                    <select v-model="selectedVocTestType" class="bg-black/80 border border-cyan-500/40 text-cyan-200 rounded-lg px-2.5 py-1 text-xs outline-none font-mono">
                      <option v-for="p in vocTestPayloads" :key="p.type" :value="p.type">
                        {{ p.name }} [{{ p.hex }}]
                      </option>
                    </select>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <!-- Button 1: 10 bursts -->
                    <button
                      @click="testRfBurst(10)"
                      :disabled="isTestingTx"
                      class="p-3 rounded-xl bg-cyan-950/40 hover:bg-cyan-900/50 border border-cyan-500/40 text-left transition-all active:scale-98 cursor-pointer disabled:opacity-50"
                    >
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-bold text-cyan-300">📡 單次測試發射</span>
                        <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300">10 次</span>
                      </div>
                      <p class="text-[10px] text-gray-400 mt-1">發送 10 次 2408MHz 探測封包，RGB 燈亮青藍光。</p>
                    </button>

                    <!-- Button 2: 30 bursts -->
                    <button
                      @click="testRfBurst(30)"
                      :disabled="isTestingTx"
                      class="p-3 rounded-xl bg-blue-950/40 hover:bg-blue-900/50 border border-blue-500/40 text-left transition-all active:scale-98 cursor-pointer disabled:opacity-50"
                    >
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-bold text-blue-300">⚡ 高頻連續突發</span>
                        <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300">30 次</span>
                      </div>
                      <p class="text-[10px] text-gray-400 mt-1">模擬密集控制發射，驗證 SPI 傳輸與天線負載。</p>
                    </button>

                    <!-- Button 3: 5 STOP bursts -->
                    <button
                      @click="testEmergencyStopBurst"
                      class="p-3 rounded-xl bg-red-950/40 hover:bg-red-900/50 border border-red-500/40 text-left transition-all active:scale-98 cursor-pointer"
                    >
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-bold text-red-300">🛑 急停指令驗證</span>
                        <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">5 次 STOP</span>
                      </div>
                      <p class="text-[10px] text-gray-400 mt-1">發送 5 次 STOP 封包，RGB 燈爆閃紅光反饋。</p>
                    </button>
                  </div>
                </div>

                <!-- Hardware Live Diagnostic Log Terminal -->
                <div class="p-3 bg-black/60 border border-white/10 rounded-2xl space-y-2">
                  <div class="flex items-center justify-between text-xs text-gray-400 font-mono">
                    <span class="flex items-center space-x-1">
                      <span class="w-2 h-2 rounded-full bg-cyan-400 animate-pulse"></span>
                      <span>即時測試日誌與反饋</span>
                    </span>
                    <button @click="hwLogList = []" class="text-[10px] text-gray-400 hover:text-white cursor-pointer underline">清除日誌</button>
                  </div>
                  <div class="h-28 overflow-y-auto space-y-1 font-mono text-[11px] p-2 bg-black/80 rounded-xl border border-white/5">
                    <div v-for="(log, idx) in hwLogList" :key="idx" class="flex items-start space-x-2">
                      <span class="text-gray-400 select-none">[{{ log.time }}]</span>
                      <span :class="log.type === 'success' ? 'text-emerald-300' : (log.type === 'warn' ? 'text-amber-300' : (log.type === 'error' ? 'text-red-400' : 'text-cyan-300'))">
                        {{ log.text }}
                      </span>
                    </div>
                  </div>
                </div>

                <!-- Dual Module Wiring Guide & Switcher -->
                <div class="p-4 bg-black/40 border border-white/10 rounded-2xl space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h4 class="text-xs font-bold text-white uppercase tracking-wider flex items-center space-x-1.5">
                      <span>🔌 實體接線對照指南 (ESP32-S3 原生 FSPI IOMUX)</span>
                    </h4>
                    <!-- Module Selector Toggle -->
                    <div class="flex items-center space-x-1 bg-black/40 p-1 rounded-xl border border-white/10 text-xs">
                      <button
                        @click="activeModuleView = 'standard'"
                        class="px-2.5 py-1 rounded-lg transition-all cursor-pointer text-[11px]"
                        :class="activeModuleView === 'standard' ? 'bg-cyan-500/20 text-cyan-300 font-bold border border-cyan-500/40' : 'text-gray-400 hover:text-white'"
                      >
                        標準 2×4 模組
                      </button>
                      <button
                        @click="activeModuleView = 'mini'"
                        class="px-2.5 py-1 rounded-lg transition-all cursor-pointer text-[11px]"
                        :class="activeModuleView === 'mini' ? 'bg-cyan-500/20 text-cyan-300 font-bold border border-cyan-500/40' : 'text-gray-400 hover:text-white'"
                      >
                        A1-1-2M 迷你 1×8 (12x18mm)
                      </button>
                    </div>
                  </div>

                  <!-- Critical Anti-Burn Warning -->
                  <div class="p-3 bg-red-950/30 border border-red-500/40 rounded-xl text-xs text-red-200 flex items-start space-x-2">
                    <span class="text-red-400 text-base">⚠️</span>
                    <div class="leading-relaxed">
                      <strong>【反序致命防燒警示】</strong>：A1-1-2M 迷你模組第 1 腳為 VCC、第 2 腳為 GND（與標準 2×4 模組 Pin 1 GND、Pin 2 VCC 完全相反）！接線前請務必核對絲印，<strong>嚴禁將 5V 接至射頻模組 VCC</strong>（僅限 3.3V）。
                    </div>
                  </div>

                  <!-- Wiring Table -->
                  <div class="overflow-x-auto">
                    <table class="w-full text-left font-mono text-[11px] border-collapse">
                      <thead>
                        <tr class="border-b border-white/10 text-gray-400 bg-white/[0.02]">
                          <th class="py-1.5 px-2">信號名稱</th>
                          <th class="py-1.5 px-2">信號方向</th>
                          <th class="py-1.5 px-2 text-cyan-300">{{ activeModuleView === 'standard' ? '標準 2×4 腳位' : 'A1-1-2M 1×8 腳位' }}</th>
                          <th class="py-1.5 px-2">ESP32-S3 J1 排針</th>
                          <th class="py-1.5 px-2 text-emerald-400">ESP32-S3 原生 GPIO</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-white/5 text-gray-300">
                        <tr :class="activeModuleView === 'mini' ? 'bg-amber-950/20' : ''">
                          <td class="py-1.5 px-2 font-bold text-amber-400">VCC</td>
                          <td class="py-1.5 px-2 text-gray-400">3.3V 電源輸入</td>
                          <td class="py-1.5 px-2 font-bold">{{ activeModuleView === 'standard' ? 'Pin 2' : 'Pin 1 (⚠️ 注意反序)' }}</td>
                          <td class="py-1.5 px-2">J1-1 (3V3)</td>
                          <td class="py-1.5 px-2 text-amber-300 font-bold">3.3V 穩壓輸出 (嚴禁接 5V)</td>
                        </tr>
                        <tr :class="activeModuleView === 'mini' ? 'bg-amber-950/20' : ''">
                          <td class="py-1.5 px-2 font-bold text-gray-400">GND</td>
                          <td class="py-1.5 px-2 text-gray-400">數位接地</td>
                          <td class="py-1.5 px-2 font-bold">{{ activeModuleView === 'standard' ? 'Pin 1' : 'Pin 2 (⚠️ 注意反序)' }}</td>
                          <td class="py-1.5 px-2">J1-22 (GND)</td>
                          <td class="py-1.5 px-2 text-gray-400">系統數位地</td>
                        </tr>
                        <tr>
                          <td class="py-1.5 px-2 font-bold text-cyan-300">CE</td>
                          <td class="py-1.5 px-2 text-gray-400">晶片致能 (High Active)</td>
                          <td class="py-1.5 px-2 font-bold">Pin 3 (同序)</td>
                          <td class="py-1.5 px-2">J1-14</td>
                          <td class="py-1.5 px-2 text-emerald-400 font-bold">GPIO 9</td>
                        </tr>
                        <tr>
                          <td class="py-1.5 px-2 font-bold text-cyan-300">CSN</td>
                          <td class="py-1.5 px-2 text-gray-400">SPI 片選 (Low Active)</td>
                          <td class="py-1.5 px-2 font-bold">Pin 4 (同序)</td>
                          <td class="py-1.5 px-2">J1-15</td>
                          <td class="py-1.5 px-2 text-emerald-400 font-bold">GPIO 10 (FSPI CS0)</td>
                        </tr>
                        <tr>
                          <td class="py-1.5 px-2 font-bold text-cyan-300">SCK</td>
                          <td class="py-1.5 px-2 text-gray-400">SPI 串列時脈</td>
                          <td class="py-1.5 px-2 font-bold">Pin 5 (同序)</td>
                          <td class="py-1.5 px-2">J1-17</td>
                          <td class="py-1.5 px-2 text-emerald-400 font-bold">GPIO 12 (FSPI CLK)</td>
                        </tr>
                        <tr>
                          <td class="py-1.5 px-2 font-bold text-cyan-300">MOSI</td>
                          <td class="py-1.5 px-2 text-gray-400">SPI 數據輸入</td>
                          <td class="py-1.5 px-2 font-bold">Pin 6 (同序)</td>
                          <td class="py-1.5 px-2">J1-16</td>
                          <td class="py-1.5 px-2 text-emerald-400 font-bold">GPIO 11 (FSPI D)</td>
                        </tr>
                        <tr>
                          <td class="py-1.5 px-2 font-bold text-cyan-300">MISO</td>
                          <td class="py-1.5 px-2 text-gray-400">SPI 數據輸出</td>
                          <td class="py-1.5 px-2 font-bold">Pin 7 (同序)</td>
                          <td class="py-1.5 px-2">J1-18</td>
                          <td class="py-1.5 px-2 text-emerald-400 font-bold">GPIO 13 (FSPI Q)</td>
                        </tr>
                        <tr>
                          <td class="py-1.5 px-2 font-bold text-cyan-300">IRQ</td>
                          <td class="py-1.5 px-2 text-gray-400">中斷輸出 (Low Active)</td>
                          <td class="py-1.5 px-2 font-bold">Pin 8 (同序)</td>
                          <td class="py-1.5 px-2">J1-19</td>
                          <td class="py-1.5 px-2 text-emerald-400 font-bold">GPIO 14</td>
                        </tr>
                        <tr class="bg-cyan-950/20">
                          <td class="py-1.5 px-2 font-bold text-purple-300">WS2812B</td>
                          <td class="py-1.5 px-2 text-gray-400">板載全彩 RGB 狀態指示燈</td>
                          <td class="py-1.5 px-2 text-gray-400">板載內建</td>
                          <td class="py-1.5 px-2">板載內建</td>
                          <td class="py-1.5 px-2 text-purple-300 font-bold">GPIO 48</td>
                        </tr>
                        <tr class="bg-red-950/20">
                          <td class="py-1.5 px-2 font-bold text-red-300">BOOT KEY</td>
                          <td class="py-1.5 px-2 text-gray-400">實體物理急停中斷按鍵</td>
                          <td class="py-1.5 px-2 text-gray-400">板載按鍵</td>
                          <td class="py-1.5 px-2">板載按鍵</td>
                          <td class="py-1.5 px-2 text-red-300 font-bold">GPIO 0 (硬體中斷停水)</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

              </div>

              <!-- ========================================== -->
              <!-- TAB 1: WIRELESS RE-PAIRING (4-Step Wizard) -->
              <!-- ========================================== -->
              <div v-if="activeTab === 'pairing'" class="space-y-4">
                <div class="p-4 bg-cyan-950/20 border border-cyan-500/30 rounded-2xl">
                  <div class="flex items-center justify-between">
                    <h3 class="text-sm font-bold text-cyan-300 flex items-center space-x-1.5">
                      <span>📡 原廠無線面板重新配對向導 (手動聽音確認)</span>
                    </h3>
                    <button 
                      @click="resetPairingWizard"
                      class="text-[11px] text-cyan-400/80 hover:text-cyan-200 underline cursor-pointer"
                    >
                      重新開始向導
                    </button>
                  </div>
                  <p class="text-xs text-gray-300 mt-1 leading-relaxed">
                    遵循原廠標準手冊，手動確認主機聲響後方可推進下一步，絕不盲目猜測自動完成。
                  </p>

                  <!-- 4-Step Stepper -->
                  <div class="grid grid-cols-4 gap-1.5 pt-3">
                    <div 
                      v-for="s in [
                        { step: 1, title: '拔電10秒' },
                        { step: 2, title: '插電逼聲' },
                        { step: 3, title: '發送序列' },
                        { step: 4, title: '聽音確認' }
                      ]"
                      :key="s.step"
                      @click="pairingStep = s.step"
                      class="flex flex-col items-center p-1.5 rounded-lg border text-center transition-all cursor-pointer"
                      :class="pairingStep === s.step 
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300 font-bold shadow-[0_0_10px_rgba(0,229,255,0.3)]' 
                        : (pairingStep > s.step || isPairingSuccess ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300' : 'bg-black/30 border-white/5 text-gray-500')"
                    >
                      <div class="font-mono text-[10px]">{{ pairingStep > s.step || isPairingSuccess ? '✓' : s.step }}</div>
                      <div class="text-[9px] truncate w-full">{{ s.title }}</div>
                    </div>
                  </div>
                </div>

                <!-- Step 1: 斷電10秒 -->
                <div v-if="pairingStep === 1" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 font-bold font-mono">1</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 1 / 4：拔掉主機電源，等待 10 秒以上</h4>
                      <p class="text-xs text-gray-400 mt-0.5">重置主機射頻接收模組與暫存快取</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <p>請將 VOCA 水槽下主機之 110V 電源插頭完全拔除。可點擊下方按鈕啟動 10 秒計時輔助。</p>
                    <div class="flex items-center space-x-3 pt-1">
                      <span class="font-mono text-lg font-black text-cyan-400">{{ isPairingCounting ? pairingCountdown + 's 倒數中' : '10 秒計時' }}</span>
                      <button
                        @click="startPairingWait"
                        :disabled="isPairingCounting"
                        class="px-3 py-1 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 rounded-lg text-xs font-bold text-cyan-300 transition cursor-pointer disabled:opacity-40"
                      >
                        {{ isPairingCounting ? '計時中...' : '開始 10 秒計時' }}
                      </button>
                    </div>
                  </div>

                  <button
                    @click="pairingStep = 2"
                    class="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                  >
                    確認已斷電等待 10 秒以上，前往步驟 2 ➔
                  </button>
                </div>

                <!-- Step 2: 插電開機逼聲 -->
                <div v-if="pairingStep === 2" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 font-bold font-mono">2</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 2 / 4：重新插上主機電源，確認開機逼聲</h4>
                      <p class="text-xs text-cyan-300/80 mt-0.5">主機通電後將進入 10 秒配對廣播窗口</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <p>請重新插上主機電源，此時主機會發出一聲清脆開機短嗶聲。<strong>聽到逼聲後的 10 秒內必須進行序列發送！</strong></p>
                  </div>

                  <div class="flex items-center space-x-2">
                    <button
                      @click="pairingStep = 1"
                      class="px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                    >
                      上一步
                    </button>
                    <button
                      @click="pairingStep = 3"
                      class="flex-1 py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                    >
                      已聽到插電逼聲，立即進入發送 ➔
                    </button>
                  </div>
                </div>

                <!-- Step 3: 發送頻率序列 -->
                <div v-if="pairingStep === 3" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 font-bold font-mono">3</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 3 / 4：選擇並發送配對頻率序列</h4>
                      <p class="text-xs text-gray-400 mt-0.5">依主機批次選擇 67676767 或 44444444</p>
                    </div>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div class="p-3.5 bg-white/[0.02] border border-white/10 rounded-xl space-y-2">
                      <div class="font-bold text-xs text-white">頻率碼 A (67676767)</div>
                      <div class="text-[11px] text-gray-400">發送後預期主機會發出<strong>逼聲 07</strong>。</div>
                      <button
                        @click="triggerPairingCode('67')"
                        class="w-full py-2.5 bg-cyan-600 hover:bg-cyan-500 text-black font-extrabold rounded-lg text-xs transition cursor-pointer"
                      >
                        發送 67676767 (逼聲 07)
                      </button>
                    </div>

                    <div class="p-3.5 bg-white/[0.02] border border-white/10 rounded-xl space-y-2">
                      <div class="font-bold text-xs text-white">頻率碼 B (44444444)</div>
                      <div class="text-[11px] text-gray-400">發送後預期主機會發出<strong>逼聲 02</strong>。</div>
                      <button
                        @click="triggerPairingCode('44')"
                        class="w-full py-2.5 bg-amber-600 hover:bg-amber-500 text-black font-extrabold rounded-lg text-xs transition cursor-pointer"
                      >
                        發送 44444444 (逼聲 02)
                      </button>
                    </div>
                  </div>

                  <div class="text-[11px] text-gray-500">
                    * 點擊任一發送按鈕後，射頻將連發 5 次突發封包並切換至手動聽音確認步驟。
                  </div>
                </div>

                <!-- Step 4: 手動聽音確認 (Sound Verification Gate) -->
                <div v-if="pairingStep === 4" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold font-mono">4</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 4 / 4：手動聽音確認主機反饋</h4>
                      <p class="text-xs text-emerald-300/80 mt-0.5">人工聽覺檢驗，嚴格杜絕盲目自動跳轉</p>
                    </div>
                  </div>

                  <div class="p-4 bg-white/[0.02] border border-white/5 rounded-xl space-y-3">
                    <div class="text-xs text-gray-300 leading-relaxed">
                      已發送 <strong>{{ pairingSelectedCode === '67' ? '67676767' : '44444444' }}</strong> 序列。<br>
                      請聆聽廚下主機蜂鳴器：是否有明確發出 <strong>{{ pairingSelectedCode === '67' ? '逼聲 07' : '逼聲 02' }}</strong>？
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <button
                        @click="confirmPairingSuccess"
                        class="py-3 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold rounded-xl text-xs shadow-md transition active:scale-95 cursor-pointer"
                      >
                        🟢 我已聽到逼聲 {{ pairingSelectedCode === '67' ? '07' : '02' }} (確認配對成功)
                      </button>
                      <button
                        @click="resetPairingWizard"
                        class="py-3 bg-white/10 hover:bg-white/15 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                      >
                        ❌ 未聽到逼聲 (重試配對)
                      </button>
                    </div>
                  </div>

                  <div v-if="isPairingSuccess" class="p-4 bg-emerald-950/40 border border-emerald-500 rounded-2xl text-xs text-emerald-300 space-y-2 animate-fade-in">
                    <div class="font-black text-sm flex items-center space-x-1.5">
                      <span>🎉</span>
                      <span>主機配對成功確認！</span>
                    </div>
                    <p class="text-gray-300">
                      控制面板與 ESP32 閘道器已和主機完成握手綁定。您可以關閉工程視窗開始正常控溫出水。
                    </p>
                    <button
                      @click="$emit('close')"
                      class="w-full py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-xl text-xs cursor-pointer mt-1"
                    >
                      完成並關閉工程視窗
                    </button>
                  </div>
                </div>
              </div>

              <!-- ========================================== -->
              <!-- TAB 2: FILTER REPLACEMENT (3-Step Wizard) -->
              <!-- ========================================== -->
              <div v-if="activeTab === 'filter'" class="space-y-4">
                <div class="p-4 bg-emerald-950/20 border border-emerald-500/30 rounded-2xl">
                  <div class="flex items-center justify-between">
                    <h3 class="text-sm font-bold text-emerald-300 flex items-center space-x-1.5">
                      <span>💧 更換濾芯與 800 加侖容量設定向導</span>
                    </h3>
                    <button 
                      @click="resetFilterWizard"
                      class="text-[11px] text-emerald-400/80 hover:text-emerald-200 underline cursor-pointer"
                    >
                      重新開始向導
                    </button>
                  </div>
                  <p class="text-xs text-gray-300 mt-1 leading-relaxed">
                    原廠標準規格：更換新濾芯後需按 8 次數字 2（<strong>22222222</strong>），設定額定使用量為 <strong>800 加侖</strong>（約 3,028 公升）並手動聽音確認歸零。
                  </p>

                  <!-- 3-Step Stepper -->
                  <div class="grid grid-cols-3 gap-1.5 pt-3">
                    <div 
                      v-for="s in [
                        { step: 1, title: '更換新濾芯' },
                        { step: 2, title: '發送 8 次 2' },
                        { step: 3, title: '聽音確認' }
                      ]"
                      :key="s.step"
                      @click="filterStep = s.step"
                      class="flex flex-col items-center p-1.5 rounded-lg border text-center transition-all cursor-pointer"
                      :class="filterStep === s.step 
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 font-bold shadow-[0_0_10px_rgba(52,211,153,0.3)]' 
                        : (filterStep > s.step || isFilterResetDone ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300' : 'bg-black/30 border-white/5 text-gray-500')"
                    >
                      <div class="font-mono text-[10px]">{{ filterStep > s.step || isFilterResetDone ? '✓' : s.step }}</div>
                      <div class="text-[9px] truncate w-full">{{ s.title }}</div>
                    </div>
                  </div>
                </div>

                <!-- Step 1: 實體濾芯更換 -->
                <div v-if="filterStep === 1" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold font-mono">1</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 1 / 3：更換實體淨水主濾芯</h4>
                      <p class="text-xs text-gray-400 mt-0.5">旋下舊濾芯並裝上原廠全新濾芯</p>
                    </div>
                  </div>

                  <!-- Filter Expired Alert Card -->
                  <div v-if="dispenser.isFilterExpired && dispenser.isFilterExpired.value" class="p-3 bg-red-950/50 border border-red-500/70 rounded-xl flex items-center space-x-2.5 text-xs text-red-200 shadow-[0_0_15px_rgba(239,68,68,0.3)] animate-pulse">
                    <span class="text-base">⚠️</span>
                    <div>
                      <div class="font-bold text-white">主機更換濾芯指示燈已亮起 (狀態碼 0x{{ (dispenser.telemetry.filter_status !== undefined ? dispenser.telemetry.filter_status : 0x00).toString(16).toUpperCase() }})</div>
                      <div class="text-[11px] text-gray-300 mt-0.5">主機判定濾芯壽命耗盡。更換全新實體濾芯後，請前往步驟 2 發送 22222222 重設協議。</div>
                    </div>
                  </div>

                  <!-- Current Health Card -->
                  <div class="p-3.5 bg-black/40 border border-white/5 rounded-xl space-y-2.5">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-gray-400">原廠主機回傳狀態 (0x95)</span>
                      <span class="font-mono text-emerald-400 font-bold">
                        {{ dispenser.filterBars.value }} 格 (狀態碼 0x{{ (dispenser.telemetry.filter_status !== undefined ? dispenser.telemetry.filter_status : 0x14).toString(16).toUpperCase() }})
                      </span>
                    </div>
                    <div class="flex items-center justify-between text-xs pt-1.5 border-t border-white/5">
                      <span class="text-gray-400">控制器累計出水計算</span>
                      <span class="font-mono text-cyan-300 font-bold">
                        {{ dispenser.totalDispensedLText.value }} ({{ dispenser.telemetry.total_dispensed_ml || 0 }} ml)
                      </span>
                    </div>
                    <div class="w-full flex items-center space-x-1.5 pt-1">
                      <div v-for="bar in 4" :key="bar" class="h-2 flex-1 rounded-sm transition-all"
                        :class="bar <= dispenser.filterBars.value ? (dispenser.filterBars.value === 1 ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]' : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]') : 'bg-gray-800 border border-gray-700'"></div>
                    </div>
                  </div>

                  <button
                    @click="filterStep = 2"
                    class="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                  >
                    實體新濾芯已更換旋緊，前往步驟 2 ➔
                  </button>
                </div>

                <!-- Step 2: 輸入原廠工程授權密碼 (8 個 2: 22222222) -->
                <div v-if="filterStep === 2" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold font-mono">2</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 2 / 4：輸入原廠工程授權密碼</h4>
                      <p class="text-xs text-gray-400 mt-0.5">依 VOCA 原廠工程標準程序，需輸入 8 個 2（22222222）以解鎖濾芯設定</p>
                    </div>
                  </div>

                  <div class="p-4 bg-emerald-950/20 border border-emerald-500/30 rounded-2xl space-y-3">
                    <div class="flex items-center justify-between">
                      <span class="text-xs font-bold text-emerald-300 uppercase tracking-wider">原廠授權密碼 (8 位數字)</span>
                      <span class="text-xs font-mono text-gray-400">{{ filterPinInput.length }} / 8 位</span>
                    </div>

                    <div class="flex items-center justify-center space-x-2 py-2">
                      <input
                        type="text"
                        readonly
                        :value="filterPinInput || '--------'"
                        class="w-64 py-2.5 text-center text-2xl font-black font-mono tracking-widest bg-black/70 border rounded-xl"
                        :class="isFilterPinValid ? 'border-emerald-400 text-emerald-300 shadow-[0_0_15px_rgba(52,211,153,0.4)]' : 'border-white/20 text-gray-400'"
                      />
                    </div>

                    <!-- 密碼輸入輔助按鍵 -->
                    <div class="flex items-center justify-center space-x-2 pt-1">
                      <button
                        @click="appendFilterPin(2)"
                        :disabled="filterPinInput.length >= 8"
                        class="px-5 py-2.5 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-300 font-bold font-mono rounded-xl text-sm transition active:scale-95 cursor-pointer disabled:opacity-40"
                      >
                        + 按鍵 [ 2 ]
                      </button>
                      <button
                        @click="fillFilterPin"
                        class="px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white font-bold rounded-xl text-xs transition active:scale-95 cursor-pointer"
                      >
                        一鍵填入 22222222
                      </button>
                      <button
                        @click="clearFilterPin"
                        class="px-3 py-2.5 bg-red-950/40 hover:bg-red-900/50 border border-red-500/30 text-red-300 font-bold rounded-xl text-xs transition active:scale-95 cursor-pointer"
                      >
                        清除
                      </button>
                    </div>
                  </div>

                  <div class="flex items-center space-x-2 pt-1">
                    <button
                      @click="filterStep = 1"
                      class="px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                    >
                      上一步
                    </button>
                    <button
                      @click="unlockFilterPin"
                      :disabled="!isFilterPinValid"
                      class="flex-1 py-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center space-x-1.5"
                    >
                      <span>驗證授權碼並進入容量設定 ➔</span>
                    </button>
                  </div>
                </div>

                <!-- Step 3: 設定濾芯額定容量加侖數 -->
                <div v-if="filterStep === 3" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold font-mono">3</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 3 / 4：設定濾芯額定容量 (加侖 / GAL)</h4>
                      <p class="text-xs text-gray-400 mt-0.5">預設 800 加侖，支援自訂任意容量（如 10, 11, 123 等）</p>
                    </div>
                  </div>

                  <!-- 容量調整區塊 -->
                  <div class="p-4 bg-emerald-950/20 border border-emerald-500/30 rounded-2xl space-y-3">
                    <div class="flex items-center justify-between">
                      <span class="text-xs font-bold text-emerald-300 uppercase tracking-wider">額定濾淨容量 (加侖 / GAL)</span>
                      <span class="text-xs font-mono text-gray-400">約 {{ Math.round(filterCapacityGal * 3.78541).toLocaleString() }} 公升</span>
                    </div>

                    <!-- 數字微調器 -->
                    <div class="flex items-center justify-center space-x-3 py-1">
                      <button
                        @click="setCapacity(Math.max(10, filterCapacityGal - 50))"
                        class="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-lg flex items-center justify-center transition active:scale-95 cursor-pointer"
                      >
                        -
                      </button>
                      <div class="relative">
                        <input
                          type="number"
                          v-model.number="filterCapacityGal"
                          min="1"
                          max="9999"
                          class="w-32 py-2 text-center text-2xl font-black font-mono bg-black/60 border border-emerald-500/50 rounded-xl text-emerald-300 focus:outline-none focus:border-emerald-400"
                        />
                        <span class="absolute right-2.5 top-3 text-[10px] font-bold text-emerald-400 font-mono">GAL</span>
                      </div>
                      <button
                        @click="setCapacity(Math.min(9999, filterCapacityGal + 50))"
                        class="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-lg flex items-center justify-center transition active:scale-95 cursor-pointer"
                      >
                        +
                      </button>
                    </div>

                    <!-- 常用預設標籤 -->
                    <div class="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                      <button
                        v-for="preset in [800, 500, 300, 123, 50, 10]"
                        :key="preset"
                        @click="setCapacity(preset)"
                        class="px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition cursor-pointer"
                        :class="filterCapacityGal === preset ? 'bg-emerald-500 text-black shadow-md' : 'bg-white/5 hover:bg-white/10 text-gray-300 border border-white/5'"
                      >
                        {{ preset }} Gal {{ preset === 800 ? '★' : '' }}
                      </button>
                    </div>
                  </div>

                  <div class="flex items-center space-x-2 pt-1">
                    <button
                      @click="filterStep = 2"
                      class="px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                    >
                      上一步
                    </button>
                    <button
                      @click="filterStep = 4"
                      class="flex-1 py-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer flex items-center justify-center space-x-1.5"
                    >
                      <span>前往步驟 4：發送協議與確認 ➔</span>
                    </button>
                  </div>
                </div>

                <!-- Step 4: 遙控器發送協議與聲響確認 (Sound Verification Gate) -->
                <div v-if="filterStep === 4" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold font-mono">4</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 4 / 4：發送協議與遙控器嗶聲確認</h4>
                      <p class="text-xs text-emerald-300/80 mt-0.5">點擊發送，遙控面板將發出清脆確認嗶聲，主機 EEPROM 寫入完成</p>
                    </div>
                  </div>

                  <div class="p-4 bg-white/[0.02] border border-white/5 rounded-xl space-y-3">
                    <div class="text-xs text-gray-300 leading-relaxed">
                      📢 <strong>操作聲響機制提示</strong>：<br>
                      依據原廠官方操作影片（YouTube: GeL91jT-CTA），重設完成之確認短嗶聲**由遙控面板自身發出**（非廚下主機）。點擊下方發送後，ESP32 閘道將執行濾芯重置指令寫入主機（約需 1.5 秒），本控制面板將自動響起清脆短嗶聲！
                    </div>

                    <div class="pt-1">
                      <button
                        @click="triggerFilterProtocol"
                        :disabled="isFilterSending"
                        class="w-full py-3.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2"
                      >
                        <span v-if="isFilterSending" class="animate-spin">⏳</span>
                        <span>{{ isFilterSending ? '正在寫入主機 EEPROM (約 1.5s)...' : '發送 ' + filterCapacityGal + ' Gal 重置指令 ➔' }}</span>
                      </button>
                    </div>
                  </div>

                  <div v-if="isFilterResetDone" class="p-4 bg-emerald-950/40 border border-emerald-500 rounded-2xl text-xs text-emerald-300 space-y-2 animate-fade-in">
                    <div class="font-black text-sm flex items-center space-x-1.5">
                      <span>🎉</span>
                      <span>遙控器已確認嗶聲！濾芯容量 {{ filterCapacityGal }} 加侖重置成功！</span>
                    </div>
                    <p class="text-gray-300">
                      累計計量已歸零，壽命已恢復滿格，主機已解除更換濾芯警示。
                    </p>
                    <button
                      @click="$emit('close')"
                      class="w-full py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-xl text-xs cursor-pointer mt-1"
                    >
                      完成並關閉工程模式
                    </button>
                  </div>
                </div>
              </div>

              <!-- ============================================== -->
              <!-- TAB 3: HOST SELF-CALIBRATION (3-Step Wizard)  -->
              <!-- ============================================== -->
              <div v-if="activeTab === 'calibration'" class="space-y-4">
                <div class="p-4 bg-indigo-950/20 border border-indigo-500/30 rounded-2xl">
                  <div class="flex items-center justify-between">
                    <h3 class="text-sm font-bold text-indigo-300 flex items-center space-x-1.5">
                      <span>⚙️ 主機自我校正向導 (手動聽音判定 PASS / FAIL)</span>
                    </h3>
                    <button 
                      @click="resetCalibWizard"
                      class="text-[11px] text-indigo-400/80 hover:text-indigo-200 underline cursor-pointer"
                    >
                      重新開始向導
                    </button>
                  </div>
                  <p class="text-xs text-gray-300 mt-1 leading-relaxed">
                    原廠標準規格：發送 8 次數字 8（<strong>88888888</strong>），主機自我校核結束後，由工程師手動聽音判定長嗶 (PASS) 或三短嗶 (FAIL)。
                  </p>

                  <!-- 3-Step Stepper -->
                  <div class="grid grid-cols-3 gap-1.5 pt-3">
                    <div 
                      v-for="s in [
                        { step: 1, title: '環境檢查' },
                        { step: 2, title: '執行 8 次 8' },
                        { step: 3, title: '聲響判定' }
                      ]"
                      :key="s.step"
                      @click="calibStep = s.step"
                      class="flex flex-col items-center p-1.5 rounded-lg border text-center transition-all cursor-pointer"
                      :class="calibStep === s.step 
                        ? 'bg-indigo-500/20 border-indigo-400 text-indigo-300 font-bold shadow-[0_0_10px_rgba(99,102,241,0.3)]' 
                        : (calibStep > s.step || calibResult ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300' : 'bg-black/30 border-white/5 text-gray-500')"
                    >
                      <div class="font-mono text-[10px]">{{ calibStep > s.step || calibResult ? '✓' : s.step }}</div>
                      <div class="text-[9px] truncate w-full">{{ s.title }}</div>
                    </div>
                  </div>
                </div>

                <!-- Step 1: 環境檢查 -->
                <div v-if="calibStep === 1" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold font-mono">1</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 1 / 3：校正前水電環境檢查</h4>
                      <p class="text-xs text-gray-400 mt-0.5">確保進水暢通與供電無異常波動</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <p>請確認自來水供水閥門已完全開啟、前置淨水水壓維持在 1.5 ~ 3.5 Bar 正常範圍，且電源插座接觸良好。</p>
                  </div>

                  <button
                    @click="calibStep = 2"
                    class="w-full py-3 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 text-white font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                  >
                    水電環境已確認正常，前往步驟 2 ➔
                  </button>
                </div>

                <!-- Step 2: 發送 88888888 執行自我校核 -->
                <div v-if="calibStep === 2" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold font-mono">2</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 2 / 3：發送 88888888 啟動主機檢驗</h4>
                      <p class="text-xs text-gray-400 mt-0.5">校驗溫度探針阻抗、流速霍爾感測器與電熱管零點</p>
                    </div>
                  </div>

                  <div class="p-4 bg-black/40 border border-white/5 rounded-xl space-y-3">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-gray-400">主機自我校核進度 (預計 56 秒)</span>
                      <span class="font-mono text-indigo-300 font-bold">{{ isCalibRunning ? calibProgress + '% (剩餘 ' + calibCountdown + ' 秒)' : '待啟動' }}</span>
                    </div>

                    <div class="w-full h-2.5 bg-gray-800 rounded-full overflow-hidden">
                      <div class="h-full bg-indigo-500 transition-all duration-300" :style="{ width: calibProgress + '%' }"></div>
                    </div>

                    <button
                      v-if="!isCalibRunning"
                      @click="triggerCalibrationRun"
                      class="w-full py-3 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 text-white font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                    >
                      發送 88888888 啟動主機檢測 (56秒檢驗) ➔
                    </button>
                    <div v-else class="text-center text-xs text-indigo-300 animate-pulse font-mono py-1 space-y-1">
                      <div>主機自我校正執行中，將自動執行出水檢測 2 次...</div>
                      <div class="text-xs text-gray-400">請專注聆聽校正結束時廚下主機之蜂鳴器聲響</div>
                      <button
                        @click="calibStep = 3; isCalibRunning = false;"
                        class="text-[11px] text-indigo-400 hover:text-white underline mt-2 block mx-auto cursor-pointer"
                      >
                        已聽到主機聲響，前往判定 ➔
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Step 3: 手動判定聲響 (Sound Verification Gate) -->
                <div v-if="calibStep === 3" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold font-mono">3</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 3 / 3：手動聽音判定校正結果</h4>
                      <p class="text-xs text-indigo-300/80 mt-0.5">原廠規範：一長嗶為成功 PASS，三短嗶為異常 FAIL</p>
                    </div>
                  </div>

                  <div class="p-4 bg-white/[0.02] border border-white/5 rounded-xl space-y-3">
                    <div class="text-xs text-gray-300 leading-relaxed">
                      主機自我檢測已執行完畢。<br>
                      請根據您剛才聽到的主機蜂鳴器聲響，手動選擇判定結果：
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <button
                        @click="confirmCalibResult('PASS')"
                        class="p-3 bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-500/70 text-emerald-300 font-extrabold rounded-xl text-xs text-left transition active:scale-95 cursor-pointer"
                      >
                        <div class="text-sm">🟢 一聲長嗶聲 (ONE LONG BEEP)</div>
                        <div class="text-[10px] text-gray-400 mt-1 font-normal">判定：主機自我校正成功 PASS (恢復待命 E00)</div>
                      </button>

                      <button
                        @click="confirmCalibResult('FAIL')"
                        class="p-3 bg-red-950/40 hover:bg-red-900/50 border border-red-500/70 text-red-300 font-extrabold rounded-xl text-xs text-left transition active:scale-95 cursor-pointer"
                      >
                        <div class="text-sm">🔴 三聲短嗶聲 (THREE SHORT BEEPS)</div>
                        <div class="text-[10px] text-gray-400 mt-1 font-normal">判定：校正異常 FAIL (標記代碼 E07 需排查)</div>
                      </button>
                    </div>
                  </div>

                  <div v-if="calibResult" class="p-4 rounded-2xl text-xs space-y-2 animate-fade-in"
                    :class="calibResult === 'PASS' ? 'bg-emerald-950/40 border border-emerald-500 text-emerald-300' : 'bg-red-950/40 border border-red-500 text-red-300'">
                    <div class="font-black text-sm flex items-center space-x-1.5">
                      <span>{{ calibResult === 'PASS' ? '🎉' : '⚠️' }}</span>
                      <span>{{ calibResult === 'PASS' ? '校正通過確認 (PASS)' : '校正異常記錄 (FAIL - E07)' }}</span>
                    </div>
                    <p class="text-gray-300">
                      {{ calibResult === 'PASS' ? '溫度傳感器、流速計與發熱體均符合原廠公差基準。系統已恢復最佳待命狀態！' : '感測器讀值超出容許公差。建議檢查進水過濾網、排查內部步進閥或再次執行校正。' }}
                    </p>
                    <button
                      @click="$emit('close')"
                      class="w-full py-2 bg-white/10 hover:bg-white/20 text-white font-bold rounded-xl text-xs cursor-pointer mt-1"
                    >
                      完成並關閉工程視窗
                    </button>
                  </div>
                </div>
              </div>

              <!-- ======================================================== -->
              <!-- TAB 4: HOT WATER TEMP & FLOW WIZARD (4-Step SOP)         -->
              <!-- ======================================================== -->
              <div v-if="activeTab === 'water_temp'" class="space-y-4">
                <div class="p-4 bg-amber-950/20 border border-amber-500/30 rounded-2xl">
                  <div class="flex items-center justify-between">
                    <h3 class="text-sm font-bold text-amber-300 flex items-center space-x-1.5">
                      <span>🔥 熱水出水溫度與流量微調向導 (手動出水確認)</span>
                    </h3>
                    <button 
                      @click="resetWaterCalibWizard"
                      class="text-[11px] text-amber-400/80 hover:text-amber-200 underline cursor-pointer"
                    >
                      重新開始向導
                    </button>
                  </div>
                  <p class="text-xs text-gray-300 mt-1 leading-relaxed">
                    原廠標準規格：按 8 次數字 3（<strong>33333333</strong>），先以 60°C 出水 100cc 進行測試，手動確認水量後輸入補償值 (25~95)。
                  </p>

                  <!-- 4-Step Stepper -->
                  <div class="grid grid-cols-4 gap-1.5 pt-3">
                    <div 
                      v-for="s in [
                        { step: 1, title: '放置量杯' },
                        { step: 2, title: '出水測試' },
                        { step: 3, title: '確認水量' },
                        { step: 4, title: '設定係數' }
                      ]"
                      :key="s.step"
                      @click="waterCalibStep = s.step"
                      class="flex flex-col items-center p-1.5 rounded-lg border text-center transition-all cursor-pointer"
                      :class="waterCalibStep === s.step 
                        ? 'bg-amber-500/20 border-amber-400 text-amber-300 font-bold shadow-[0_0_10px_rgba(245,158,11,0.3)]' 
                        : (waterCalibStep > s.step ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300' : 'bg-black/30 border-white/5 text-gray-500')"
                    >
                      <div class="font-mono text-[10px]">{{ waterCalibStep > s.step ? '✓' : s.step }}</div>
                      <div class="text-[9px] truncate w-full">{{ s.title }}</div>
                    </div>
                  </div>
                </div>

                <!-- Step 1: 放置量杯 -->
                <div v-if="waterCalibStep === 1" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold font-mono">1</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 1 / 4：在出水龍頭下放置標準量杯</h4>
                      <p class="text-xs text-gray-400 mt-0.5">準備承接 60°C 100cc 基準出水測試</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <p>請在出水龍頭下方放置至少 150ml 容量之耐熱量杯，確保能夠精確目測測量 100cc 出水量。</p>
                  </div>

                  <button
                    @click="waterCalibStep = 2"
                    class="w-full py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                  >
                    量杯已就位，前往步驟 2 ➔
                  </button>
                </div>

                <!-- Step 2: 發送 33333333 啟動 60°C 100cc 出水測試 -->
                <div v-if="waterCalibStep === 2" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold font-mono">2</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 2 / 4：發送 33333333 執行 100cc 出水測試</h4>
                      <p class="text-xs text-amber-300/80 mt-0.5">主機將以 60°C 溫水自動放水 100cc</p>
                    </div>
                  </div>

                  <div class="p-4 bg-black/40 border border-white/5 rounded-xl space-y-3">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-gray-400">100cc 基準出水進度</span>
                      <span class="font-mono text-amber-300 font-bold">{{ isHotWaterRunning ? hotWaterProgress + '%' : '待啟動' }}</span>
                    </div>

                    <div class="w-full h-2.5 bg-gray-800 rounded-full overflow-hidden">
                      <div class="h-full bg-amber-400 transition-all duration-150" :style="{ width: hotWaterProgress + '%' }"></div>
                    </div>

                    <button
                      v-if="!isHotWaterRunning"
                      @click="startHotWaterTest"
                      class="w-full py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                    >
                      發送 33333333 啟動出水測試 ➔
                    </button>
                    <div v-else class="text-center text-xs text-amber-300 animate-pulse font-mono py-1">
                      60°C 溫水出水中，放水完畢後將自動前往手動水量確認...
                    </div>
                  </div>
                </div>

                <!-- Step 3: 手動確認出水停止與量杯水量 (Water Verification Gate) -->
                <div v-if="waterCalibStep === 3" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold font-mono">3</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 3 / 4：手動確認出水已停止與量杯水量</h4>
                      <p class="text-xs text-amber-300/80 mt-0.5">目視檢查量杯實際出水量是否符合 100cc</p>
                    </div>
                  </div>

                  <div class="p-4 bg-white/[0.02] border border-white/5 rounded-xl space-y-3">
                    <div class="text-xs text-gray-300 leading-relaxed">
                      100cc 基準出水信號已結束。<br>
                      請確認龍頭已完全停止出水，並檢視量杯中的水量（若偏多則代表流速過大，若偏少則代表流速偏小）。
                    </div>

                    <button
                      @click="confirmWaterTestDone"
                      class="w-full py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-extrabold rounded-xl text-xs shadow-md transition active:scale-95 cursor-pointer"
                    >
                      確認出水已停止且水量已檢核，進入係數微調 ➔
                    </button>
                  </div>
                </div>

                <!-- Step 4: 設定 25 ~ 95 補償係數 -->
                <div v-if="waterCalibStep === 4" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold font-mono">4</div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 4 / 4：設定流量與溫度補償係數 (25 ~ 95)</h4>
                      <p class="text-xs text-amber-300/80 mt-0.5">重要原廠特性：數字越小出水量越大！</p>
                    </div>
                  </div>

                  <div class="p-4 bg-black/40 border border-white/5 rounded-xl space-y-3">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-gray-300 font-bold">補償設定值 (預設 95)</span>
                      <span class="font-mono text-xl font-extrabold text-amber-400">{{ localCalibFactor }}</span>
                    </div>

                    <input
                      type="range" min="25" max="95" step="1" v-model.number="localCalibFactor"
                      class="w-full h-2 bg-gray-800 rounded-lg appearance-none cursor-pointer accent-amber-500"
                    />

                    <div class="flex items-center justify-between text-[11px] font-mono px-0.5 text-gray-400">
                      <span class="text-cyan-400">25 (極致大水流)</span>
                      <span>預設 95</span>
                      <span class="text-amber-400">95 (精準控溫)</span>
                    </div>

                    <div class="p-2.5 bg-white/[0.02] border border-white/5 rounded-xl text-[11px] text-gray-300 flex items-center justify-between">
                      <span>流速與加熱特性：</span>
                      <span class="font-bold font-mono" :class="localCalibFactor <= 45 ? 'text-cyan-300' : (localCalibFactor <= 75 ? 'text-amber-300' : 'text-rose-300')">
                        {{ localCalibFactor <= 45 ? '🌊 出水流速大 / 加熱負載高' : (localCalibFactor <= 75 ? '⚖️ 均衡流速 / 兼顧出水量與溫度' : '🔥 標準流速 / 確保達 95°C 滾燙') }}
                      </span>
                    </div>

                    <button
                      @click="saveFactor"
                      class="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-black font-extrabold rounded-xl text-xs transition active:scale-95 cursor-pointer"
                    >
                      儲存並寫入校正值 ({{ localCalibFactor }})
                    </button>
                  </div>
                </div>
              </div>

              <!-- ======================================================== -->
              <!-- TAB 5: CITRIC ACID DESCALING WIZARD (6-Step SOP)         -->
              <!-- ======================================================== -->
              <div v-if="activeTab === 'citric_acid'" class="space-y-4">
                <div class="p-4 bg-yellow-950/20 border border-yellow-500/30 rounded-2xl">
                  <div class="flex items-center justify-between">
                    <h3 class="text-sm font-bold text-yellow-300 flex items-center space-x-1.5">
                      <span>🍋 原廠標準檸檬酸管路清洗作業程序 (SOP)</span>
                    </h3>
                    <button 
                      @click="resetCitricWizard"
                      class="text-[11px] text-yellow-400/80 hover:text-yellow-200 underline cursor-pointer"
                    >
                      重新開始向導
                    </button>
                  </div>
                  <p class="text-xs text-gray-300 mt-1 leading-relaxed">
                    定期使用食用級檸檬酸洗劑深層清洗瞬熱管路與加熱體水垢，維持高溫出水效率與衛生純淨。
                  </p>

                  <!-- 6-Step Visual Step Tracker -->
                  <div class="grid grid-cols-6 gap-1 pt-3">
                    <div 
                      v-for="s in [
                        { step: 1, title: '拆主濾芯' },
                        { step: 2, title: '裝檸檬酸' },
                        { step: 3, title: '60°C 20L' },
                        { step: 4, title: '拆檸檬酸' },
                        { step: 5, title: '裝回主芯' },
                        { step: 6, title: '常溫 10L' }
                      ]" 
                      :key="s.step"
                      @click="citricStep = s.step"
                      class="flex flex-col items-center p-1 rounded-lg border text-center transition-all cursor-pointer"
                      :class="citricStep === s.step 
                        ? 'bg-yellow-500/20 border-yellow-400 text-yellow-300 font-bold shadow-[0_0_10px_rgba(234,179,8,0.3)]' 
                        : (citricStep > s.step ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300' : 'bg-black/30 border-white/5 text-gray-500')"
                    >
                      <div class="font-mono text-[10px]">
                        {{ citricStep > s.step ? '✓' : s.step }}
                      </div>
                      <div class="text-[9px] truncate w-full">{{ s.title }}</div>
                    </div>
                  </div>
                </div>

                <!-- STEP 1: 拆下主濾芯 -->
                <div v-if="citricStep === 1" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-yellow-500/20 border border-yellow-500/40 flex items-center justify-center text-yellow-300 font-bold font-mono text-base">
                      1
                    </div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 1 / 6：拆下主濾芯</h4>
                      <p class="text-xs text-gray-400 mt-0.5">保護主淨水濾芯不被清洗酸劑浸潤</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <div class="flex items-center space-x-2 text-yellow-300 font-semibold">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                      </svg>
                      <span>操作指引：</span>
                    </div>
                    <p>請打開廚下機櫃，將目前使用中的主濾芯依照卡榫逆時針旋轉卸下，並暫時妥善放置於旁。</p>
                  </div>

                  <button
                    @click="citricStep = 2"
                    class="w-full py-3 bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-400 hover:to-amber-400 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                  >
                    已拆下主濾芯，前往步驟 2 ➔
                  </button>
                </div>

                <!-- STEP 2: 裝上檸檬酸濾芯 -->
                <div v-if="citricStep === 2" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-yellow-500/20 border border-yellow-500/40 flex items-center justify-center text-yellow-300 font-bold font-mono text-base">
                      2
                    </div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 2 / 6：裝上檸檬酸濾芯</h4>
                      <p class="text-xs text-gray-400 mt-0.5">注入專用食用級檸檬酸清洗粉劑</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <div class="flex items-center space-x-2 text-yellow-300 font-semibold">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                      </svg>
                      <span>操作指引：</span>
                    </div>
                    <p>將裝有檸檬酸清潔劑之專用清洗濾芯旋入主機底座濾芯槽，順時針旋轉鎖緊，確認無滲水漏液狀況。</p>
                  </div>

                  <div class="flex items-center space-x-2">
                    <button
                      @click="citricStep = 1"
                      class="px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                    >
                      上一步
                    </button>
                    <button
                      @click="citricStep = 3"
                      class="flex-1 py-3 bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-400 hover:to-amber-400 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                    >
                      已裝妥檸檬酸濾芯，進入熱水清洗 ➔
                    </button>
                  </div>
                </div>

                <!-- STEP 3: 開啟60度溫水，放水20公升 (兩次9999CC) -->
                <div v-if="citricStep === 3" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold font-mono text-base">
                      3
                    </div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 3 / 6：60°C 熱水放水 20 公升 (兩次 9999cc)</h4>
                      <p class="text-xs text-amber-300/80 mt-0.5">以溫熱水充分溶解並循環清洗主機水膽與管路水垢</p>
                    </div>
                  </div>

                  <!-- Two Cycles Status Board -->
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <!-- Cycle 1 -->
                    <div 
                      class="p-3.5 rounded-xl border flex flex-col justify-between space-y-2"
                      :class="citricCycle >= 2 || citricPhase1Done ? 'bg-emerald-950/20 border-emerald-500/40' : (citricCycle === 1 && isCitricRunning ? 'bg-amber-950/30 border-amber-500 animate-pulse' : 'bg-black/30 border-white/10')"
                    >
                      <div class="flex items-center justify-between text-xs">
                        <span class="font-bold" :class="citricCycle >= 2 || citricPhase1Done ? 'text-emerald-300' : 'text-gray-300'">第 1 階段 (9999cc)</span>
                        <span class="font-mono text-[11px]" :class="citricCycle >= 2 || citricPhase1Done ? 'text-emerald-400' : 'text-gray-500'">
                          {{ citricCycle >= 2 || citricPhase1Done ? '已完成 9999cc' : (citricCycle === 1 && isCitricRunning ? citricDispensed + 'cc' : '待啟動') }}
                        </span>
                      </div>
                      <div class="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
                        <div class="h-full bg-amber-400 transition-all" :style="{ width: (citricCycle >= 2 || citricPhase1Done ? 100 : (citricCycle === 1 ? (citricDispensed / 9999) * 100 : 0)) + '%' }"></div>
                      </div>
                      <button
                        v-if="citricCycle === 1 && !isCitricRunning"
                        @click="startCitricHotWash(1)"
                        class="w-full py-2 bg-amber-500 hover:bg-amber-400 text-black font-extrabold rounded-lg text-xs transition cursor-pointer"
                      >
                        啟動第 1 次 9999cc 出水 (60°C)
                      </button>
                    </div>

                    <!-- Cycle 2 -->
                    <div 
                      class="p-3.5 rounded-xl border flex flex-col justify-between space-y-2"
                      :class="citricPhase1Done ? 'bg-emerald-950/20 border-emerald-500/40' : (citricCycle === 2 && isCitricRunning ? 'bg-amber-950/30 border-amber-500 animate-pulse' : 'bg-black/30 border-white/10')"
                    >
                      <div class="flex items-center justify-between text-xs">
                        <span class="font-bold" :class="citricPhase1Done ? 'text-emerald-300' : 'text-gray-300'">第 2 階段 (9999cc)</span>
                        <span class="font-mono text-[11px]" :class="citricPhase1Done ? 'text-emerald-400' : 'text-gray-500'">
                          {{ citricPhase1Done ? '已完成 9999cc' : (citricCycle === 2 && isCitricRunning ? citricDispensed + 'cc' : (citricCycle < 2 ? '鎖定中' : '待啟動')) }}
                        </span>
                      </div>
                      <div class="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
                        <div class="h-full bg-amber-400 transition-all" :style="{ width: (citricPhase1Done ? 100 : (citricCycle === 2 ? (citricDispensed / 9999) * 100 : 0)) + '%' }"></div>
                      </div>
                      <button
                        v-if="citricCycle === 2 && !citricPhase1Done && !isCitricRunning"
                        @click="startCitricHotWash(2)"
                        class="w-full py-2 bg-amber-500 hover:bg-amber-400 text-black font-extrabold rounded-lg text-xs transition cursor-pointer"
                      >
                        啟動第 2 次 9999cc 出水 (60°C)
                      </button>
                    </div>
                  </div>

                  <!-- Stop button during active dispensing -->
                  <div v-if="isCitricRunning" class="p-3 bg-red-950/40 border border-red-500/50 rounded-xl flex items-center justify-between">
                    <span class="text-xs text-red-200 animate-pulse flex items-center space-x-1.5">
                      <span class="w-2 h-2 rounded-full bg-red-500"></span>
                      <span>60°C 清洗出水中 ({{ citricDispensed }} / 9999 cc)...</span>
                    </span>
                    <button
                      @click="stopCitricDispense"
                      class="px-3 py-1 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-lg cursor-pointer"
                    >
                      緊急停水 STOP
                    </button>
                  </div>

                  <!-- Phase 1 Complete Card -->
                  <div v-if="citricPhase1Done" class="p-3 bg-emerald-950/30 border border-emerald-500/50 rounded-xl text-xs text-emerald-300 flex items-center space-x-2">
                    <span class="text-base">✓</span>
                    <span>20 公升 (9999cc x 2) 60°C 溫水水垢溶解已全部完成！請進行下一步拆下檸檬酸濾芯。</span>
                  </div>

                  <div class="flex items-center space-x-2 pt-1">
                    <button
                      @click="citricStep = 2"
                      :disabled="isCitricRunning"
                      class="px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer disabled:opacity-40"
                    >
                      上一步
                    </button>
                    <button
                      @click="citricStep = 4"
                      :disabled="!citricPhase1Done || isCitricRunning"
                      class="flex-1 py-3 bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-400 hover:to-amber-400 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      熱水清洗完成，前往步驟 4 ➔
                    </button>
                  </div>
                </div>

                <!-- STEP 4: 拆下檸檬酸濾芯 -->
                <div v-if="citricStep === 4" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-yellow-500/20 border border-yellow-500/40 flex items-center justify-center text-yellow-300 font-bold font-mono text-base">
                      4
                    </div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 4 / 6：拆下檸檬酸濾芯</h4>
                      <p class="text-xs text-gray-400 mt-0.5">清洗劑已發揮功效，準備復原管路</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <div class="flex items-center space-x-2 text-yellow-300 font-semibold">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                      </svg>
                      <span>操作指引：</span>
                    </div>
                    <p>水垢已充分酸洗溶解脫落。請逆時針旋轉卸下清洗用之檸檬酸濾芯罐。</p>
                  </div>

                  <div class="flex items-center space-x-2">
                    <button
                      @click="citricStep = 3"
                      class="px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                    >
                      上一步
                    </button>
                    <button
                      @click="citricStep = 5"
                      class="flex-1 py-3 bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-400 hover:to-amber-400 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                    >
                      已拆下檸檬酸濾芯，前往步驟 5 ➔
                    </button>
                  </div>
                </div>

                <!-- STEP 5: 裝回主濾芯 -->
                <div v-if="citricStep === 5" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-yellow-500/20 border border-yellow-500/40 flex items-center justify-center text-yellow-300 font-bold font-mono text-base">
                      5
                    </div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 5 / 6：裝回主淨水濾芯</h4>
                      <p class="text-xs text-gray-400 mt-0.5">恢復正常純淨過濾水路</p>
                    </div>
                  </div>

                  <div class="p-3.5 bg-white/[0.02] border border-white/5 rounded-xl text-xs text-gray-300 leading-relaxed space-y-2">
                    <div class="flex items-center space-x-2 text-yellow-300 font-semibold">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                      </svg>
                      <span>操作指引：</span>
                    </div>
                    <p>將步驟 1 卸下之主濾芯（或全新更換之主淨水濾芯）裝回底座，順時針鎖緊定位。</p>
                  </div>

                  <div class="flex items-center space-x-2">
                    <button
                      @click="citricStep = 4"
                      class="px-4 py-3 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                    >
                      上一步
                    </button>
                    <button
                      @click="citricStep = 6"
                      class="flex-1 py-3 bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-400 hover:to-amber-400 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                    >
                      已裝回主濾芯，進入常溫沖洗 ➔
                    </button>
                  </div>
                </div>

                <!-- STEP 6: 放水10公升，設定9999CC常溫水出水 -->
                <div v-if="citricStep === 6" class="p-5 bg-black/40 border border-white/10 rounded-2xl space-y-4">
                  <div class="flex items-start space-x-3">
                    <div class="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 font-bold font-mono text-base">
                      6
                    </div>
                    <div>
                      <h4 class="text-sm font-bold text-white">步驟 6 / 6：常溫淨水沖洗排廢 (10 公升 / 9999cc)</h4>
                      <p class="text-xs text-cyan-300/80 mt-0.5">徹底沖刷排空管路內殘留之微量酸液</p>
                    </div>
                  </div>

                  <div class="p-4 bg-white/[0.02] border border-white/5 rounded-xl space-y-3">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-gray-300 font-bold">沖洗排廢進度 (常溫水 28°C)</span>
                      <span class="font-mono text-cyan-400 font-bold">
                        {{ citricPhase2Done ? '100% (9999cc 已沖洗完成)' : (isCitricRunning ? citricDispensed + ' / 9999 cc' : '待啟動') }}
                      </span>
                    </div>

                    <div class="w-full h-2.5 bg-gray-800 rounded-full overflow-hidden">
                      <div class="h-full bg-cyan-400 transition-all duration-150" :style="{ width: (citricPhase2Done ? 100 : (citricDispensed / 9999) * 100) + '%' }"></div>
                    </div>

                    <button
                      v-if="!citricPhase2Done && !isCitricRunning"
                      @click="startCitricRinse"
                      class="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black font-extrabold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer"
                    >
                      啟動 10 公升沖洗出水 (9999cc 常溫水)
                    </button>
                  </div>

                  <!-- Stop button during active rinse -->
                  <div v-if="isCitricRunning" class="p-3 bg-red-950/40 border border-red-500/50 rounded-xl flex items-center justify-between">
                    <span class="text-xs text-red-200 animate-pulse flex items-center space-x-1.5">
                      <span class="w-2 h-2 rounded-full bg-red-500"></span>
                      <span>常溫水沖洗中 ({{ citricDispensed }} / 9999 cc)...</span>
                    </span>
                    <button
                      @click="stopCitricDispense"
                      class="px-3 py-1 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-lg cursor-pointer"
                    >
                      緊急停水 STOP
                    </button>
                  </div>

                  <!-- Grand Congratulations Card upon completion -->
                  <div v-if="citricPhase2Done" class="p-4 bg-emerald-950/40 border border-emerald-500 rounded-2xl space-y-3 shadow-[0_0_30px_rgba(52,211,153,0.3)]">
                    <div class="flex items-center space-x-2 text-emerald-300 font-black text-sm">
                      <span class="text-xl">🎉</span>
                      <span>全套檸檬酸深層管路清洗圓滿完成！</span>
                    </div>
                    <p class="text-xs text-gray-300 leading-relaxed">
                      熱水水垢已全面溶解，管路經 10 公升純淨水澈底沖刷排空，無任何酸劑殘留。主機已恢復純淨出水最佳待命狀態！
                    </p>
                    <div class="flex items-center space-x-2 pt-1">
                      <button
                        @click="resetCitricWizard"
                        class="px-3 py-2 bg-white/10 hover:bg-white/20 text-gray-300 font-bold rounded-xl text-xs transition cursor-pointer"
                      >
                        重新啟動清洗向導
                      </button>
                      <button
                        @click="$emit('close')"
                        class="flex-1 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold rounded-xl text-xs shadow-md transition active:scale-95 cursor-pointer"
                      >
                        完成並退出工程模式
                      </button>
                    </div>
                  </div>
                </div>

              </div>

              <!-- ======================================================== -->
              <!-- TAB 6: INLET WATER PRESSURE MONITOR                      -->
              <!-- ======================================================== -->
              <div v-if="activeTab === 'pressure'" class="space-y-4">
                <div class="p-4 bg-blue-950/20 border border-blue-500/30 rounded-2xl">
                  <h3 class="text-sm font-bold text-blue-300">📊 目前進水水壓即時監控</h3>
                  <p class="text-xs text-gray-300 mt-1 leading-relaxed">
                    瞬熱主機要求進水水壓需穩定維持於 <strong>1.5 ~ 3.5 Bar (22 ~ 50 PSI)</strong>。水壓過低可能導致乾燒或出水量不足，過高則可能造成內部管路疲勞。
                  </p>
                </div>

                <!-- Dual Units Dial Box (Static & Dynamic Pressures) -->
                <div class="p-5 bg-black/40 border border-white/10 rounded-2xl flex flex-col items-center justify-center space-y-4">
                  <div class="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 text-center">
                    <!-- Static Pressure -->
                    <div class="p-3 bg-white/[0.02] border border-white/5 rounded-xl">
                      <div class="text-[10px] text-gray-400 uppercase tracking-widest font-mono">關水靜態持壓 (STATIC)</div>
                      <div class="flex items-baseline justify-center space-x-1.5 mt-1">
                        <span class="text-3xl sm:text-4xl font-extrabold font-mono text-white tracking-tight">
                          {{ (dispenser.telemetry && dispenser.telemetry.static_pressure_bar) || dispenser.inletPressureBar.value || 0 }}
                        </span>
                        <span class="text-sm font-bold text-blue-400 font-mono">Bar</span>
                        <span class="text-gray-500 font-mono text-xs">/</span>
                        <span class="text-base font-bold font-mono text-gray-300">
                          {{ psiValue }}
                        </span>
                        <span class="text-[10px] font-bold text-gray-500 font-mono">PSI</span>
                      </div>
                    </div>

                    <!-- Dynamic Pressure -->
                    <div class="p-3 bg-white/[0.02] border border-white/5 rounded-xl">
                      <div class="text-[10px] text-gray-400 uppercase tracking-widest font-mono">開水動態壓 (DYNAMIC)</div>
                      <div class="flex items-baseline justify-center space-x-1.5 mt-1">
                        <span class="text-3xl sm:text-4xl font-extrabold font-mono text-cyan-300 tracking-tight">
                          {{ (dispenser.telemetry && dispenser.telemetry.dynamic_pressure_bar) || 0 }}
                        </span>
                        <span class="text-sm font-bold text-cyan-400 font-mono">Bar</span>
                        <span class="text-gray-500 font-mono text-xs">/</span>
                        <span class="text-base font-bold font-mono text-gray-300">
                          {{ dynamicPsiValue }}
                        </span>
                        <span class="text-[10px] font-bold text-gray-500 font-mono">PSI</span>
                      </div>
                    </div>
                  </div>

                  <!-- Status Badge -->
                  <div 
                    class="px-3 py-1 rounded-full text-xs font-semibold border flex items-center space-x-1.5"
                    :class="pressureStatus.badge"
                  >
                    <span class="w-2 h-2 rounded-full bg-current"></span>
                    <span :class="pressureStatus.color">{{ pressureStatus.label }}</span>
                  </div>
                </div>

                <!-- Real Hardware Pressure Query Trigger (54545454) -->
                <div class="p-3 bg-blue-950/30 border border-blue-500/40 rounded-2xl flex items-center justify-between gap-2">
                  <div>
                    <div class="text-xs font-bold text-white">📡 觸發主機原廠水壓量測 (54545454)</div>
                    <div class="text-[10px] text-gray-400">主機會自動出水 2.97 秒，回讀開水動態壓與關水靜態壓</div>
                  </div>
                  <button 
                    @click="dispenser.queryPressure ? dispenser.queryPressure() : null"
                    class="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-md transition active:scale-95 cursor-pointer whitespace-nowrap"
                  >
                    發送 54545454
                  </button>
                </div>
              </div>

              <!-- ======================================================== -->
              <!-- TAB 7: ERROR CODE DIAGNOSTICS MATRIX                     -->
              <!-- ======================================================== -->
              <div v-if="activeTab === 'diagnostics'" class="space-y-4">
                <div class="p-4 bg-red-950/20 border border-red-500/30 rounded-2xl">
                  <h3 class="text-sm font-bold text-red-300">🚨 系統錯誤碼回傳與診斷矩陣 (E00 ~ E07)</h3>
                  <p class="text-xs text-gray-300 mt-1 leading-relaxed">
                    全方位涵蓋原廠主機與 ESP32 智慧閘道之遙測異常反饋。支援工程師模擬注入以驗證前端保護邏輯。
                  </p>
                </div>

                <!-- Current Active Error Card -->
                <div 
                  class="p-4 rounded-2xl border flex items-start space-x-3 transition-all"
                  :class="dispenser.telemetry.error_code === 0 ? 'bg-emerald-950/20 border-emerald-500/30' : 'bg-red-950/40 border-red-500/70 shadow-[0_0_30px_rgba(239,68,68,0.3)]'"
                >
                  <div class="w-10 h-10 rounded-xl flex items-center justify-center font-mono font-black text-sm"
                    :class="dispenser.telemetry.error_code === 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-600 text-white'">
                    {{ currentError.code }}
                  </div>
                  <div class="flex-1">
                    <div class="flex items-center space-x-2">
                      <span class="text-sm font-bold text-white">{{ currentError.name }}</span>
                      <span class="text-[10px] font-mono px-2 py-0.5 rounded-full"
                        :class="dispenser.telemetry.error_code === 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/30 text-red-300'">
                        {{ currentError.severity }}
                      </span>
                    </div>
                    <p class="text-xs text-gray-300 mt-1">{{ currentError.desc }}</p>
                    <p class="text-[11px] text-gray-400 mt-0.5 font-mono">建議處置: {{ currentError.fix }}</p>
                  </div>
                </div>

                <!-- Fault Injection Buttons for Testing -->
                <div class="space-y-2">
                  <div class="flex items-center justify-between text-xs text-gray-400 font-semibold px-1">
                    <span>工程師測試：模擬故障注入 (Fault Injection)</span>
                    <button 
                      @click="clearAllErrors"
                      class="text-[11px] text-emerald-400 hover:underline cursor-pointer"
                    >
                      一鍵清除所有故障 (恢復 E00)
                    </button>
                  </div>
                  <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      v-for="(item, key) in dispenser.errorMatrix" :key="key"
                      @click="injectError(Number(key))"
                      class="p-2 rounded-xl border text-left transition-all active:scale-95 cursor-pointer"
                      :class="dispenser.telemetry.error_code === Number(key) 
                        ? 'bg-red-600/30 border-red-500 text-red-200' 
                        : 'bg-white/[0.02] border-white/5 text-gray-400 hover:bg-white/[0.06] hover:text-white'"
                    >
                      <div class="font-mono text-xs font-bold">{{ item.code }}</div>
                      <div class="text-[10px] truncate text-gray-400 mt-0.5">{{ item.name }}</div>
                    </button>
                  </div>
                </div>

              </div>

            </div>

            <!-- Modal Footer -->
            <div class="px-5 py-3 border-t border-white/10 bg-black/40 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-gray-500">
              <span class="text-[10px] text-gray-400 leading-tight">
                【商標聲明】本專案為第三方獨立開發與逆向研究成果，與 VOCA 原廠無任何隸屬、授權或官方合作關係。VOCA 字樣僅用於指涉硬體相容性。
              </span>
              <button
                @click="$emit('close')"
                class="px-4 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap"
              >
                關閉工程視窗
              </button>
            </div>

          </div>
        </div>
      `
    };
