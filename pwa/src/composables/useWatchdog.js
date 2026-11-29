/**
 * @file useWatchdog.js
 * Composable coordinating the 400ms Web Worker heartbeat and safety cutoff detection.
 */

import { ref } from 'vue';
import { audioHaptics } from '../assets/audio-haptics.js';

export function useWatchdog(sendHeartbeatFn, emergencyStopFn, isSimulatedFn = null) {
  const isHeartbeatActive = ref(false);
  const isSevered = ref(false); // True if 2 missed ACKs occur
  const missedCount = ref(0);

  let worker = null;
  let fallbackTimer = null;
  let lastAckMs = 0;

  function isSimulation() {
    return isSimulatedFn ? Boolean(isSimulatedFn()) : false;
  }

  function initWorker() {
    if (typeof Worker !== 'undefined' && !worker) {
      try {
        worker = new Worker('./src/heartbeat-worker.js');
        worker.onmessage = (e) => {
          const msg = e.data || {};
          if (msg.type === 'HEARTBEAT_PULSE') {
            if (isHeartbeatActive.value && sendHeartbeatFn) {
              sendHeartbeatFn(msg.sessionId);
            }
          } else if (msg.type === 'HEARTBEAT_TIMEOUT') {
            if (!isSimulation()) {
              triggerCommunicationLoss(msg.missedCount);
            }
          }
        };
      } catch (err) {
        console.warn('[Watchdog] Web Worker blocked or unsupported, falling back to interval:', err);
        worker = null;
      }
    }
  }

  function start(sessionId) {
    initWorker();
    isHeartbeatActive.value = true;
    isSevered.value = false;
    missedCount.value = 0;
    lastAckMs = Date.now();

    // Send first heartbeat immediately
    if (sendHeartbeatFn) {
      sendHeartbeatFn(sessionId);
    }

    if (worker) {
      worker.postMessage({ action: 'START', interval: 350, sessionId: sessionId });
    } else {
      // Fallback timer if Worker unavailable
      if (fallbackTimer) clearInterval(fallbackTimer);
      fallbackTimer = setInterval(() => {
        if (!isHeartbeatActive.value) return;
        const now = Date.now();
        if (now - lastAckMs > 3500) {
          if (!isSimulation()) {
            triggerCommunicationLoss(5);
          }
        }
        if (sendHeartbeatFn) {
          sendHeartbeatFn(sessionId);
        }
      }, 350);
    }
  }

  function notifyAck() {
    lastAckMs = Date.now();
    missedCount.value = 0;
    if (worker) {
      worker.postMessage({ action: 'ACK' });
    }
  }

  function triggerCommunicationLoss(count) {
    if (isSimulation() || isSevered.value) return;
    isSevered.value = true;
    missedCount.value = count || 2;
    console.warn(`[Watchdog] Communication delayed/unacknowledged (${missedCount.value} heartbeats unacknowledged). Dispenser gateway will maintain safe flow.`);
    // 注意：出水安全（流量計計量與硬體看門狗）全權由 ESP32 韌體與 VOCA 原廠主機維持，
    // 前端 WebSocket 即使短暫掉包或手機休眠，嚴禁主動發送 STOP 停水，也嚴禁播放警報音干擾使用者。
  }

  function stop() {
    isHeartbeatActive.value = false;
    if (worker) {
      worker.postMessage({ action: 'STOP' });
    }
    if (fallbackTimer) {
      clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function resetSevered() {
    isSevered.value = false;
    missedCount.value = 0;
  }

  return {
    isHeartbeatActive,
    isSevered,
    missedCount,
    start,
    notifyAck,
    stop,
    resetSevered
  };
}
