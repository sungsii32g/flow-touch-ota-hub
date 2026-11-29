/**
 * @file TempPresets.js
 * Temperature Quick Pills & 1°C Precision Slider Component
 */

import { defineComponent } from 'vue';

export default defineComponent({
  name: 'TempPresets',
  props: {
    targetTemp: { type: Number, required: true },
    presets: { type: Array, required: true },
    defaultTempIndex: { type: Number, default: 0 },
    disabled: { type: Boolean, default: false },
    themeColor: { type: String, default: '#00E5FF' }
  },
  emits: ['select-temp', 'update-temp'],
  setup(props, { emit }) {
    function onSliderChange(e) {
      emit('update-temp', Number(e.target.value));
    }

    function step(delta) {
      if (props.disabled) return;
      const next = Math.min(98, Math.max(25, props.targetTemp + delta));
      emit('update-temp', next);
    }

    return {
      onSliderChange,
      step
    };
  },
  template: `
    <div class="w-full flex flex-col space-y-1.5 sm:space-y-3 select-none">
      <!-- 6 Quick Preset Pills -->
      <div class="grid grid-cols-3 gap-1.5 sm:gap-2 sm:grid-cols-6">
        <button
          v-for="(item, idx) in presets"
          :key="idx"
          :disabled="disabled"
          @click="$emit('select-temp', item.temp)"
          class="relative flex flex-col items-center justify-center py-1.5 sm:py-2 px-1 rounded-xl transition-all duration-200 border backdrop-blur-md cursor-pointer"
          :class="[
            ((item.temp <= 30 && targetTemp <= 30) || targetTemp === item.temp)
              ? 'bg-white/10 shadow-lg scale-[1.02]'
              : 'bg-white/[0.03] border-white/5 hover:bg-white/[0.07] opacity-80',
            disabled ? 'opacity-40 cursor-not-allowed' : 'active:scale-95'
          ]"
          :style="{
            borderColor: ((item.temp <= 30 && targetTemp <= 30) || targetTemp === item.temp) ? themeColor : 'rgba(255,255,255,0.08)',
            boxShadow: ((item.temp <= 30 && targetTemp <= 30) || targetTemp === item.temp) ? '0 0 15px ' + themeColor + '30' : 'none'
          }"
        >
          <span v-if="idx === defaultTempIndex" class="absolute top-1 right-1 text-[8px] text-amber-400" title="開機預設水溫">⭐</span>
          <span 
            class="text-base font-bold font-mono"
            :style="{ color: ((item.temp <= 30 && targetTemp <= 30) || targetTemp === item.temp) ? themeColor : '#FFFFFF' }"
          >
            {{ item.temp <= 30 && targetTemp <= 30 ? targetTemp : item.temp }}°C
          </span>
          <span class="text-[11px] text-gray-400 mt-0.5 tracking-tight">
            {{ item.name }}
          </span>
        </button>
      </div>

      <!-- 1°C Precision Slider & Stepper -->
      <div class="flex items-center space-x-2 sm:space-x-3 bg-white/[0.03] border border-white/5 rounded-2xl p-1.5 sm:p-2.5 backdrop-blur-md">
        <!-- Minus 1C -->
        <button
          :disabled="disabled || targetTemp <= 25"
          @click="step(-1)"
          class="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-white text-base sm:text-lg font-bold hover:bg-white/10 active:scale-90 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
        >
          -
        </button>

        <!-- Range Slider -->
        <div class="flex-1 flex flex-col justify-center">
          <input
            type="range"
            min="25"
            max="98"
            step="1"
            :value="targetTemp"
            :disabled="disabled"
            @input="onSliderChange"
            class="w-full h-1.5 bg-gray-800 rounded-lg appearance-none cursor-pointer accent-current transition"
            :style="{ accentColor: themeColor }"
          />
          <div class="flex justify-between text-[10px] text-gray-500 font-mono mt-1 px-0.5">
            <span>25°C</span>
            <span class="text-gray-300 font-bold">{{ targetTemp }}°C 精密微調</span>
            <span>98°C</span>
          </div>
        </div>

        <!-- Plus 1C -->
        <button
          :disabled="disabled || targetTemp >= 98"
          @click="step(1)"
          class="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-white text-base sm:text-lg font-bold hover:bg-white/10 active:scale-90 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
        >
          +
        </button>
      </div>
    </div>
  `
});
