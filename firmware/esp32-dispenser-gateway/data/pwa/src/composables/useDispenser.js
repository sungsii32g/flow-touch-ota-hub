/**
 * @file useDispenser.js
 * Core state machine, safety logic and offline simulation engine for VOCA Flow Touch PWA.
 */

import { ref, computed, watch } from 'vue';
import { useWebSocket } from './useWebSocket.js';
import { useWatchdog } from './useWatchdog.js';
import { audioHaptics } from '../assets/audio-haptics.js';
import '../assets/profile-backup.js';
import '../assets/ota-client.js';

export const DASHBOARD_STYLES = [
  { id: 'classic', name: '經典水波', icon: '🌊', badge: '原版', desc: '動態流體圓環與完整微調' },
  { id: 'express', name: '極速直出', icon: '⚡', badge: '最快', desc: '常用飲品大卡片一點直接出水' },
  { id: 'senior', name: '大字極簡', icon: '👁️', badge: '清晰', desc: '純中文特大字體、免眼鏡盲按' },
  { id: 'chrono', name: '雙環儀表', icon: '🏎️', badge: '儀表', desc: '溫度與水量雙指針同步判讀' },
  { id: 'barista', name: '咖啡秤台', icon: '☕', badge: '計時', desc: '秒表計時、流速與微調工作台' },
  { id: 'thumb', name: '拇指飛輪', icon: '👆', badge: '單手', desc: '半圓弧滑控、單手大拇指直達' }
];

