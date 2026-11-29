/**
 * @file audio-haptics.js
 * Production-grade Web Audio API Synthesizer, Vibration Engine & Hybrid zh-TW Voice Prompter.
 * Shares a single AudioContext with NoSleep 2.0 keep-awake session and pairs preloaded
 * offline neural voice MP3 clips with optional dynamic Web Speech API numeric readout.
 */

const VOICE_CLIPS = {
  start: './src/assets/voice/start.mp3',
  heating: './src/assets/voice/heating.mp3',
  done: './src/assets/voice/done.mp3',
  stopped: './src/assets/voice/stopped.mp3',
  unlocked: './src/assets/voice/unlocked.mp3',
  err_no_resp: './src/assets/voice/err_no_resp.mp3',
  filter_expired: './src/assets/voice/filter_expired.mp3',
  voice_ready: './src/assets/voice/voice_ready.mp3'
};

function readStorage(key, fallback) {
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(key);
      return val !== null ? val : fallback;
    }
  } catch (e) {}
  return fallback;
}

function writeStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, String(value));
    }
  } catch (e) {}
}

class AudioHapticsEngine {
  constructor() {
    this.ctx = null;
    this.voiceGain = null;
    this._rawCache = new Map();
    this._decodedCache = new Map();
    this._preloadPromise = null;
    this._activeVoiceSource = null;
    this._activeFallbackAudio = null;
    this._ttsWatchdogTimer = null;
    this._voiceSeq = 0;

    const savedMode = readStorage('flow_touch_sound_mode', 'voice');
    this.soundMode = (savedMode === 'voice' || savedMode === 'sfx' || savedMode === 'mute') ? savedMode : 'voice';
    this.audioEnabled = this.soundMode !== 'mute';
    this.voiceEnabled = this.soundMode === 'voice';
    this.voiceDetail = readStorage('flow_touch_voice_detail', 'false') === 'true';
    this.quietHoursEnabled = readStorage('flow_touch_quiet_hours_enabled', 'false') === 'true';
    this.quietStartHour = Math.max(0, Math.min(23, Number(readStorage('flow_touch_quiet_start', '23')) || 23));
    this.quietEndHour = Math.max(0, Math.min(23, Number(readStorage('flow_touch_quiet_end', '7')) || 7));
  }

  _initContext() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _getVoiceGain() {
    this._initContext();
    if (!this.ctx) return null;
    if (!this.voiceGain) {
      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
      this.voiceGain.connect(this.ctx.destination);
    }
    return this.voiceGain;
  }

  setSoundMode(mode) {
    const valid = (mode === 'voice' || mode === 'sfx' || mode === 'mute') ? mode : 'voice';
    this.soundMode = valid;
    this.audioEnabled = valid !== 'mute';
    this.voiceEnabled = valid === 'voice';
    writeStorage('flow_touch_sound_mode', valid);
    if (!this.voiceEnabled) {
      this.stopVoice();
    } else {
      this.preloadVoiceClips();
    }
    return valid;
  }

  setVoiceDetail(enabled) {
    this.voiceDetail = Boolean(enabled);
    writeStorage('flow_touch_voice_detail', this.voiceDetail ? 'true' : 'false');
  }

  setQuietHours(enabled, startHour = 23, endHour = 7) {
    this.quietHoursEnabled = Boolean(enabled);
    this.quietStartHour = Math.max(0, Math.min(23, parseInt(startHour, 10) || 0));
    this.quietEndHour = Math.max(0, Math.min(23, parseInt(endHour, 10) || 0));
    writeStorage('flow_touch_quiet_hours_enabled', this.quietHoursEnabled ? 'true' : 'false');
    writeStorage('flow_touch_quiet_start', this.quietStartHour);
    writeStorage('flow_touch_quiet_end', this.quietEndHour);
  }

