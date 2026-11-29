/*
 * Flow Touch - Profile Sync & Backup/Restore Codec (UMD: Browser Global + Node/CommonJS)
 * Copyright (C) 2026 SHIBURG WORKS. All Rights Reserved.
 * Open-Source License: MIT
 */
(function (root, factory) {
  const exported = factory();
  root.FlowTouchBackup = exported;
  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BACKUP_SCHEMA = 'voca_flow_touch_backup';
  const BACKUP_SCHEMA_VERSION = 1;
  const VALID_STYLES = ['classic', 'express', 'senior', 'chrono', 'barista', 'thumb'];
  const VALID_SOUND_MODES = ['voice', 'sfx', 'mute'];

  function clampInt(val, min, max, fallback) {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, Math.round(num)));
  }

  function trimText(val, maxLen, fallback) {
    if (typeof val !== 'string') return fallback;
    const s = val.trim();
    return s.length > maxLen ? s.slice(0, maxLen) : s;
  }

  /**
   * Compute deterministic FNV-1a 32-bit checksum over canonical JSON keys.
   * Works reliably over HTTP LAN URLs and file:/// without requiring HTTPS crypto.subtle.
   */
  function canonicalize(value) {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return '[' + value.map(canonicalize).join(',') + ']';
    }
    const keys = Object.keys(value).filter((k) => k !== 'checksum').sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
  }

  function computeChecksum(payload) {
    const str = canonicalize(payload);
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return 'fnv1a:' + hash.toString(16).padStart(8, '0');
  }

  function sanitizeUiProfile(raw, defaults = {}) {
    const defTemps = Array.isArray(defaults.tempPresets) && defaults.tempPresets.length === 6
      ? defaults.tempPresets
      : [
          { temp: 30, name: '常溫', desc: '純淨常溫水' },
          { temp: 45, name: '溫奶', desc: '45°C 專屬泡奶' },
          { temp: 60, name: '蜂蜜', desc: '60°C 養生花蜜' },
          { temp: 70, name: '泡茶', desc: '70°C 綠茶清香' },
          { temp: 85, name: '咖啡', desc: '85°C 手沖濾泡' },
          { temp: 95, name: '沸水', desc: '95°C 高溫熱飲' }
        ];
    const defVols = Array.isArray(defaults.volumePresets) && defaults.volumePresets.length === 3
      ? defaults.volumePresets
      : [
          { vol: 150, name: '漱飲杯' },
          { vol: 300, name: '馬克杯' },
          { vol: 500, name: '運動瓶' }
        ];
    const defRecipes = Array.isArray(defaults.recipes) ? defaults.recipes : [];

    const src = raw && typeof raw === 'object' ? raw : {};
    const inTemps = Array.isArray(src.temp_presets) ? src.temp_presets : [];
    const inVols = Array.isArray(src.volume_presets) ? src.volume_presets : [];

    const temp_presets = defTemps.map((fallback, idx) => {
      const item = inTemps[idx] && typeof inTemps[idx] === 'object' ? inTemps[idx] : {};
      return {
        temp: clampInt(item.temp, 25, 98, fallback.temp),
        name: trimText(item.name, 16, fallback.name) || fallback.name,
        desc: trimText(item.desc, 32, fallback.desc) || fallback.desc
      };
    });

    const volume_presets = defVols.map((fallback, idx) => {
      const item = inVols[idx] && typeof inVols[idx] === 'object' ? inVols[idx] : {};
      return {
        vol: clampInt(item.vol, 50, 9999, fallback.vol),
        name: trimText(item.name, 16, fallback.name) || fallback.name
      };
    });

    const default_temp_index = clampInt(src.default_temp_index, 0, 5, clampInt(defaults.defaultTempIndex, 0, 5, 0));
    const default_volume_index = clampInt(src.default_volume_index, 0, 2, clampInt(defaults.defaultVolumeIndex, 0, 2, 1));

    const inRecipes = Array.isArray(src.recipes) ? src.recipes : defRecipes;
    const recipes = [];
    for (let i = 0; i < inRecipes.length && recipes.length < 12; i++) {
      const r = inRecipes[i];
      if (!r || typeof r !== 'object' || !Array.isArray(r.steps) || r.steps.length === 0) continue;
      const steps = [];
      for (let j = 0; j < r.steps.length && steps.length < 8; j++) {
        const s = r.steps[j];
        if (!s || typeof s !== 'object') continue;
        const label = trimText(s.label !== undefined ? s.label : s.note, 36, '');
        if (s.type === 'PAUSE') {
          const stepObj = { type: 'PAUSE', seconds: clampInt(s.seconds, 1, 180, 10) };
          if (label) stepObj.label = label;
          steps.push(stepObj);
        } else {
          const stepObj = {
            type: 'DISPENSE',
            temp: clampInt(s.temp, 25, 98, 85),
            volume: clampInt(s.volume, 10, 9999, 150)
          };
          if (label) stepObj.label = label;
          steps.push(stepObj);
        }
      }
      if (steps.length === 0) continue;
      recipes.push({
        id: trimText(r.id, 32, 'recipe_' + (recipes.length + 1)) || ('recipe_' + (recipes.length + 1)),
        name: trimText(r.name, 20, '自訂飲品') || '自訂飲品',
        icon: trimText(r.icon, 8, '☕') || '☕',
        desc: trimText(r.desc, 40, ''),
        category: trimText(r.category, 16, 'custom') || 'custom',
        steps
      });
    }

    return {
      temp_presets,
      volume_presets,
      default_temp_index,
      default_volume_index,
      recipes
    };
  }

  function sanitizeClientPrefs(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const style = VALID_STYLES.includes(src.dashboard_style) ? src.dashboard_style : 'classic';
    const sound = VALID_SOUND_MODES.includes(src.sound_mode) ? src.sound_mode : 'voice';
    return {
      dashboard_style: style,
      sound_mode: sound,
      voice_detail: Boolean(src.voice_detail),
      quiet_hours_enabled: Boolean(src.quiet_hours_enabled),
      quiet_start_hour: clampInt(src.quiet_start_hour, 0, 23, 23),
      quiet_end_hour: clampInt(src.quiet_end_hour, 0, 23, 7),
      safety_agreement_accepted: src.safety_agreement_accepted !== false
    };
  }

  function sanitizeDevicePayload(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {
      total_dispensed_ml: clampInt(src.total_dispensed_ml, 0, 50000000, 0),
      scald_lock_enabled: src.scald_lock_enabled !== false,
      rgb_enabled: src.rgb_enabled !== false,
      calib_factor: clampInt(src.calib_factor, 25, 95, 80)
    };
    if (src.wifi && typeof src.wifi === 'object') {
      const sta = src.wifi.wifi_sta && typeof src.wifi.wifi_sta === 'object' ? src.wifi.wifi_sta : {};
      const ap = src.wifi.fallback_ap && typeof src.wifi.fallback_ap === 'object' ? src.wifi.fallback_ap : {};
      out.wifi = {
        wifi_sta: {
          enabled: sta.enabled !== false,
          ssid: trimText(sta.ssid, 32, ''),
          password: typeof sta.password === 'string' ? sta.password.slice(0, 64) : '',
          hostname: trimText(sta.hostname, 32, 'SHIBURG') || 'SHIBURG',
          connect_timeout_sec: clampInt(sta.connect_timeout_sec, 5, 60, 15)
        },
        fallback_ap: {
          enabled: ap.enabled !== false,
          ssid: trimText(ap.ssid, 32, 'SHIBURG-FlowTouch') || 'SHIBURG-FlowTouch',
          password: typeof ap.password === 'string' ? ap.password.slice(0, 64) : '',
          channel: clampInt(ap.channel, 1, 11, 11)
        }
      };
    }
    return out;
  }

  function buildBackupDocument({ hardwareExport, uiProfile, clientPrefs, includeWifiPass = false, appVersion = '1.6.7', defaults = {} }) {
    const hasHw = Boolean(hardwareExport && hardwareExport.device);
    const device = sanitizeDevicePayload(hasHw ? hardwareExport.device : {
      total_dispensed_ml: 0,
      scald_lock_enabled: true,
      rgb_enabled: true,
      calib_factor: 80
    });
    if (!includeWifiPass && device.wifi) {
      if (device.wifi.wifi_sta) device.wifi.wifi_sta.password = '';
      if (device.wifi.fallback_ap) device.wifi.fallback_ap.password = '';
    }

    const base = {
      schema: BACKUP_SCHEMA,
      schema_version: BACKUP_SCHEMA_VERSION,
      app_version: String(appVersion || '1.6.7'),
      exported_at: new Date().toISOString(),
      source_mode: hasHw ? 'hardware_nvs' : 'offline_local',
      wifi_password_included: Boolean(includeWifiPass && hardwareExport && hardwareExport.wifi_password_included !== false),
      device,
      ui_profile: sanitizeUiProfile(uiProfile || (hasHw ? hardwareExport.ui_profile : null), defaults),
      client_prefs: sanitizeClientPrefs(clientPrefs)
    };
    base.checksum = computeChecksum(base);
    return base;
  }

  function parseAndValidateBackup(input, defaults = {}) {
    let parsed;
    try {
      parsed = typeof input === 'string' ? JSON.parse(input) : input;
    } catch (e) {
      return { ok: false, error: 'JSON 格式錯誤，無法解析備份檔案：' + e.message };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: '無效的備份檔結構（預期為 JSON 物件）' };
    }
    if (parsed.schema !== BACKUP_SCHEMA) {
      return { ok: false, error: `不支援的備份檔識別碼：${parsed.schema || '未知'}` };
    }
    if (Number(parsed.schema_version) !== BACKUP_SCHEMA_VERSION) {
      return { ok: false, error: `不支援的備份版本 v${parsed.schema_version}` };
    }

    let checksumVerified = false;
    if (typeof parsed.checksum === 'string' && parsed.checksum.startsWith('fnv1a:')) {
      const expected = computeChecksum(parsed);
      if (parsed.checksum !== expected) {
        return { ok: false, error: '備份檔校驗碼 (Checksum) 不符，檔案可能已損毀或遭竄改' };
      }
      checksumVerified = true;
    }

    const device = parsed.device && typeof parsed.device === 'object'
      ? sanitizeDevicePayload(parsed.device)
      : null;
    const ui_profile = parsed.ui_profile && typeof parsed.ui_profile === 'object'
      ? sanitizeUiProfile(parsed.ui_profile, defaults)
      : null;
    const client_prefs = parsed.client_prefs && typeof parsed.client_prefs === 'object'
      ? sanitizeClientPrefs(parsed.client_prefs)
      : null;

    if (!device && !ui_profile && !client_prefs) {
      return { ok: false, error: '備份檔未包含任何可還原的設定區塊' };
    }

    const staPass = device?.wifi?.wifi_sta?.password || '';
    const summary = {
      exportedAt: parsed.exported_at || '未知時間',
      appVersion: parsed.app_version || '未知',
      sourceMode: parsed.source_mode || 'unknown',
      checksumVerified,
      hasDevice: Boolean(device),
      hasUiProfile: Boolean(ui_profile),
      hasClientPrefs: Boolean(client_prefs),
      hasWifi: Boolean(device?.wifi?.wifi_sta?.ssid),
      wifiSsid: device?.wifi?.wifi_sta?.ssid || '',
      hasWifiPassword: Boolean(parsed.wifi_password_included && staPass && staPass !== '********'),
      totalDispensedMl: device ? device.total_dispensed_ml : 0,
      totalDispensedL: device ? (device.total_dispensed_ml / 1000).toFixed(1) : '0.0',
      calibFactor: device ? device.calib_factor : 80,
      scaldLockEnabled: device ? device.scald_lock_enabled : true,
      rgbEnabled: device ? device.rgb_enabled : true,
      recipeCount: ui_profile ? ui_profile.recipes.length : 0,
      dashboardStyle: client_prefs ? client_prefs.dashboard_style : null,
      soundMode: client_prefs ? client_prefs.sound_mode : null
    };

    return {
      ok: true,
      checksumVerified,
      summary,
      normalized: { device, ui_profile, client_prefs }
    };
  }

  return {
    BACKUP_SCHEMA,
    BACKUP_SCHEMA_VERSION,
    VALID_STYLES,
    VALID_SOUND_MODES,
    computeChecksum,
    sanitizeUiProfile,
    sanitizeClientPrefs,
    sanitizeDevicePayload,
    buildBackupDocument,
    parseAndValidateBackup
  };
}));
