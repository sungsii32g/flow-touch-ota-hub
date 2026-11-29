/**
 * @file ScaldSafetyLock.js
 * Dual-Mode Scald Safety Lock Component (Slide to Unlock & 1.2s Long-Press)
 */

import { defineComponent, ref, onMounted, onUnmounted } from 'vue';
import { audioHaptics } from '../assets/audio-haptics.js';

export default defineComponent({
  name: 'ScaldSafetyLock',
  props: {
    targetTemp: { type: Number, required: true },
    tokenRemainingSec: { type: Number, default: 0 }
  },
  emits: ['unlock-granted'],
  setup(props, { emit }) {
    // 1. Slide to Unlock Logic
    const sliderTrackRef = ref(null);
    const sliderKnobRef = ref(null);
    const slideOffset = ref(0);
    const isDragging = ref(false);
    let startX = 0;
    let trackWidth = 0;
    let rafId = null;

    function onPointerDown(e) {
      if (props.tokenRemainingSec > 0) return;
      isDragging.value = true;
      if (e.target && e.target.setPointerCapture && e.pointerId !== undefined) {
        try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
      }
      startX = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
      if (sliderTrackRef.value) {
        trackWidth = Math.max(0, sliderTrackRef.value.clientWidth - 52); // subtract knob width
      }
      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    }

    function onPointerMove(e) {
      if (!isDragging.value) return;
      if (e.cancelable) e.preventDefault();
      const currentX = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
      const deltaX = Math.max(0, currentX - startX);

      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        slideOffset.value = Math.min(deltaX, trackWidth);

        // Light haptic tick as slider advances
        if (slideOffset.value % 40 < 5) {
          audioHaptics.hapticTick();
        }

        // Trigger unlock at 82% drag completion for snappy response
        if (trackWidth > 0 && slideOffset.value >= trackWidth * 0.82) {
          completeUnlock();
        }
      });
    }

    function onPointerUp(e) {
      if (e && e.target && e.target.releasePointerCapture && e.pointerId !== undefined) {
        try { e.target.releasePointerCapture(e.pointerId); } catch (_) {}
      }
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      isDragging.value = false;
      slideOffset.value = 0;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    }

    // 2. Long Press 1.2s Logic
    const longPressProgress = ref(0);
    let longPressTimer = null;
    let progressInterval = null;

    function startLongPress() {
      if (props.tokenRemainingSec > 0) return;
      longPressProgress.value = 0;
      const durationMs = 1200;
      const startTime = Date.now();

      progressInterval = setInterval(() => {
        const elapsed = Date.now() - startTime;
        longPressProgress.value = Math.min(100, (elapsed / durationMs) * 100);
        if (longPressProgress.value >= 100) {
          clearInterval(progressInterval);
          progressInterval = null;
          completeUnlock();
        }
      }, 30);
    }

    function cancelLongPress() {
      if (progressInterval) {
        clearInterval(progressInterval);
        progressInterval = null;
      }
      longPressProgress.value = 0;
    }

    function completeUnlock() {
      isDragging.value = false;
      slideOffset.value = 0;
      cancelLongPress();
      emit('unlock-granted');
    }

    onUnmounted(() => {
      onPointerUp();
      cancelLongPress();
    });

    return {
      sliderTrackRef,
      sliderKnobRef,
      slideOffset,
      isDragging,
      longPressProgress,
      onPointerDown,
      startLongPress,
      cancelLongPress
    };
  },
  template: `
    <div class="w-full flex flex-col space-y-3 p-3 bg-red-950/20 border border-red-500/30 rounded-2xl backdrop-blur-md select-none transition-all">
      <!-- Scald Warning Banner -->
      <div class="flex items-center justify-between text-xs text-red-400 font-semibold px-1">
        <div class="flex items-center space-x-1.5">
          <span class="w-2 h-2 rounded-full bg-red-500 animate-ping"></span>
          <span>高溫防燙安全鎖已啟用 ({{ targetTemp }}°C)</span>
        </div>
        <span v-if="tokenRemainingSec > 0" class="text-amber-300 font-mono font-bold animate-pulse">
          授權剩餘: {{ tokenRemainingSec }}s
        </span>
        <span v-else class="text-red-400/80 text-[11px]">需解鎖方可出水</span>
      </div>

      <!-- Mode 1: Slide to Unlock Track -->
      <div 
        ref="sliderTrackRef"
        class="relative w-full h-12 bg-black/40 border border-red-500/30 rounded-xl overflow-hidden flex items-center px-1 select-none"
        style="touch-action: none;"
      >
        <!-- Background guide text -->
        <div class="absolute inset-0 flex items-center justify-center text-xs tracking-wider text-red-300/60 font-medium pointer-events-none uppercase">
          水平滑動解鎖 &gt;&gt;&gt;
        </div>

        <!-- Draggable Knob -->
        <div
          ref="sliderKnobRef"
          @pointerdown="onPointerDown"
          :style="{ transform: 'translate3d(' + slideOffset + 'px, 0, 0)' }"
          :class="isDragging ? 'transition-none' : 'transition-transform duration-200 ease-out'"
          class="relative z-10 w-11 h-10 bg-gradient-to-r from-red-600 to-rose-600 rounded-lg flex items-center justify-center text-white shadow-lg cursor-grab active:cursor-grabbing will-change-transform select-none"
          style="touch-action: none;"
        >
          <svg class="w-5 h-5 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7" />
          </svg>
        </div>
      </div>

      <!-- Mode 2: Alternative 1.2s Long Press Button -->
      <div class="flex items-center justify-between pt-1">
        <span class="text-[11px] text-gray-500">或長按右側按鈕快速授權：</span>
        <button
          @pointerdown="startLongPress"
          @pointerup="cancelLongPress"
          @pointerleave="cancelLongPress"
          class="relative overflow-hidden px-4 py-2 bg-red-900/30 hover:bg-red-900/50 border border-red-500/40 rounded-xl text-xs font-bold text-red-200 active:scale-95 transition"
        >
          <!-- Long press fill bar -->
          <div 
            class="absolute left-0 top-0 bottom-0 bg-red-500/60 pointer-events-none transition-all duration-75"
            :style="{ width: longPressProgress + '%' }"
          ></div>
          <span class="relative z-10">長按 1.2 秒解除</span>
        </button>
      </div>
    </div>
  `
});
