/**
 * @file VolumeSelector.js
 * Preset Volume Selector (3 Dynamic Presets, Custom Volume Slider & Continuous)
 */

import { defineComponent } from 'vue';

export default defineComponent({
  name: 'VolumeSelector',
  props: {
    targetVolume: { type: Number, required: true },
    volumePresets: { type: Array, default: () => [{ vol: 150, name: '漱飲杯' }, { vol: 300, name: '馬克杯' }, { vol: 500, name: '運動瓶' }] },
    defaultVolumeIndex: { type: Number, default: 1 },
    isContinuous: { type: Boolean, default: false },
    isCustomVolume: { type: Boolean, default: false },
    customVolumeValue: { type: Number, default: 350 },
    disabled: { type: Boolean, default: false },
    themeColor: { type: String, default: '#00E5FF' }
  },
  emits: ['select-volume', 'update-custom-volume'],
  setup(props, { emit }) {
    function stepCustom(delta) {
      if (props.disabled) return;
      const next = Math.min(9999, Math.max(50, (props.customVolumeValue || 350) + delta));
      emit('update-custom-volume', next);
    }

    const quickCustomChips = [
      { val: 300, label: '馬克杯' },
      { val: 500, label: '隨行杯' },
      { val: 1000, label: '冷水壺 (1L)' },
      { val: 2000, label: '湯鍋 (2L)' },
      { val: 5000, label: '儲水桶 (5L)' },
      { val: 9999, label: '極限/清洗 (9999cc)' }
    ];

    return { stepCustom, quickCustomChips };
  },
  template: `
    <div class="w-full flex flex-col space-y-1.5 sm:space-y-2 select-none">
      <!-- Main Volume Row (Presets + Custom + Continuous) -->
      <div class="grid grid-cols-5 gap-1 sm:gap-2">
        <!-- 3 Dynamic Preset Volume Buttons -->
        <button
          v-for="(item, idx) in (volumePresets || []).slice(0, 3)"
          :key="idx"
          :disabled="disabled"
          @click="$emit('select-volume', item.vol)"
          class="relative py-1.5 sm:py-2.5 px-1 rounded-xl transition-all duration-200 border text-center backdrop-blur-md cursor-pointer"
          :class="[
            !isContinuous && !isCustomVolume && targetVolume === item.vol
              ? 'bg-white/10 shadow-md font-bold'
              : 'bg-white/[0.02] border-white/5 text-gray-400 hover:bg-white/[0.06]',
            disabled ? 'opacity-40 cursor-not-allowed' : 'active:scale-95'
          ]"
          :style="{
            borderColor: !isContinuous && !isCustomVolume && targetVolume === item.vol ? themeColor : 'rgba(255,255,255,0.06)',
            color: !isContinuous && !isCustomVolume && targetVolume === item.vol ? themeColor : ''
          }"
        >
          <span v-if="idx === defaultVolumeIndex" class="absolute top-1 right-1 text-[8px] text-amber-400" title="開機預設水量">⭐</span>
          <div class="text-xs sm:text-sm font-mono font-bold">{{ item.vol }}ml</div>
          <div class="text-[9px] text-gray-500">{{ item.name }}</div>
        </button>

        <!-- Custom Volume (自定義) -->
        <button
          :disabled="disabled"
          @click="$emit('select-volume', 'CUSTOM')"
          class="py-1.5 sm:py-2.5 px-1 rounded-xl transition-all duration-200 border text-center backdrop-blur-md cursor-pointer"
          :class="[
            isCustomVolume
              ? 'bg-white/10 shadow-md font-bold'
              : 'bg-white/[0.02] border-white/5 text-gray-400 hover:bg-white/[0.06]',
            disabled ? 'opacity-40 cursor-not-allowed' : 'active:scale-95'
          ]"
          :style="{
            borderColor: isCustomVolume ? themeColor : 'rgba(255,255,255,0.06)',
            color: isCustomVolume ? themeColor : ''
          }"
        >
          <div class="text-xs sm:text-sm font-mono font-bold">{{ customVolumeValue }}ml</div>
          <div class="text-[9px] text-gray-500">自由設定</div>
        </button>

        <!-- Continuous (連續) -->
        <button
          :disabled="disabled"
          @click="$emit('select-volume', 'CONTINUOUS')"
          class="py-1.5 sm:py-2.5 px-1 rounded-xl transition-all duration-200 border text-center backdrop-blur-md cursor-pointer"
          :class="[
            isContinuous
              ? 'bg-white/10 shadow-md font-bold'
              : 'bg-white/[0.02] border-white/5 text-gray-400 hover:bg-white/[0.06]',
            disabled ? 'opacity-40 cursor-not-allowed' : 'active:scale-95'
          ]"
          :style="{
            borderColor: isContinuous ? themeColor : 'rgba(255,255,255,0.06)',
            color: isContinuous ? themeColor : ''
          }"
        >
          <div class="text-xs sm:text-sm font-mono font-bold">連續</div>
          <div class="text-[9px] text-gray-500">手動停水</div>
        </button>
      </div>

      <!-- Custom Volume Stepper & Slider Tray (Shown when Custom is selected) -->
      <div 
        v-if="isCustomVolume" 
        class="flex flex-col space-y-1.5 sm:space-y-2.5 p-2 sm:p-3 bg-white/[0.02] border border-white/5 rounded-2xl backdrop-blur-md transition-all duration-300"
      >
        <div class="flex items-center justify-between text-xs text-gray-400">
          <span class="flex items-center space-x-1">
            <span>🎚️ 自由出水量調控</span>
            <span class="text-[10px] text-gray-500">(上限 9,999 cc)</span>
          </span>
          <div class="flex items-center space-x-1">
            <input 
              type="number" 
              min="50" 
              max="9999" 
              step="50"
              :value="customVolumeValue"
              @change="$emit('update-custom-volume', Math.min(9999, Math.max(50, Number($event.target.value))))"
              class="w-16 bg-black/50 border border-white/10 rounded px-1.5 py-0.5 text-right font-mono text-cyan-300 font-bold text-xs focus:outline-none focus:border-cyan-400"
            />
            <span class="text-gray-400 text-[10px]">ml</span>
          </div>
        </div>

        <!-- Slider with Steppers -->
        <div class="flex items-center space-x-2 sm:space-x-3">
          <button
            @click="stepCustom(-500)"
            class="px-2 py-1 text-[10px] sm:text-xs font-mono font-bold bg-white/5 hover:bg-white/10 active:scale-90 rounded border border-white/10 text-gray-300 transition"
          >
            -500
          </button>
          <button
            @click="stepCustom(-50)"
            class="px-2 py-1 text-[10px] sm:text-xs font-mono font-bold bg-white/5 hover:bg-white/10 active:scale-90 rounded border border-white/10 text-gray-300 transition"
          >
            -50
          </button>
          <div class="flex-1 flex flex-col justify-center">
            <input
              type="range"
              min="50"
              max="9999"
              step="50"
              :value="customVolumeValue"
              @input="$emit('update-custom-volume', Number($event.target.value))"
              class="w-full h-1.5 bg-gray-800 rounded-lg appearance-none cursor-pointer accent-current"
              :style="{ accentColor: themeColor }"
            />
            <div class="flex justify-between text-[9px] text-gray-500 font-mono mt-1">
              <span>50ml</span>
              <span>步進 50ml (支援直接手動輸入)</span>
              <span>9,999ml</span>
            </div>
          </div>
          <button
            @click="stepCustom(50)"
            class="px-2 py-1 text-[10px] sm:text-xs font-mono font-bold bg-white/5 hover:bg-white/10 active:scale-90 rounded border border-white/10 text-gray-300 transition"
          >
            +50
          </button>
          <button
            @click="stepCustom(500)"
            class="px-2 py-1 text-[10px] sm:text-xs font-mono font-bold bg-white/5 hover:bg-white/10 active:scale-90 rounded border border-white/10 text-gray-300 transition"
          >
            +500
          </button>
          <button
            @click="$emit('update-custom-volume', 9999)"
            class="px-2 py-1 text-[10px] sm:text-xs font-mono font-bold bg-amber-500/20 hover:bg-amber-500/30 active:scale-90 rounded border border-amber-500/40 text-amber-300 transition"
            title="一鍵設為晶片極限 9999cc"
          >
            9999
          </button>
        </div>

        <!-- Quick Volume Chips -->
        <div class="flex items-center space-x-1.5 overflow-x-auto pb-0.5 pt-0.5 scrollbar-none text-[10px]">
          <span class="text-gray-500 text-[9px] shrink-0">常用:</span>
          <button
            v-for="chip in quickCustomChips"
            :key="chip.val"
            @click="$emit('update-custom-volume', chip.val)"
            class="px-2 py-0.5 bg-white/5 hover:bg-white/10 active:scale-95 rounded-full border border-white/5 text-gray-400 hover:text-white shrink-0 font-mono transition"
            :class="customVolumeValue === chip.val ? 'border-cyan-500/50 text-cyan-300 bg-cyan-950/30' : ''"
          >
            {{ chip.val }}ml {{ chip.label }}
          </button>
        </div>
      </div>
    </div>
  `
});
