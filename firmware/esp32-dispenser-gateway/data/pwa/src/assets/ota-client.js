/**
 * SHIBURG WORKS - Flow Touch Verified OTA Client Helper (UMD)
 * Copyright (C) 2026 SHIBURG WORKS. All Rights Reserved.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FlowTouchOta = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PHASE_LABELS = {
    IDLE: '待命就緒',
    CHECKING: '正在連線 GitHub 並驗證 ES256 數位簽章...',
    AVAILABLE: '發現已驗證官方更新',
    UP_TO_DATE: '目前已是最新官方簽章版本',
    DOWNLOADING_FS: '階段 1/3：預載網頁至 8MB PSRAM 並核對 SHA-256...',
    DOWNLOADING_FW: '階段 2/3：寫入備用雙分區韌體並核對 SHA-256...',
    FLASHING_FS: '階段 3/3：同步寫入已驗證 LittleFS 靜態分區...',
    REBOOTING: '更新寫入成功！裝置重啟切換分區中...',
    ERROR: '更新或驗證失敗（系統未受影響）'
  };

  function getPhaseLabel(phase) {
    return PHASE_LABELS[String(phase || 'IDLE').toUpperCase()] || String(phase || 'IDLE');
  }

  function shortHash(hex) {
    const s = String(hex || '').trim().toLowerCase();
    if (s.length < 16) return s || '-';
    return `${s.slice(0, 8)}...${s.slice(-8)}`;
  }

  function formatBytesMB(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '0 KB';
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.round(n / 1024)} KB`;
  }

  function normalizeOtaStatus(raw = {}) {
    const cand = raw.candidate && typeof raw.candidate === 'object' ? raw.candidate : null;
    return {
      phase: String(raw.phase || 'IDLE'),
      channel: raw.channel === 'beta' ? 'beta' : 'stable',
      progress: Math.max(0, Math.min(100, Number(raw.progress) || 0)),
      busy: Boolean(raw.busy),
      update_available: Boolean(raw.update_available),
      manifest_verified: Boolean(raw.manifest_verified),
      safety_blocked: Boolean(raw.safety_blocked),
      psram_ok: Boolean(raw.psram_ok),
      free_psram_bytes: Number(raw.free_psram_bytes) || 0,
      current_version: String(raw.current_version || '1.6.9'),
      current_security_version: Number(raw.current_security_version) || 0,
      min_security_version: Number(raw.min_security_version) || 0,
      sdk_abi: String(raw.sdk_abi || 'voca_rf_sdk_v1'),
      last_error: String(raw.last_error || ''),
      last_event: String(raw.last_event || 'NONE'),
      candidate: cand ? {
        tag: String(cand.tag || ''),
        version: String(cand.version || ''),
        security_version: Number(cand.security_version) || 0,
        channel: String(cand.channel || 'stable'),
        key_id: String(cand.key_id || ''),
        fw_sha256: String(cand.fw_sha256 || ''),
        fw_size: Number(cand.fw_size) || 0,
        fs_sha256: String(cand.fs_sha256 || ''),
        fs_size: Number(cand.fs_size) || 0
      } : null
    };
  }

  function canRequestInstall({ otaStatus, confirmedCheckbox, isDispensing, isHeating, isOemDispensing, isSimulationMode }) {
    if (isSimulationMode) {
      return { ok: false, error: '目前為離線模擬模式，請連線實體 ESP32 閘道並連入家用 Wi-Fi 後再檢查更新。' };
    }
    if (isDispensing || isHeating || isOemDispensing || otaStatus?.safety_blocked) {
      return { ok: false, error: '⛔ 水機正在出水或加熱中，依安全保護規範嚴禁寫入更新。' };
    }
    if (!otaStatus?.manifest_verified || !otaStatus?.update_available || !otaStatus?.candidate?.tag) {
      return { ok: false, error: '尚未偵測到已通過數位簽章驗證的可升級版本。' };
    }
    if (!otaStatus.psram_ok || Number(otaStatus.free_psram_bytes) < (Number(otaStatus.candidate.fs_size) + 65536)) {
      return { ok: false, error: '裝置 PSRAM 可用空間不足，為避免 LittleFS 寫入風險已阻斷升級。' };
    }
    if (!confirmedCheckbox) {
      return { ok: false, error: '請先勾選「現場無人取水與停水重啟確認」。' };
    }
    return { ok: true, targetTag: otaStatus.candidate.tag };
  }

  async function purgeOutdatedSwCaches(currentTag = '') {
    if (typeof caches === 'undefined') return 0;
    let deleted = 0;
    try {
      const keys = await caches.keys();
      for (const k of keys) {
        if (!currentTag || !k.includes(currentTag)) {
          await caches.delete(k);
          deleted++;
        }
      }
      if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) {
          await r.update().catch(() => { });
        }
      }
    } catch (e) { }
    return deleted;
  }

  function createOtaPanelController({ ref, computed, dispenser, audioHaptics }) {
    const otaChannel = ref('stable');
    const otaConfirmChecked = ref(false);
    const otaConfirmStage = ref(false);
    const otaActionMsg = ref(null);
    const otaRebootReadyToReload = ref(false);
    let pollTimer = null;
    let rebootWatchTimer = null;

    const otaState = computed(() => {
      const raw = dispenser?.otaStatus?.value || dispenser?.otaStatus || {};
      return normalizeOtaStatus(raw);
    });

    const otaPhaseLabel = computed(() => getPhaseLabel(otaState.value.phase));

    function stopPolling() {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (rebootWatchTimer) { clearInterval(rebootWatchTimer); rebootWatchTimer = null; }
    }

    function startReconnectWatcher(expectedTag) {
      if (rebootWatchTimer) clearInterval(rebootWatchTimer);
      let attempts = 0;
      rebootWatchTimer = setInterval(async () => {
        attempts++;
        if (attempts > 45) {
          clearInterval(rebootWatchTimer);
          rebootWatchTimer = null;
          return;
        }
        try {
          const res = await fetch('/api/ota/status', { cache: 'no-store' });
          if (res.ok) {
            const st = await res.json();
            if (!st.busy && st.phase !== 'REBOOTING') {
              clearInterval(rebootWatchTimer);
              rebootWatchTimer = null;
              await purgeOutdatedSwCaches(st.current_version || '');
              await dispenser?.fetchOtaStatus?.();
              otaRebootReadyToReload.value = true;
              otaActionMsg.value = {
                type: 'success',
                text: `✓ 設備已完成升級並重新連線 (${expectedTag || 'v' + st.current_version})！建議點擊重新載入介面。`
              };
              audioHaptics?.playSuccess?.();
            }
          }
        } catch (e) { }
      }, 2000);
    }

    async function refreshOtaStatus() {
      const st = await dispenser?.fetchOtaStatus?.();
      if (st?.channel === 'beta' || st?.channel === 'stable') {
        otaChannel.value = st.channel;
      }
      return st;
    }

    async function checkOtaNow() {
      otaActionMsg.value = null;
      otaConfirmStage.value = false;
      otaConfirmChecked.value = false;
      otaRebootReadyToReload.value = false;
      audioHaptics?.playClick?.();

      const res = await dispenser?.checkOtaUpdates?.(otaChannel.value);
      if (!res?.ok) {
        audioHaptics?.playEmergency?.();
        otaActionMsg.value = { type: 'error', text: res?.error || '無法啟動檢查更新' };
        return;
      }
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(async () => {
        const st = await dispenser?.fetchOtaStatus?.();
        if (!st || !st.busy) {
          clearInterval(pollTimer);
          pollTimer = null;
          if (st?.phase === 'AVAILABLE') {
            audioHaptics?.playSuccess?.();
            otaActionMsg.value = {
              type: 'success',
              text: `✓ 發現並通過 Studio ES256 數位簽章驗證：${st.candidate?.tag || ''}`
            };
          } else if (st?.phase === 'UP_TO_DATE') {
            otaActionMsg.value = { type: 'info', text: '目前已是最新官方簽章版本。' };
          } else if (st?.phase === 'ERROR') {
            audioHaptics?.playEmergency?.();
            otaActionMsg.value = { type: 'error', text: st.last_error || '檢查或簽章驗證失敗' };
          }
        }
      }, 500);
    }

    function prepareOtaConfirm() {
      otaActionMsg.value = null;
      const check = canRequestInstall({
        otaStatus: otaState.value,
        confirmedCheckbox: otaConfirmChecked.value,
        isDispensing: Boolean(dispenser?.isDispensing?.value),
        isHeating: Boolean(dispenser?.isHeating?.value),
        isOemDispensing: Boolean(dispenser?.isOemDispensing?.value),
        isSimulationMode: Boolean(dispenser?.isSimulationMode?.value)
      });
      if (!check.ok) {
        audioHaptics?.playEmergency?.();
        otaActionMsg.value = { type: 'error', text: check.error };
        return;
      }
      otaConfirmStage.value = true;
      audioHaptics?.playClick?.();
    }

    function cancelOtaConfirm() {
      otaConfirmStage.value = false;
      audioHaptics?.playClick?.();
    }

    async function confirmAndInstallOta() {
      const targetTag = otaState.value.candidate?.tag || '';
      otaConfirmStage.value = false;
      otaRebootReadyToReload.value = false;
      otaActionMsg.value = { type: 'info', text: `正在啟動 ${targetTag} 安全驗證與寫入...` };

      const res = await dispenser?.startVerifiedOtaInstall?.(targetTag, otaConfirmChecked.value);
      if (!res?.ok) {
        audioHaptics?.playEmergency?.();
        otaActionMsg.value = { type: 'error', text: res?.error || '無法啟動 OTA 安裝' };
        return;
      }
      audioHaptics?.playWarmUp?.();
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(async () => {
        const st = await dispenser?.fetchOtaStatus?.();
        if (!st) return;
        if (st.phase === 'REBOOTING') {
          clearInterval(pollTimer);
          pollTimer = null;
          otaActionMsg.value = {
            type: 'success',
            text: `✅ 雙分區韌體與 LittleFS 已驗證寫入完成，ESP32-S3 正在重啟切換至 ${targetTag}（約需 10 秒）...`
          };
          startReconnectWatcher(targetTag);
        } else if (!st.busy && st.phase === 'ERROR') {
          clearInterval(pollTimer);
          pollTimer = null;
          audioHaptics?.playEmergency?.();
          otaActionMsg.value = { type: 'error', text: st.last_error || 'OTA 寫入失敗，原系統未受影響' };
        }
      }, 500);
    }

    function reloadAppNow() {
      if (typeof window !== 'undefined' && window.location) {
        window.location.reload();
      }
    }

    return {
      otaChannel,
      otaConfirmChecked,
      otaConfirmStage,
      otaActionMsg,
      otaRebootReadyToReload,
      otaState,
      otaPhaseLabel,
      shortHash,
      formatBytesMB,
      refreshOtaStatus,
      checkOtaNow,
      prepareOtaConfirm,
      cancelOtaConfirm,
      confirmAndInstallOta,
      reloadAppNow,
      stopPolling
    };
  }

  return {
    PHASE_LABELS,
    getPhaseLabel,
    shortHash,
    formatBytesMB,
    normalizeOtaStatus,
    canRequestInstall,
    purgeOutdatedSwCaches,
    createOtaPanelController
  };
}));