  isQuietHoursNow() {
    if (!this.quietHoursEnabled) return false;
    const h = new Date().getHours();
    if (this.quietStartHour === this.quietEndHour) return true;
    if (this.quietStartHour > this.quietEndHour) {
      return h >= this.quietStartHour || h < this.quietEndHour;
    }
    return h >= this.quietStartHour && h < this.quietEndHour;
  }

  preloadVoiceClips() {
    if (this._preloadPromise) return this._preloadPromise;
    if (typeof fetch !== 'function' || (typeof location !== 'undefined' && location.protocol === 'file:')) {
      return Promise.resolve();
    }
    this._preloadPromise = Promise.all(
      Object.entries(VOICE_CLIPS).map(async ([key, url]) => {
        if (this._rawCache.has(key)) return;
        try {
          const res = await fetch(url);
          if (res.ok) {
            this._rawCache.set(key, await res.arrayBuffer());
          }
        } catch (e) {}
      })
    );
    return this._preloadPromise;
  }

  async _getDecodedClip(key) {
    if (this._decodedCache.has(key)) return this._decodedCache.get(key);
    const url = VOICE_CLIPS[key];
    if (!url) return null;
    this._initContext();
    if (!this.ctx) return null;

    let raw = this._rawCache.get(key);
    if (!raw && typeof fetch === 'function' && (typeof location === 'undefined' || location.protocol !== 'file:')) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          raw = await res.arrayBuffer();
          this._rawCache.set(key, raw);
        }
      } catch (e) {}
    }
    if (!raw) return null;

    try {
      const decoded = await this.ctx.decodeAudioData(raw.slice(0));
      this._decodedCache.set(key, decoded);
      return decoded;
    } catch (e) {
      return null;
    }
  }

  stopVoice() {
    this._voiceSeq++;
    if (this._ttsWatchdogTimer) {
      clearTimeout(this._ttsWatchdogTimer);
      this._ttsWatchdogTimer = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
    if (this._activeVoiceSource) {
      try {
        this._activeVoiceSource.stop();
        this._activeVoiceSource.disconnect();
      } catch (e) {}
      this._activeVoiceSource = null;
    }
    if (this._activeFallbackAudio) {
      try {
        this._activeFallbackAudio.pause();
        this._activeFallbackAudio.currentTime = 0;
      } catch (e) {}
      this._activeFallbackAudio = null;
    }
  }

  async _playPreloadedClip(clipKey, seq) {
    if (seq !== this._voiceSeq) return false;
    const buffer = await this._getDecodedClip(clipKey);
    if (seq !== this._voiceSeq) return false;

    if (buffer && this.ctx) {
      const gain = this._getVoiceGain();
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gain);
      src.onended = () => {
        if (this._activeVoiceSource === src) {
          this._activeVoiceSource = null;
        }
      };
      this._activeVoiceSource = src;
      src.start(0);
      return true;
    }

    const url = VOICE_CLIPS[clipKey];
    if (url && typeof Audio !== 'undefined') {
      try {
        const audio = new Audio(url);
        this._activeFallbackAudio = audio;
        audio.onended = () => {
          if (this._activeFallbackAudio === audio) this._activeFallbackAudio = null;
        };
        await audio.play();
        return true;
      } catch (e) {}
    }
    return false;
  }

  speakEvent(clipKey, opts = {}) {
    if (!this.voiceEnabled && !opts.forcePlay) return;
    if (this.soundMode === 'mute' && !opts.forcePlay) return;
    if (!opts.forcePlay && this.isQuietHoursNow()) return;

    this.stopVoice();
    const seq = this._voiceSeq;
    const ttsText = opts.ttsText;
    const wantDetailTts = (opts.useDetail !== undefined ? opts.useDetail : this.voiceDetail) && Boolean(ttsText);

    if (wantDetailTts && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
        const zhVoice = voices.find(v => v.lang && v.lang.toLowerCase().startsWith('zh-tw')) ||
                        voices.find(v => v.lang && v.lang.toLowerCase().startsWith('zh'));
        if (zhVoice || voices.length === 0) {
          const utter = new SpeechSynthesisUtterance(ttsText);
          utter.lang = zhVoice ? zhVoice.lang : 'zh-TW';
          if (zhVoice) utter.voice = zhVoice;
          utter.rate = 1.06;
          utter.volume = 1.0;

          let started = false;
          this._ttsWatchdogTimer = setTimeout(() => {
            this._ttsWatchdogTimer = null;
            if (!started && seq === this._voiceSeq) {
              try { window.speechSynthesis.cancel(); } catch (e) {}
              this._playPreloadedClip(clipKey, seq);
            }
          }, 280);

          utter.onstart = () => {
            started = true;
            if (this._ttsWatchdogTimer) {
              clearTimeout(this._ttsWatchdogTimer);
              this._ttsWatchdogTimer = null;
            }
          };
          utter.onerror = () => {
            if (this._ttsWatchdogTimer) {
              clearTimeout(this._ttsWatchdogTimer);
              this._ttsWatchdogTimer = null;
            }
            if (seq === this._voiceSeq) {
              this._playPreloadedClip(clipKey, seq);
            }
          };
          window.speechSynthesis.speak(utter);
          return;
        }
      } catch (e) {}
    }

    this._playPreloadedClip(clipKey, seq);
  }

  // --- Haptic Feedback Methods ---
  vibrate(pattern) {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try { navigator.vibrate(pattern); } catch (e) {}
    }
  }

  hapticTick() { this.vibrate(12); }
  hapticConfirm() { this.vibrate([25, 30, 25]); }
  hapticUnlockSuccess() { this.vibrate([40, 50, 40, 50, 60]); }
  hapticEmergency() { this.vibrate([120, 60, 120, 60, 200]); }
  hapticTwoBeeps() { this.vibrate([80, 60, 80]); }

  // --- Audio Synthesis Methods ---
  playClick() {
    if (!this.audioEnabled) return;
    this._initContext();
    if (!this.ctx) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1400, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(800, this.ctx.currentTime + 0.035);
    gain.gain.setValueAtTime(0.12, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.035);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.04);
  }

  playWarmUp() {
    if (!this.audioEnabled) return;
    this._initContext();
    if (!this.ctx) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(680, this.ctx.currentTime + 0.25);
    gain.gain.setValueAtTime(0.01, this.ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.15, this.ctx.currentTime + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.26);
  }

  playSuccess() {
    if (!this.audioEnabled) return;
    this._initContext();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.1, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.25);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.26);
    });
  }

  playBeep(freq = 1760, duration = 0.12) {
    if (!this.audioEnabled) return;
    this._initContext();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    gain.gain.setValueAtTime(0.18, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + duration + 0.01);
  }

  playLongBeep() {
    this.playBeep(1850, 0.85);
    this.vibrate([100, 50, 200]);
  }

  playTripleBeep() {
    if (!this.audioEnabled) return;
    this._initContext();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [0, 0.18, 0.36].forEach(offset => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1400, now + offset);
      gain.gain.setValueAtTime(0.15, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.1);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.11);
    });
    this.vibrate([80, 60, 80, 60, 80]);
  }

  playAckBeep() {
    this.playBeep(2093, 0.18);
    setTimeout(() => this.playBeep(2637, 0.22), 200);
  }

  playEmergency() {
    if (!this.audioEnabled) return;
    this._initContext();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(440, now + 0.1);
    osc.frequency.setValueAtTime(880, now + 0.2);
    gain.gain.setValueAtTime(0.25, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  playTwoBeepsWarning() {
    if (!this.audioEnabled) return;
    this._initContext();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    [0, 0.16].forEach(offset => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1760, now + offset);
      gain.gain.setValueAtTime(0.22, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.1);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.105);
    });
    this.vibrate([80, 60, 80]);
  }
}

export const audioHaptics = new AudioHapticsEngine();
if (typeof window !== 'undefined') {
  window.audioHaptics = audioHaptics;
}
