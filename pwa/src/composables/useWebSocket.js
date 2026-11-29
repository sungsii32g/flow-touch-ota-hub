/**
 * @file useWebSocket.js
 * Composable for robust bi-directional WebSocket connection to ESP32 Gateway.
 * Supports port 81 and auto-reconnection.
 */

import { ref, reactive } from 'vue';

export function useWebSocket() {
  const isConnected = ref(false);
  const connectionError = ref(null);
  const telemetry = reactive({
    state: 'DISCONNECTED',
    current_temp: 28,
    dispensed_ml: 0,
    target_ml: 300,
    rf_link_quality: 4,
    watchdog_ttl_ms: 0,
    error_code: 0,
    filter_status: 0x14,
    filter_bars: 4,
    dynamic_pressure_bar: 0,
    static_pressure_bar: 0,
    inlet_pressure_bar: 2.45,
    calib_factor: 80,
    total_dispensed_ml: 0,
    total_dispensed_l: 0.0,
    ui_rev: 0,
    nvs_enabled: false,
    scald_lock_enabled: true,
    lastReceivedTime: 0
  });

  let socket = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  const onTelemetryCallbacks = new Set();

  function getWsUrl() {
    const loc = window.location;
    // Default to port 81 if running on gateway, else query param or default
    const urlParams = new URLSearchParams(loc.search);
    const customHost = urlParams.get('gw') || loc.hostname || '192.168.4.1';
    const wsPort = urlParams.get('port') || '81';
    return `ws://${customHost}:${wsPort}/ws`;
  }

  function connect() {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const wsUrl = getWsUrl();
    console.log(`[WS] Connecting to ${wsUrl}...`);

    try {
      socket = new WebSocket(wsUrl);

      socket.onopen = () => {
        console.log('[WS] Connected successfully.');
        isConnected.value = true;
        connectionError.value = null;
        reconnectAttempts = 0;
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'ENGINEERING_RESULT') {
            if (data.dynamic_pressure_bar !== undefined) telemetry.dynamic_pressure_bar = data.dynamic_pressure_bar;
            if (data.static_pressure_bar !== undefined) telemetry.static_pressure_bar = data.static_pressure_bar;
            if (data.static_pressure_bar !== undefined && data.static_pressure_bar > 0) telemetry.inlet_pressure_bar = data.static_pressure_bar;
            if (data.capacity_gal !== undefined) telemetry.filter_capacity_gal = data.capacity_gal;
            if (data.factor !== undefined) telemetry.calib_factor = data.factor;
            if (data.action === 'FILTER_RESET' && data.success) {
              telemetry.filter_bars = 4;
              telemetry.filter_status = 0x14;
              telemetry.total_dispensed_ml = 0;
              telemetry.total_dispensed_l = 0.0;
            }
            onTelemetryCallbacks.forEach(cb => cb(telemetry));
            return;
          }
          if (data.state !== undefined) {
            telemetry.state = data.state;
            telemetry.current_temp = data.current_temp;
            telemetry.dispensed_ml = data.dispensed_ml;
            telemetry.target_ml = data.target_ml;
            telemetry.rf_link_quality = data.rf_link_quality;
            telemetry.watchdog_ttl_ms = data.watchdog_ttl_ms;
            telemetry.error_code = data.error_code;
            if (data.filter_status !== undefined) telemetry.filter_status = data.filter_status;
            if (data.filter_bars !== undefined) telemetry.filter_bars = data.filter_bars;
            if (data.dynamic_pressure_bar !== undefined) telemetry.dynamic_pressure_bar = data.dynamic_pressure_bar;
            if (data.static_pressure_bar !== undefined) telemetry.static_pressure_bar = data.static_pressure_bar;
            if (data.inlet_pressure_bar !== undefined) telemetry.inlet_pressure_bar = data.inlet_pressure_bar;
            if (data.calib_factor !== undefined) telemetry.calib_factor = data.calib_factor;
            if (data.total_dispensed_ml !== undefined) telemetry.total_dispensed_ml = data.total_dispensed_ml;
            if (data.total_dispensed_l !== undefined) telemetry.total_dispensed_l = data.total_dispensed_l;
            if (data.ui_rev !== undefined) telemetry.ui_rev = Number(data.ui_rev) || 0;
            if (data.nvs_enabled !== undefined) telemetry.nvs_enabled = Boolean(data.nvs_enabled);
            if (data.scald_lock_enabled !== undefined) telemetry.scald_lock_enabled = Boolean(data.scald_lock_enabled);
            telemetry.lastReceivedTime = Date.now();

            onTelemetryCallbacks.forEach(cb => cb(telemetry));
          }
        } catch (e) {
          console.warn('[WS] Malformed telemetry received:', event.data);
        }
      };

      socket.onclose = () => {
        isConnected.value = false;
        telemetry.state = 'DISCONNECTED';
        console.log('[WS] Connection closed. Scheduling retry...');
        scheduleReconnect();
      };

      socket.onerror = (err) => {
        connectionError.value = 'WebSocket connection error';
        console.warn('[WS] Socket error:', err);
      };

    } catch (e) {
      console.error('[WS] Connection exception:', e);
      scheduleReconnect();
    }
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(1.5, reconnectAttempts), 5000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function send(data) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(typeof data === 'string' ? data : JSON.stringify(data));
      return true;
    }
    return false;
  }

  function sendDispense(target_temp, target_volume_ml, continuous, safety_token) {
    const payload = {
      cmd: 'DISPENSE',
      params: {
        target_temp: Number(target_temp),
        target_volume_ml: Number(target_volume_ml),
        continuous: Boolean(continuous),
        safety_token: safety_token || 'safe_confirmed_token'
      }
    };
    return send(payload);
  }

  function sendHeartbeat(sessionId) {
    return send({
      cmd: 'HEARTBEAT',
      session_id: sessionId || Date.now()
    });
  }

  function sendStop(reason = 'USER_CLICK') {
    return send({
      cmd: 'STOP',
      reason: reason
    });
  }

  function sendEngineeringCmd(action, payload = {}) {
    return send({
      cmd: 'ENGINEERING_CMD',
      action: action,
      payload: payload
    });
  }

  function onTelemetry(callback) {
    onTelemetryCallbacks.add(callback);
    return () => onTelemetryCallbacks.delete(callback);
  }

  return {
    isConnected,
    connectionError,
    telemetry,
    connect,
    send,
    sendDispense,
    sendHeartbeat,
    sendStop,
    sendEngineeringCmd,
    onTelemetry
  };
}
