/**
 * @file DispenseCoreButton.js
 * Tactile Master Dispense / Emergency Stop Button with dynamic pulsing halo.
 * Supports unified 1.0s Press-and-Hold hot water scald safety authorization.
 */

import { defineComponent, ref } from 'vue';

export default defineComponent({
  name: 'DispenseCoreButton',
  props: {
    isDispensing: { type: Boolean, default: false },
    isHeating: { type: Boolean, default: false },
    isLocked: { type: Boolean, default: false },
    themeColor: { type: String, default: '#00E5FF' },
    targetTemp: { type: Number, default: 45 },
    recipeRunner: { type: Object, default: null }
  },
  emits: ['start-dispense', 'stop-dispense', 'request-unlock', 'stop-recipe', 'start-dispense-authorized', 'request-wakeup'],
  setup(props, { emit }) {
    const longPressProgress = ref(0);
    const isPressing = ref(false);
    const showTapHint = ref(false);
    let pressTimer = null;
    let pressStartTime = 0;
    let hintTimer = null;

    function startPress(e) {
      if (props.isDispensing) return;
      if (!props.isLocked) return;

      // 【高溫瞬熱預先喚醒】：手指按下的第 0 毫秒立即發射 WAKEUP 喚醒水機，
      // 在 1.0 秒進度條加載 (0% -> 100%) 期間水機已在背景就緒預充，出水零延遲！
      emit('request-wakeup');

      pressStartTime = Date.now();
      isPressing.value = true;
      longPressProgress.value = 0;
      showTapHint.value = false;
      if (hintTimer) clearTimeout(hintTimer);

      if (typeof window !== 'undefined' && window.audioHaptics && window.audioHaptics.hapticTick) {
        window.audioHaptics.hapticTick();
      }

      if (pressTimer) clearInterval(pressTimer);
      pressTimer = setInterval(() => {
        const elapsed = Date.now() - pressStartTime;
        const p = Math.min(100, Math.round((elapsed / 1000) * 100));
        longPressProgress.value = p;
        if (p >= 100) {
          clearInterval(pressTimer);
          pressTimer = null;
          isPressing.value = false;
          longPressProgress.value = 0;
          if (typeof window !== 'undefined' && window.audioHaptics) {
            if (window.audioHaptics.hapticUnlockSuccess) window.audioHaptics.hapticUnlockSuccess();
            if (window.audioHaptics.playSuccess) window.audioHaptics.playSuccess();
          }
          emit('start-dispense-authorized');
        }
      }, 20);
    }

    function cancelPress() {
      if (!props.isLocked) return;
      if (pressTimer) {
        clearInterval(pressTimer);
        pressTimer = null;
        const elapsed = Date.now() - pressStartTime;
        if (elapsed < 900 && isPressing.value) {
          showTapHint.value = true;
          if (hintTimer) clearTimeout(hintTimer);
          hintTimer = setTimeout(() => { showTapHint.value = false; }, 2500);
          if (typeof window !== 'undefined' && window.audioHaptics && window.audioHaptics.hapticEmergency) {
            window.audioHaptics.hapticEmergency();
          }
        }
      }
      isPressing.value = false;
      longPressProgress.value = 0;
    }

    return {
      longPressProgress,
      isPressing,
      showTapHint,
      startPress,
      cancelPress
    };
  },
  template: `
    <div class="w-full flex flex-col items-center select-none">
      <!-- 1. Recipe Active STOP -->
      <button
        v-if="recipeRunner && recipeRunner.isRecipeRunning"
        id="core-stop-btn"
        @click.stop="$emit('stop-recipe')"
        class="w-full py-3.5 sm:py-5 rounded-2xl font-black text-lg sm:text-xl tracking-wider text-white bg-gradient-to-r from-red-600 via-rose-600 to-red-700 shadow-[0_0_40px_rgba(239,68,68,0.6)] border border-red-400 active:scale-95 transition-all flex items-center justify-center space-x-3 animate-pulse cursor-pointer"
      >
        <span class="w-4 h-4 rounded-sm bg-white shadow"></span>
        <span>中斷調飲腳本 STOP</span>
      </button>

      <!-- 2. Active Dispense STOP -->
      <button
        v-else-if="isDispensing"
        id="core-stop-btn"
        @click.stop="$emit('stop-dispense')"
        class="w-full py-3.5 sm:py-5 rounded-2xl font-black text-lg sm:text-xl tracking-wider text-white bg-gradient-to-r from-red-600 via-rose-600 to-red-700 shadow-[0_0_40px_rgba(239,68,68,0.6)] border border-red-400 active:scale-95 transition-all flex items-center justify-center space-x-3 animate-pulse cursor-pointer"
      >
        <span class="w-4 h-4 rounded-sm bg-white shadow"></span>
        <span>{{ isHeating ? '停止瞬熱 STOP' : '停止出水 STOP' }}</span>
      </button>

      <!-- 3. Hot Water Safety Locked: Unified 1.0s Press-and-Hold to Dispense -->
      <div v-else-if="isLocked" class="w-full flex flex-col items-center">
        <button
          @pointerdown.stop="startPress"
          @pointerup.stop="cancelPress"
          @pointerleave.stop="cancelPress"
          @contextmenu.prevent
          class="relative overflow-hidden w-full py-3.5 sm:py-5 rounded-2xl font-black text-lg sm:text-xl tracking-wider text-amber-200 bg-gradient-to-r from-amber-950/70 via-red-950/60 to-amber-950/70 border-2 border-amber-500/70 shadow-[0_0_30px_rgba(245,158,11,0.35)] active:scale-[0.98] transition-all flex items-center justify-center space-x-2 cursor-pointer select-none"
        >
          <!-- Dynamic Fill Progress Bar -->
          <div
            class="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-amber-500/50 via-rose-500/60 to-amber-400/60 pointer-events-none transition-all duration-75"
            :style="{ width: longPressProgress + '%' }"
          ></div>
          <svg class="w-5 h-5 sm:w-6 sm:h-6 text-amber-400 relative z-10 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
          </svg>
          <span class="relative z-10 text-white drop-shadow font-mono font-bold">
            {{ isPressing ? '按住解鎖中 ' + longPressProgress + '%' : '🔒 長按 1 秒出水 (' + targetTemp + '°C)' }}
          </span>
        </button>
        <div v-if="showTapHint" class="mt-2 text-xs text-amber-300/90 font-medium tracking-wide animate-bounce">
          ⚠️ 高溫防燙保護：請「按住按鈕 1 秒」啟動出水
        </div>
      </div>

      <!-- 4. Normal Idle Ready: Instant Click to Dispense -->
      <button
        v-else
        @click.stop="$emit('start-dispense')"
        class="w-full py-3.5 sm:py-5 rounded-2xl font-black text-lg sm:text-xl tracking-wider text-white shadow-2xl active:scale-95 transition-all duration-300 flex items-center justify-center space-x-2 border cursor-pointer"
        :style="{
          backgroundColor: themeColor + '20',
          borderColor: themeColor + '80',
          boxShadow: '0 0 35px ' + themeColor + '40'
        }"
      >
        <svg class="w-5 h-5 sm:w-6 sm:h-6" :style="{ color: themeColor }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 14l-7 7m0 0l-7-7m7 7V3"/>
        </svg>
        <span class="text-white drop-shadow">開始出水 DISPENSE</span>
      </button>

      <!-- Fullscreen Tap Alert hint during dispensing -->
      <div v-if="isDispensing" class="mt-2 text-[11px] text-red-300/80 font-medium tracking-wide animate-pulse">
        * 安全機制：單擊上方紅色按鈕立即停水 ‧ 支援手機休眠常態出水
      </div>
    </div>
  `
});