export function useDispenser() {
  const ws = useWebSocket();

  // Dashboard Style & Voice Mode Preferences (Persisted in localStorage)
  const validStyleIds = DASHBOARD_STYLES.map(s => s.id);
  let initialStyle = 'classic';
  try {
    const saved = localStorage.getItem('flow_touch_dashboard_style');
    if (saved && validStyleIds.includes(saved)) initialStyle = saved;
  } catch (e) { }
  const dashboardStyle = ref(initialStyle);

  function setDashboardStyle(styleId) {
    if (!validStyleIds.includes(styleId)) return;
    dashboardStyle.value = styleId;
    try { localStorage.setItem('flow_touch_dashboard_style', styleId); } catch (e) { }
    audioHaptics.hapticTick();
    audioHaptics.playClick();
  }

  const soundMode = ref(audioHaptics.soundMode || 'voice');
  const voiceDetail = ref(Boolean(audioHaptics.voiceDetail));
  const quietHoursEnabled = ref(Boolean(audioHaptics.quietHoursEnabled));
  const quietStartHour = ref(audioHaptics.quietStartHour ?? 23);
  const quietEndHour = ref(audioHaptics.quietEndHour ?? 7);

  function setSoundMode(mode) {
    const prev = soundMode.value;
    soundMode.value = audioHaptics.setSoundMode(mode);
    if (soundMode.value === 'voice' && prev !== 'voice') {
      audioHaptics.speakEvent('voice_ready', { forcePlay: true, useDetail: false });
    } else if (soundMode.value !== 'mute') {
      audioHaptics.playClick();
    }
  }

  function cycleSoundMode() {
    const order = ['voice', 'sfx', 'mute'];
    const idx = order.indexOf(soundMode.value);
    const next = order[(idx + 1) % order.length];
    setSoundMode(next);
    return next;
  }

  function setVoiceDetail(enabled) {
    voiceDetail.value = Boolean(enabled);
    audioHaptics.setVoiceDetail(voiceDetail.value);
    audioHaptics.playClick();
  }

  function setQuietHours(enabled, startHour = quietStartHour.value, endHour = quietEndHour.value) {
    quietHoursEnabled.value = Boolean(enabled);
    quietStartHour.value = Math.max(0, Math.min(23, parseInt(startHour, 10) || 0));
    quietEndHour.value = Math.max(0, Math.min(23, parseInt(endHour, 10) || 0));
    audioHaptics.setQuietHours(quietHoursEnabled.value, quietStartHour.value, quietEndHour.value);
    audioHaptics.playClick();
  }

  function testVoice() {
    audioHaptics.hapticTick();
    audioHaptics.speakEvent('voice_ready', {
      forcePlay: true,
      ttsText: `語音提醒已開啟，目前設定 ${targetTemp.value} 度，${isContinuous.value ? '連續出水' : targetVolume.value + ' 毫升'}`
    });
  }

  // Mode Selection:
  // If loaded via file:///, default to TRUE for instant offline sandbox preview
  // If loaded via HTTP/Gateway, default to FALSE (expecting physical hardware)
  const isLocalFile = typeof location !== 'undefined' && location.protocol === 'file:';
  const isForceSimulated = ref(isLocalFile);
  const userManualSimOverride = ref(false);

  // Simulation mode is active if:
  // 1. Manually forced by user, OR
  // 2. Physical hardware WebSocket is not connected
  const isSimulationMode = computed(() => isForceSimulated.value || !ws.isConnected.value);

  function toggleSimulationMode() {
    if (ws.isConnected.value) {
      userManualSimOverride.value = !isForceSimulated.value;
    }
    isForceSimulated.value = !isForceSimulated.value;
    clearSimTimers();
    watchdog.resetSevered();
    if (isSimulationMode.value) {
      ws.telemetry.state = 'STANDBY';
      ws.telemetry.current_temp = targetTemp.value;
      audioHaptics.playSuccess();
    } else {
      audioHaptics.playClick();
    }
  }

  function enableSimulationMode() {
    isForceSimulated.value = true;
    userManualSimOverride.value = true;
    clearSimTimers();
    watchdog.resetSevered();
    ws.telemetry.state = 'STANDBY';
    ws.telemetry.current_temp = targetTemp.value;
    audioHaptics.playSuccess();
  }

  // Control Targets
  const targetTemp = ref(45);
  const targetVolume = ref(350); // ml
  const isContinuous = ref(false);
  const isCustomVolume = ref(true);
  const customVolumeValue = ref(350);

  // Scald Safety Lock State
  const safetyToken = ref(null);
  const tokenExpiresAt = ref(0);
  const tokenRemainingSec = ref(0);
  let tokenCountdownTimer = null;

  const filterBars = computed(() => {
    if (ws.telemetry.filter_bars !== undefined) {
      return ws.telemetry.filter_bars;
    }
    const status = ws.telemetry.filter_status !== undefined ? ws.telemetry.filter_status : 0x14;
    if (status >= 0x14) return 4;
    if (status >= 0x10) return 3;
    if (status >= 0x0C) return 2;
    if (status >= 0x08) return 1;
    return 0;
  });

  const isFilterExpired = computed(() => {
    return filterBars.value === 0 || (ws.telemetry.filter_status !== undefined && ws.telemetry.filter_status < 0x08);
  });

  const inletPressureBar = computed(() => {
    if (ws.telemetry.static_pressure_bar !== undefined && ws.telemetry.static_pressure_bar > 0) {
      return ws.telemetry.static_pressure_bar;
    }
    return ws.telemetry.inlet_pressure_bar !== undefined ? ws.telemetry.inlet_pressure_bar : 2.45;
  });

  const dynamicPressureBar = computed(() => ws.telemetry.dynamic_pressure_bar || 0);
  const staticPressureBar = computed(() => ws.telemetry.static_pressure_bar || 0);
  const calibFactor = computed(() => ws.telemetry.calib_factor || 80);

  const totalDispensedLText = computed(() => {
    const liters = ws.telemetry.total_dispensed_l !== undefined
      ? ws.telemetry.total_dispensed_l
      : ((ws.telemetry.total_dispensed_ml || 0) / 1000);
    const num = typeof liters === 'number' ? liters : parseFloat(liters) || 0;
    return num.toFixed(1) + 'L';
  });

  // Local Simulation Timers
  let simFlowTimer = null;
  let simHeatingTimer = null;
  let simCooldownTimer = null;

  // Automatic hardware connection watcher:
  // When physical hardware WebSocket connects, automatically switch to live physical control!
  watch(
    () => ws.isConnected.value,
    (connected) => {
      if (connected) {
        // Physical ESP32 connected: automatically exit simulation and switch to live hardware
        if (!userManualSimOverride.value) {
          isForceSimulated.value = false;
        }
        clearSimTimers();
        watchdog.resetSevered();
        audioHaptics.playSuccess();
      } else {
        // Disconnected: if currently dispensing, DO NOT reset to STANDBY!
        // ESP32 autonomous controller continues to manage flow and keepalive in hardware.
        if (ws.telemetry.state !== 'DISPENSING' && ws.telemetry.state !== 'HEATING') {
          if (ws.telemetry.state === 'DISCONNECTED' || isSimulationMode.value) {
            ws.telemetry.state = 'STANDBY';
            ws.telemetry.current_temp = targetTemp.value;
          }
        }
      }
    },
    { immediate: true }
  );

  // Temperature & Volume Presets + Recipes + Scald Lock + NVS Profile Sync
  const ambientTemp = ref(28);
  const scaldLockEnabled = ref(localStorage.getItem('flow_touch_scald_lock_enabled') !== 'false');

  function setScaldLockEnabled(enabled) {
    scaldLockEnabled.value = Boolean(enabled);
    try { localStorage.setItem('flow_touch_scald_lock_enabled', scaldLockEnabled.value ? 'true' : 'false'); } catch (e) { }
    if (ws.isConnected?.value) {
      ws.send({ cmd: 'SET_SCALD_LOCK_ENABLED', enabled: scaldLockEnabled.value });
    }
    if (typeof fetch === 'function' && !isSimulationMode.value) {
      fetch('/api/safety/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: scaldLockEnabled.value })
      }).catch(() => { });
    }
    audioHaptics.playSuccess();
  }

  const defaultTempPresetsList = [
    { temp: 30, name: '常溫', desc: '純淨常溫水' },
    { temp: 45, name: '溫奶', desc: '45°C 專屬泡奶' },
    { temp: 60, name: '蜂蜜', desc: '60°C 養生花蜜' },
    { temp: 70, name: '泡茶', desc: '70°C 綠茶清香' },
    { temp: 85, name: '咖啡', desc: '85°C 手沖濾泡' },
    { temp: 95, name: '沸水', desc: '95°C 高溫熱飲' }
  ];

  const defaultVolumePresetsList = [
    { vol: 150, name: '漱飲杯' },
    { vol: 300, name: '馬克杯' },
    { vol: 500, name: '運動瓶' }
  ];

  const defaultRecipesList = [
    {
      id: 'pourover_coffee',
      name: '手沖咖啡悶蒸',
      icon: '☕',
      desc: '40ml悶蒸30秒+二段注水萃取 (總計250ml)',
      category: 'coffee',
      steps: [
        { type: 'DISPENSE', temp: 92, volume: 40, label: '第1段: 潤粉悶蒸注水 (40ml)' },
        { type: 'PAUSE', seconds: 30, label: '咖啡粉排氣悶蒸等待 (30s)' },
        { type: 'DISPENSE', temp: 92, volume: 120, label: '第2段: 中心螺旋主萃取 (120ml)' },
        { type: 'PAUSE', seconds: 10, label: '間歇靜置濾滴等待 (10s)' },
        { type: 'DISPENSE', temp: 92, volume: 90, label: '第3段: 尾段注水均勻平衡 (90ml)' }
      ]
    },
    {
      id: 'night_milk',
      name: '夜間精準泡奶',
      icon: '🍼',
      desc: '一鍵 50°C 180ml 滿杯自動斷水蜂鳴雙響提示',
      category: 'milk',
      steps: [{ type: 'DISPENSE', temp: 50, volume: 180, label: '50°C 專屬溫奶注水 (180ml)' }]
    }
  ];

  function loadJsonArrayStorage(key, expectedLen, fallbackList) {
    try {
      const s = localStorage.getItem(key);
      if (s) {
        const arr = JSON.parse(s);
        if (Array.isArray(arr) && (!expectedLen || arr.length === expectedLen) && arr.length > 0) return arr;
      }
    } catch (e) { }
    return JSON.parse(JSON.stringify(fallbackList));
  }

  const tempPresets = ref(loadJsonArrayStorage('flow_touch_custom_temp_presets', 6, defaultTempPresetsList));
  const volumePresets = ref(loadJsonArrayStorage('flow_touch_custom_volume_presets', 3, defaultVolumePresetsList));
  const defaultTempIndex = ref(Number(localStorage.getItem('flow_touch_default_temp_index') || 0));
  const defaultVolumeIndex = ref(Number(localStorage.getItem('flow_touch_default_vol_index') || 1));
  const recipes = ref(loadJsonArrayStorage('flow_touch_custom_recipes', 0, defaultRecipesList));

  const uiProfileRev = ref(Number(localStorage.getItem('flow_touch_ui_rev') || 0));
  const storageStatus = ref(null);
  const lastSyncAt = ref('');
  const profileSyncState = ref('idle');
  let isSyncingProfile = false;
  let isPushingProfile = false;

  function getProfileDefaults() {
    return {
      tempPresets: defaultTempPresetsList,
      volumePresets: defaultVolumePresetsList,
      defaultTempIndex: 0,
      defaultVolumeIndex: 1,
      recipes: defaultRecipesList
    };
  }

  function hasLocalCustomProfile() {
    try {
      return Boolean(
        localStorage.getItem('flow_touch_custom_temp_presets') ||
        localStorage.getItem('flow_touch_custom_volume_presets') ||
        localStorage.getItem('flow_touch_default_temp_index') ||
        localStorage.getItem('flow_touch_default_vol_index') ||
        localStorage.getItem('flow_touch_custom_recipes')
      );
    } catch (e) {
      return false;
    }
  }

  function collectCurrentUiProfile() {
    const codec = globalThis.FlowTouchBackup;
    const raw = {
      temp_presets: tempPresets.value,
      volume_presets: volumePresets.value,
      default_temp_index: defaultTempIndex.value,
      default_volume_index: defaultVolumeIndex.value,
      recipes: recipes.value
    };
    return codec ? codec.sanitizeUiProfile(raw, getProfileDefaults()) : raw;
  }

  function applyUiProfileObject(profileObj, newRev = uiProfileRev.value, applyDefaults = false) {
    const codec = globalThis.FlowTouchBackup;
    const clean = codec ? codec.sanitizeUiProfile(profileObj, getProfileDefaults()) : profileObj;
    if (!clean) return;
    tempPresets.value = clean.temp_presets;
    volumePresets.value = clean.volume_presets;
    defaultTempIndex.value = clean.default_temp_index;
    defaultVolumeIndex.value = clean.default_volume_index;
    recipes.value = clean.recipes;
    try {
      localStorage.setItem('flow_touch_custom_temp_presets', JSON.stringify(clean.temp_presets));
      localStorage.setItem('flow_touch_custom_volume_presets', JSON.stringify(clean.volume_presets));
      localStorage.setItem('flow_touch_default_temp_index', String(clean.default_temp_index));
      localStorage.setItem('flow_touch_default_vol_index', String(clean.default_volume_index));
      localStorage.setItem('flow_touch_custom_recipes', JSON.stringify(clean.recipes));
      if (Number.isFinite(Number(newRev))) {
        uiProfileRev.value = Number(newRev);
        localStorage.setItem('flow_touch_ui_rev', String(uiProfileRev.value));
      }
    } catch (e) { }
    if (applyDefaults && !isDispensing.value) {
      if (clean.temp_presets[clean.default_temp_index]) targetTemp.value = clean.temp_presets[clean.default_temp_index].temp;
      if (clean.volume_presets[clean.default_volume_index]) {
        targetVolume.value = clean.volume_presets[clean.default_volume_index].vol;
        isContinuous.value = false;
        isCustomVolume.value = false;
      }
    }
    lastSyncAt.value = new Date().toLocaleTimeString();
  }

  async function fetchStorageStatus() {
    if (isSimulationMode.value || typeof fetch !== 'function') return null;
    try {
      const res = await fetch('/api/storage/status');
      if (res.ok) {
        const data = await res.json();
        storageStatus.value = data;
        return data;
      }
    } catch (e) { }
    return null;
  }

  async function pushUiProfileToGateway(options = {}) {
    if (isSimulationMode.value || typeof fetch !== 'function') return { ok: false, skipped: true };
    isPushingProfile = true;
    profileSyncState.value = 'syncing';
    try {
      const bodyPayload = options.reset ? { reset: true } : { profile: collectCurrentUiProfile() };
      const res = await fetch('/api/profile/ui', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload)
      });
      if (!res.ok) {
        profileSyncState.value = 'error';
        return { ok: false, status: res.status };
      }
      const data = await res.json();
      if (data.ui_rev !== undefined) {
        uiProfileRev.value = Number(data.ui_rev) || 0;
        try { localStorage.setItem('flow_touch_ui_rev', String(uiProfileRev.value)); } catch (e) { }
      }
      profileSyncState.value = 'synced';
      lastSyncAt.value = new Date().toLocaleTimeString();
      fetchStorageStatus().catch(() => { });
      return { ok: true, ...data };
    } catch (e) {
      profileSyncState.value = 'error';
      return { ok: false, error: e.message };
    } finally {
      isPushingProfile = false;
    }
  }

  async function syncUiProfileFromGateway({ pushLocalIfServerEmpty = false, applyDefaults = false } = {}) {
    if (isSimulationMode.value || isSyncingProfile || typeof fetch !== 'function') return { ok: false, skipped: true };
    isSyncingProfile = true;
    profileSyncState.value = 'syncing';
    try {
      const res = await fetch('/api/profile/ui');
      if (!res.ok) {
        profileSyncState.value = 'error';
        return { ok: false, status: res.status };
      }
      const data = await res.json();
      if (data.has_custom_profile && data.profile) {
        applyUiProfileObject(data.profile, Number(data.ui_rev) || 0, applyDefaults);
        profileSyncState.value = 'synced';
        await fetchStorageStatus();
        return { ok: true, action: 'pulled', ui_rev: uiProfileRev.value };
      }
      if (pushLocalIfServerEmpty && hasLocalCustomProfile()) {
        const pushed = await pushUiProfileToGateway();
        return { ok: Boolean(pushed.ok), action: 'migrated_local_to_nvs', ui_rev: uiProfileRev.value };
      }
      if (data.ui_rev !== undefined) {
        uiProfileRev.value = Number(data.ui_rev) || 0;
        try { localStorage.setItem('flow_touch_ui_rev', String(uiProfileRev.value)); } catch (e) { }
      }
      profileSyncState.value = 'synced';
      lastSyncAt.value = new Date().toLocaleTimeString();
      await fetchStorageStatus();
      return { ok: true, action: 'server_default', ui_rev: uiProfileRev.value };
    } catch (e) {
      profileSyncState.value = 'error';
      return { ok: false, error: e.message };
    } finally {
      isSyncingProfile = false;
    }
  }

  function saveCustomPresets(newTemps, newVols, newDefTempIdx, newDefVolIdx) {
    tempPresets.value = newTemps;
    volumePresets.value = newVols;
    defaultTempIndex.value = newDefTempIdx;
    defaultVolumeIndex.value = newDefVolIdx;
    try {
      localStorage.setItem('flow_touch_custom_temp_presets', JSON.stringify(newTemps));
      localStorage.setItem('flow_touch_custom_volume_presets', JSON.stringify(newVols));
      localStorage.setItem('flow_touch_default_temp_index', String(newDefTempIdx));
      localStorage.setItem('flow_touch_default_vol_index', String(newDefVolIdx));
    } catch (e) { }
    pushUiProfileToGateway().catch(() => { });
    audioHaptics.playSuccess();
  }

  function resetCustomPresets() {
    tempPresets.value = JSON.parse(JSON.stringify(defaultTempPresetsList));
    volumePresets.value = JSON.parse(JSON.stringify(defaultVolumePresetsList));
    defaultTempIndex.value = 0;
    defaultVolumeIndex.value = 1;
    try {
      localStorage.removeItem('flow_touch_custom_temp_presets');
      localStorage.removeItem('flow_touch_custom_volume_presets');
      localStorage.removeItem('flow_touch_default_temp_index');
      localStorage.removeItem('flow_touch_default_vol_index');
    } catch (e) { }
    pushUiProfileToGateway({ reset: !hasLocalCustomProfile() }).catch(() => { });
    audioHaptics.playSuccess();
  }

  function saveRecipe(rec) {
    const list = [...recipes.value];
    const idx = list.findIndex(r => r.id === rec.id);
    if (idx >= 0) list[idx] = rec;
    else list.push(rec);
    recipes.value = list;
    try { localStorage.setItem('flow_touch_custom_recipes', JSON.stringify(list)); } catch (e) { }
    pushUiProfileToGateway().catch(() => { });
    audioHaptics.playSuccess();
  }

  function deleteRecipe(recId) {
    recipes.value = recipes.value.filter(r => r.id !== recId);
    try { localStorage.setItem('flow_touch_custom_recipes', JSON.stringify(recipes.value)); } catch (e) { }
    pushUiProfileToGateway().catch(() => { });
    audioHaptics.playClick();
  }

  function resetRecipesToDefault() {
    recipes.value = JSON.parse(JSON.stringify(defaultRecipesList));
    try { localStorage.removeItem('flow_touch_custom_recipes'); } catch (e) { }
    pushUiProfileToGateway({ reset: !hasLocalCustomProfile() }).catch(() => { });
    audioHaptics.playSuccess();
  }

  async function exportBackupConfig({ includeWifiPass = false } = {}) {
    const codec = globalThis.FlowTouchBackup;
    if (!codec) return { ok: false, error: 'Backup codec not loaded' };
    let hardwareExport = null;
    if (!isSimulationMode.value && typeof fetch === 'function') {
      const res = await fetch(`/api/config/export?include_wifi_pass=${includeWifiPass ? '1' : '0'}`);
      if (!res.ok) return { ok: false, error: `讀取硬體設定失敗 (HTTP ${res.status})` };
      hardwareExport = await res.json();
    } else {
      hardwareExport = {
        wifi_password_included: false,
        device: {
          total_dispensed_ml: ws.telemetry.total_dispensed_ml || 0,
          scald_lock_enabled: scaldLockEnabled.value,
          rgb_enabled: true,
          calib_factor: calibFactor.value
        }
      };
    }
    const clientPrefs = {
      dashboard_style: dashboardStyle.value,
      sound_mode: soundMode.value,
      voice_detail: voiceDetail.value,
      quiet_hours_enabled: quietHoursEnabled.value,
      quiet_start_hour: quietStartHour.value,
      quiet_end_hour: quietEndHour.value,
      safety_agreement_accepted: localStorage.getItem('flow_touch_safety_agreement_accepted') === 'true'
    };
    const doc = codec.buildBackupDocument({
      hardwareExport,
      uiProfile: collectCurrentUiProfile(),
      clientPrefs,
      includeWifiPass,
      appVersion: '1.6.7',
      defaults: getProfileDefaults()
    });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
    return { ok: true, filename: `flowtouch_backup_${stamp}.json`, document: doc, jsonText: JSON.stringify(doc, null, 2) };
  }

  function parseBackupPreview(rawText) {
    const codec = globalThis.FlowTouchBackup;
    if (!codec) return { ok: false, error: 'Backup codec not loaded' };
    return codec.parseAndValidateBackup(rawText, getProfileDefaults());
  }

  async function importBackupConfig(rawInput, options = {}) {
    const codec = globalThis.FlowTouchBackup;
    if (!codec) return { ok: false, error: 'Backup codec not loaded' };
    const opts = {
      restore_presets_recipes: options.restore_presets_recipes !== false,
      restore_client_prefs: options.restore_client_prefs !== false,
      restore_device_prefs: options.restore_device_prefs !== false,
      restore_filter_total: Boolean(options.restore_filter_total),
      restore_wifi: Boolean(options.restore_wifi)
    };
    const parsed = codec.parseAndValidateBackup(rawInput, getProfileDefaults());
    if (!parsed.ok) return parsed;
    const { device, ui_profile, client_prefs } = parsed.normalized;
    const restoredLocal = [];
    if (opts.restore_presets_recipes && ui_profile) {
      applyUiProfileObject(ui_profile, uiProfileRev.value, true);
      restoredLocal.push('presets_recipes');
    }
    if (opts.restore_client_prefs && client_prefs) {
      setDashboardStyle(client_prefs.dashboard_style);
      setSoundMode(client_prefs.sound_mode);
      setVoiceDetail(client_prefs.voice_detail);
      setQuietHours(client_prefs.quiet_hours_enabled, client_prefs.quiet_start_hour, client_prefs.quiet_end_hour);
      restoredLocal.push('client_prefs');
    }
    if (opts.restore_device_prefs && device) {
      scaldLockEnabled.value = Boolean(device.scald_lock_enabled);
      try { localStorage.setItem('flow_touch_scald_lock_enabled', scaldLockEnabled.value ? 'true' : 'false'); } catch (e) { }
      restoredLocal.push('device_prefs');
    }
    if (!isSimulationMode.value && typeof fetch === 'function') {
      const res = await fetch('/api/config/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schema_version: 1, options: opts, device, ui_profile })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data.message || `硬體匯入失敗 (HTTP ${res.status})` };
      if (data.ui_rev !== undefined) {
        uiProfileRev.value = Number(data.ui_rev) || 0;
        try { localStorage.setItem('flow_touch_ui_rev', String(uiProfileRev.value)); } catch (e) { }
      }
      await fetchStorageStatus();
      audioHaptics.playSuccess();
      return {
        ok: true,
        online: true,
        restored: Array.from(new Set([...(data.restored || []), ...restoredLocal])),
        wifiReconnecting: Boolean(data.wifi_reconnecting),
        summary: parsed.summary
      };
    }
    if (opts.restore_filter_total && device) {
      ws.telemetry.total_dispensed_ml = device.total_dispensed_ml;
      ws.telemetry.total_dispensed_l = Math.round((device.total_dispensed_ml / 1000) * 10) / 10;
      restoredLocal.push('total_dispensed_ml');
    }
    audioHaptics.playSuccess();
    return { ok: true, online: false, restored: restoredLocal, wifiReconnecting: false, summary: parsed.summary };
  }

  // --- Verified Cryptographic OTA Control (Stage 2) ---
  const otaStatus = ref(
    (typeof window !== 'undefined' && window.FlowTouchOta)
      ? window.FlowTouchOta.normalizeOtaStatus({})
      : { phase: 'IDLE', channel: 'stable', progress: 0, busy: false, current_version: '1.6.9', psram_ok: false, candidate: null }
  );

  async function fetchOtaStatus() {
    if (isSimulationMode.value || typeof fetch !== 'function') return otaStatus.value;
    try {
      const res = await fetch('/api/ota/status', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const norm = window.FlowTouchOta ? window.FlowTouchOta.normalizeOtaStatus(data) : data;
        otaStatus.value = norm;
        return norm;
      }
    } catch (e) { }
    return otaStatus.value;
  }

  async function checkOtaUpdates(channel = 'stable') {
    if (isSimulationMode.value || typeof fetch !== 'function') {
      return { ok: false, error: '目前為離線模擬模式，請連線家用 Wi-Fi 與實體閘道後再檢查官方更新。' };
    }
    try {
      const res = await fetch('/api/ota/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: channel === 'beta' ? 'beta' : 'stable' })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data.message || `檢查更新請求遭拒 (HTTP ${res.status})` };
      }
      await fetchOtaStatus();
      return { ok: true, ...data };
    } catch (e) {
      return { ok: false, error: e.message || '網路連線失敗' };
    }
  }

  async function startVerifiedOtaInstall(expectedTag, confirmed = false) {
    if (isSimulationMode.value || typeof fetch !== 'function') {
      return { ok: false, error: '離線模擬模式無法執行燒錄。' };
    }
    try {
      const res = await fetch('/api/ota/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: Boolean(confirmed), expected_tag: String(expectedTag || '') })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data.message || `無法啟動 OTA 寫入 (HTTP ${res.status})` };
      }
      await fetchOtaStatus();
      return { ok: true, ...data };
    } catch (e) {
      return { ok: false, error: e.message || 'OTA 啟動請求失敗' };
    }
  }

  watch(
    () => ws.isConnected.value,
    (connected) => {
      if (connected) {
        syncUiProfileFromGateway({ pushLocalIfServerEmpty: true, applyDefaults: true }).catch(() => { });
      }
    }
  );

  watch(
    () => ws.telemetry.ui_rev,
    (nextRev) => {
      if (!isSimulationMode.value && nextRev > 0 && nextRev !== uiProfileRev.value && !isPushingProfile) {
        syncUiProfileFromGateway({ pushLocalIfServerEmpty: false, applyDefaults: false }).catch(() => { });
      }
    }
  );

  // Check if Scald Lock is currently engaged
  const isHighTemp = computed(() => targetTemp.value >= 70);
  const isLocked = computed(() => {
    if (!scaldLockEnabled.value) return false;
    if (!isHighTemp.value) return false;
    return !safetyToken.value || Date.now() > tokenExpiresAt.value;
  });

  // Dynamic Theme Color based on temperature
  const themeColor = computed(() => {
    const t = isDispensing.value ? ws.telemetry.current_temp : targetTemp.value;
    if (t < 50) return '#00E5FF'; // Ice Cyan
    if (t < 70) return '#FFB300'; // Amber Warm Gold
    return '#FF3D57';             // Lava Scarlet Crimson
  });

  const themeGlowClass = computed(() => {
    const t = isDispensing.value ? ws.telemetry.current_temp : targetTemp.value;
    if (t < 50) return 'shadow-[0_0_50px_rgba(0,229,255,0.35)] border-[#00E5FF]/40 text-[#00E5FF]';
    if (t < 70) return 'shadow-[0_0_50px_rgba(255,179,0,0.35)] border-[#FFB300]/40 text-[#FFB300]';
    return 'shadow-[0_0_60px_rgba(255,61,87,0.45)] border-[#FF3D57]/50 text-[#FF3D57]';
  });

  // System States
  const isDispensing = computed(() => ws.telemetry.state === 'DISPENSING' || ws.telemetry.state === 'HEATING');
  const isHeating = computed(() => ws.telemetry.state === 'HEATING');
  const isOemDispensing = computed(() => Boolean(ws.telemetry.oem_dispensing));

  // Watchdog integration (passes simulation check so offline simulation does NOT trigger red severed modal)
  const watchdog = useWatchdog(
    (sessionId) => ws.sendHeartbeat(sessionId),
    (reason) => triggerEmergencyStop(reason),
    () => isSimulationMode.value
  );

  // Track last beeped error code to ensure true edge-triggered single alert
  let lastBeepedErrorCode = 0;
  let lastPeakDispensedMl = 0;
  let lastUserStopAt = 0;
  let doneSpokenForSession = false;
  let filterExpiredAnnounced = false;

  watch(
    () => ws.telemetry.dispensed_ml,
    (ml) => {
      if (isDispensing.value && typeof ml === 'number' && ml > lastPeakDispensedMl) {
        lastPeakDispensedMl = ml;
      }
    }
  );

  watch(
    () => ws.telemetry.state,
    (nextState, prevState) => {
      if (nextState === 'HEATING' && prevState !== 'HEATING') {
        lastPeakDispensedMl = 0;
        doneSpokenForSession = false;
        const volText = isContinuous.value ? '連續出水' : `${targetVolume.value} 毫升`;
        audioHaptics.speakEvent('heating', { ttsText: `高溫加熱中，${targetTemp.value} 度，${volText}，請稍候` });
      } else if (nextState === 'DISPENSING' && prevState !== 'DISPENSING') {
        if (prevState !== 'HEATING') {
          lastPeakDispensedMl = 0;
          doneSpokenForSession = false;
        }
        const volText = isContinuous.value ? '連續出水' : `${targetVolume.value} 毫升`;
        audioHaptics.speakEvent('start', { ttsText: `開始出水，${targetTemp.value} 度，${volText}` });
      } else if ((prevState === 'DISPENSING' || prevState === 'HEATING') && (nextState === 'STOPPED' || nextState === 'STANDBY')) {
        if ((ws.telemetry.error_code || 0) !== 10 && (Date.now() - lastUserStopAt > 3500) && !doneSpokenForSession) {
          const finalMl = Math.max(lastPeakDispensedMl, ws.telemetry.dispensed_ml || 0);
          if (finalMl > 0) {
            doneSpokenForSession = true;
            audioHaptics.speakEvent('done', { ttsText: `出水完成，共 ${finalMl} 毫升` });
          }
        }
      }
    }
  );

  // Notify watchdog whenever real telemetry arrives
  ws.onTelemetry((data) => {
    if (data && (data.ambient_temp_c || data.ambient_temp)) {
      const t = data.ambient_temp_c || data.ambient_temp;
      ambientTemp.value = t;
      if (targetTemp.value <= 30 && !isDispensing.value) {
        targetTemp.value = t;
        if (ws.telemetry.state === 'STANDBY') {
          ws.telemetry.current_temp = t;
        }
      }
    }
    if (data && data.scald_lock_enabled !== undefined) {
      scaldLockEnabled.value = !!data.scald_lock_enabled;
      try { localStorage.setItem('flow_touch_scald_lock_enabled', scaldLockEnabled.value ? 'true' : 'false'); } catch (e) { }
    }
    const currentCode = (data && data.error_code !== undefined) ? Number(data.error_code) : 0;
    if (currentCode === 10 && lastBeepedErrorCode !== 10) {
      audioHaptics.playTwoBeepsWarning();
      setTimeout(() => {
        audioHaptics.speakEvent('err_no_resp', { ttsText: '主機未回應，請檢查電源或距離' });
      }, 420);
      lastBeepedErrorCode = 10;
    } else if (currentCode !== 10) {
      lastBeepedErrorCode = currentCode;
    }
    if (!filterExpiredAnnounced && isFilterExpired.value) {
      filterExpiredAnnounced = true;
      setTimeout(() => {
        audioHaptics.speakEvent('filter_expired', { ttsText: '濾芯壽命已到，請更換濾芯' });
      }, 700);
    }
    watchdog.notifyAck();
  });

  // Grant temporary 5-second scald safety authorization
  function grantScaldAuthorization(opts = {}) {
    audioHaptics.hapticUnlockSuccess();
    audioHaptics.playSuccess();
    if (!opts.silentVoice) {
      audioHaptics.speakEvent('unlocked', { ttsText: '高溫已解鎖' });
    }

    safetyToken.value = 'safe_confirmed_token_' + Date.now();
    tokenExpiresAt.value = Date.now() + 5000;
    tokenRemainingSec.value = 5;

    if (tokenCountdownTimer) clearInterval(tokenCountdownTimer);
    tokenCountdownTimer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((tokenExpiresAt.value - Date.now()) / 1000));
      tokenRemainingSec.value = remaining;
      if (remaining <= 0) {
        clearInterval(tokenCountdownTimer);
        tokenCountdownTimer = null;
        safetyToken.value = null;
      }
    }, 200);
  }

  function wakeUpHost() {
    if (ws.isConnected.value) {
      ws.send({ cmd: 'WAKEUP' });
    }
  }

  function setPresetTemp(temp) {
    if (isDispensing.value) return;
    // 【全溫層即時喚醒】：切換任何水溫時立即向水機發射 WAKEUP 獲取最新狀態並喚醒待命水機
    wakeUpHost();
    if (temp <= 30) {
      targetTemp.value = (ambientTemp.value > 0) ? ambientTemp.value : 30;
    } else {
      targetTemp.value = temp;
    }
    if (isSimulationMode.value && ws.telemetry.state === 'STANDBY') {
      ws.telemetry.current_temp = targetTemp.value;
    }
    audioHaptics.hapticTick();
    audioHaptics.playClick();
  }

  function setPresetVolume(vol) {
    if (isDispensing.value) return;
    if (vol === 'CONTINUOUS') {
      isContinuous.value = true;
      isCustomVolume.value = false;
    } else if (vol === 'CUSTOM') {
      isCustomVolume.value = true;
      isContinuous.value = false;
      targetVolume.value = customVolumeValue.value;
    } else {
      isContinuous.value = false;
      isCustomVolume.value = false;
      targetVolume.value = vol;
    }
    audioHaptics.hapticTick();
    audioHaptics.playClick();
  }

  function updateCustomVolume(val) {
    if (isDispensing.value) return;
    const num = Number(val);
    if (isNaN(num)) return;
    const clamped = Math.max(50, Math.min(9999, Math.round(num)));
    customVolumeValue.value = clamped;
    targetVolume.value = clamped;
    isCustomVolume.value = true;
    isContinuous.value = false;
    audioHaptics.hapticTick();
  }

  // --- Offline Flow Simulation Engine ---
  function startOfflineSimulation() {
    clearSimTimers();
    ws.telemetry.dispensed_ml = 0;
    ws.telemetry.target_ml = isContinuous.value ? 9999 : targetVolume.value;
    ws.telemetry.watchdog_ttl_ms = 1000;
    ws.telemetry.rf_link_quality = 5;

    if (targetTemp.value > 60) {
      ws.telemetry.state = 'HEATING';
      ws.telemetry.current_temp = Math.max(28, targetTemp.value - 12);

      simHeatingTimer = setTimeout(() => {
        ws.telemetry.state = 'DISPENSING';
        startFlowAccumulation();
      }, 1200);
    } else {
      ws.telemetry.state = 'DISPENSING';
      ws.telemetry.current_temp = targetTemp.value;
      startFlowAccumulation();
    }
  }

  function startFlowAccumulation() {
    const flowStepMl = 1.85; // approx 18.5 ml/sec at 100ms interval
    simFlowTimer = setInterval(() => {
      if (ws.telemetry.state !== 'DISPENSING') return;

      ws.telemetry.dispensed_ml += Math.round(flowStepMl);

      // Smoothly bring temperature to target
      if (ws.telemetry.current_temp < targetTemp.value) {
        ws.telemetry.current_temp++;
      } else if (ws.telemetry.current_temp > targetTemp.value) {
        ws.telemetry.current_temp--;
      }

      // Keep watchdog simulated alive
      ws.telemetry.watchdog_ttl_ms = 900 + Math.floor(Math.random() * 100);

      // Check target volume shutoff
      if (!isContinuous.value && ws.telemetry.dispensed_ml >= targetVolume.value) {
        ws.telemetry.dispensed_ml = targetVolume.value;
        finishSimulation('TARGET_VOLUME_REACHED');
      }
    }, 100);
  }

  function finishSimulation(reason) {
    clearSimTimers();
    audioHaptics.playSuccess();
    audioHaptics.hapticConfirm();
    ws.telemetry.state = 'STOPPED';

    simCooldownTimer = setTimeout(() => {
      ws.telemetry.state = 'STANDBY';
    }, 2200);
  }

  function clearSimTimers() {
    if (simFlowTimer) { clearInterval(simFlowTimer); simFlowTimer = null; }
    if (simHeatingTimer) { clearTimeout(simHeatingTimer); simHeatingTimer = null; }
    if (simCooldownTimer) { clearTimeout(simCooldownTimer); simCooldownTimer = null; }
  }

  let dispenseStartTimeMs = 0;

  // Trigger Dispense
  function triggerDispense() {
    if (isDispensing.value || isOemDispensing.value) return;
    dispenseStartTimeMs = Date.now();

    if (isLocked.value) {
      audioHaptics.hapticEmergency();
      audioHaptics.playEmergency();
      return false;
    }

    audioHaptics.hapticConfirm();
    if (targetTemp.value > 60) {
      audioHaptics.playWarmUp();
    } else {
      audioHaptics.playClick();
    }

    // 1. In Simulation Mode: Run smooth simulated flow
    if (isSimulationMode.value) {
      startOfflineSimulation();
    } else {
      // 2. In Production Hardware Mode: Arm Watchdog and send real WS command
      ws.telemetry.dispensed_ml = 0;
      ws.telemetry.target_ml = isContinuous.value ? 0 : targetVolume.value;
      const sessionId = Date.now();
      watchdog.start(sessionId);

      const token = safetyToken.value || 'safe_confirmed_token';
      ws.sendDispense(
        targetTemp.value,
        isContinuous.value ? 9999 : targetVolume.value,
        isContinuous.value,
        token
      );
    }

    // Consume single-use token or clear
    safetyToken.value = null;
    if (tokenCountdownTimer) {
      clearInterval(tokenCountdownTimer);
      tokenCountdownTimer = null;
    }

    return true;
  }

  const showDoubleTapHint = ref(false);
  let doubleTapHintTimer = null;
  let lastFullscreenTapMs = 0;
  let wakingUpImmunityUntilMs = 0;

  // Trigger Emergency Stop
  function triggerEmergencyStop(reason = 'USER_CLICK') {
    lastUserStopAt = Date.now();
    showDoubleTapHint.value = false;
    if (doubleTapHintTimer) {
      clearTimeout(doubleTapHintTimer);
      doubleTapHintTimer = null;
    }
    lastFullscreenTapMs = 0;
    if (isSimulationMode.value) {
      clearSimTimers();
      audioHaptics.hapticEmergency();
      audioHaptics.playEmergency();
      audioHaptics.speakEvent('stopped', { ttsText: '已停止出水' });
      ws.telemetry.state = 'STOPPED';
      simCooldownTimer = setTimeout(() => {
        ws.telemetry.state = 'STANDBY';
      }, 2000);
    } else {
      watchdog.stop();
      audioHaptics.hapticEmergency();
      audioHaptics.playEmergency();
      audioHaptics.speakEvent('stopped', { ttsText: '已停止出水' });
      ws.sendStop(reason);
    }
  }

  // Fullscreen Tap to Stop Handler (Fully Disabled - dedicated STOP button only)
  function handleFullscreenTap(event) {
    // 完全停用全螢幕拍碰停水機制，出水關閉 100% 專注由實體紅色 STOP 按鈕接管
    // 杜絕手持誤觸、螢幕休眠變暗、指紋解鎖或雙擊喚醒穿透導致非預期停水
    return;
  }

  // --- Engineering Mode Operations ---
  function sendPairingSequence(sequenceType) {
    const seq = sequenceType === '67' ? '67676767' : '44444444';
    const expectedBeep = sequenceType === '67' ? '07' : '02';
    audioHaptics.playBeep(2200, 0.08);

    if (!isSimulationMode.value) {
      ws.sendEngineeringCmd('PAIRING', { sequence: seq, expected_ack: expectedBeep });
    }

    return Promise.resolve({ success: true, ack: expectedBeep });
  }

  function resetFilterCapacity(capacityGal = 800) {
    audioHaptics.playClick();
    const cap = parseInt(capacityGal) || 800;
    if (!isSimulationMode.value) {
      ws.sendEngineeringCmd('FILTER_RESET', { sequence: '22222222', capacity_gal: cap });
    }
    return new Promise(resolve => {
      // 依主機實測 1551ms 寫入 EEPROM 時序，等待 1.6 秒讓 ESP32 接收 ACK 並完成回寫
      setTimeout(() => {
        ws.telemetry.total_dispensed_ml = 0;
        ws.telemetry.total_dispensed_l = 0.0;
        ws.telemetry.filter_bars = cap >= 800 ? 4 : 2;
        ws.telemetry.filter_status = cap >= 800 ? 0x14 : 0x0C;
        if (ws.telemetry.error_code === 5) ws.telemetry.error_code = 0;
        // 原廠遙控面板蜂鳴器發出清脆確認短嗶聲 (100% 吻合 VOCA R2 官方影片與實測)
        audioHaptics.playBeep(2200, 0.18);
        setTimeout(() => audioHaptics.playSuccess(), 80);
        resolve({ success: true, capacity: cap });
      }, 1600);
    });
  }

  function resetFilterTo800Gal() {
    return resetFilterCapacity(800);
  }

  function startSelfCalibration() {
    audioHaptics.playClick();
    if (!isSimulationMode.value) {
      ws.sendEngineeringCmd('CALIBRATION', { sequence: '88888888' });
    }
    return Promise.resolve({ success: true });
  }

  function startHotWaterTestFlow() {
    audioHaptics.playWarmUp();
    if (!isSimulationMode.value) {
      ws.sendEngineeringCmd('HOT_WATER_TEST', { sequence: '33333333', temp: 60, volume: 100 });
    }
    return Promise.resolve({ success: true, temp: 60, volume: 100 });
  }

  function queryPressure() {
    audioHaptics.playClick();
    if (!isSimulationMode.value) {
      ws.sendEngineeringCmd('QUERY_PRESSURE', { sequence: '54545454' });
    }
  }

  function saveCalibFactor(val) {
    const factorNum = Math.max(25, Math.min(95, Number(val)));
    ws.telemetry.calib_factor = factorNum;
    audioHaptics.playSuccess();
    if (!isSimulationMode.value) {
      ws.sendEngineeringCmd('SET_CALIB_FACTOR', { factor: factorNum });
    }
  }

  function setErrorCode(code) {
    const num = Number(code);
    ws.telemetry.error_code = num;
    if (!isSimulationMode.value) {
      if (num === 0) {
        ws.send({ cmd: 'CLEAR_ERROR' });
      } else {
        ws.send({ cmd: 'SET_ERROR_CODE', error_code: num });
      }
    }
    if (num === 0) {
      audioHaptics.playSuccess();
    } else {
      audioHaptics.playEmergency();
    }
  }

  return {
    ws,
    telemetry: ws.telemetry,
    watchdog,
    DASHBOARD_STYLES,
    dashboardStyle,
    setDashboardStyle,
    soundMode,
    setSoundMode,
    cycleSoundMode,
    voiceDetail,
    setVoiceDetail,
    quietHoursEnabled,
    quietStartHour,
    quietEndHour,
    setQuietHours,
    testVoice,
    isSimulationMode,
    isForceSimulated,
    toggleSimulationMode,
    enableSimulationMode,
    ambientTemp,
    targetTemp,
    targetVolume,
    isContinuous,
    isCustomVolume,
    customVolumeValue,
    updateCustomVolume,
    filterBars,
    isFilterExpired,
    inletPressureBar,
    dynamicPressureBar,
    staticPressureBar,
    calibFactor,
    totalDispensedLText,
    isHighTemp,
    isLocked,
    scaldLockEnabled,
    setScaldLockEnabled,
    tokenRemainingSec,
    tempPresets,
    volumePresets,
    defaultTempIndex,
    defaultVolumeIndex,
    saveCustomPresets,
    resetCustomPresets,
    recipes,
    saveRecipe,
    deleteRecipe,
    resetRecipesToDefault,
    uiProfileRev,
    storageStatus,
    lastSyncAt,
    profileSyncState,
    fetchStorageStatus,
    syncUiProfileFromGateway,
    pushUiProfileToGateway,
    exportBackupConfig,
    parseBackupPreview,
    importBackupConfig,
    otaStatus,
    fetchOtaStatus,
    checkOtaUpdates,
    startVerifiedOtaInstall,
    themeColor,
    themeGlowClass,
    isDispensing,
    isHeating,
    isOemDispensing,
    showDoubleTapHint,
    grantScaldAuthorization,
    wakeUpHost,
    setPresetTemp,
    setPresetVolume,
    triggerDispense,
    triggerEmergencyStop,
    handleFullscreenTap,
    sendPairingSequence,
    resetFilterCapacity,
    resetFilterTo800Gal,
    startSelfCalibration,
    startHotWaterTestFlow,
    queryPressure,
    saveCalibFactor,
    setErrorCode
  };
}
