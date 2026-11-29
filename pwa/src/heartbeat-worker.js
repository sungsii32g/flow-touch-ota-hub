/**
 * @file heartbeat-worker.js
 * Dedicated Web Worker for 400ms high-precision dispensing heartbeat.
 * Prevents timer throttling when the browser tab loses focus.
 */

let timerId = null;
let sessionId = 0;
let missedAckCount = 0;
let intervalMs = 400;

self.onmessage = function(e) {
  const data = e.data || {};
  switch (data.action) {
    case 'START':
      sessionId = data.sessionId || Date.now();
      intervalMs = data.interval || 400;
      missedAckCount = 0;
      if (timerId) clearInterval(timerId);

      // Trigger first heartbeat tick immediately
      self.postMessage({ type: 'HEARTBEAT_PULSE', sessionId: sessionId });

      timerId = setInterval(() => {
        missedAckCount++;
        if (missedAckCount >= 5) { // 350ms * 5 = 1750ms ~ 2000ms tolerance for network jitter
          self.postMessage({
            type: 'HEARTBEAT_TIMEOUT',
            missedCount: missedAckCount,
            sessionId: sessionId
          });
        }
        self.postMessage({
          type: 'HEARTBEAT_PULSE',
          sessionId: sessionId,
          missedCount: missedAckCount
        });
      }, intervalMs);
      break;

    case 'ACK':
      // Reset missed count on telemetry receipt from ESP32
      missedAckCount = 0;
      break;

    case 'STOP':
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      missedAckCount = 0;
      break;
  }
};
