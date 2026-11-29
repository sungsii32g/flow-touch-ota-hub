/**
 * @file PortraitView.js
 * Vertical Layout optimized for Smartphone One-Handed Operation
 */

import { defineComponent, ref, computed, onMounted, onUnmounted } from 'vue';
import CircularGauge from './CircularGauge.js';
import TempPresets from './TempPresets.js';
import VolumeSelector from './VolumeSelector.js';
import ScaldSafetyLock from './ScaldSafetyLock.js';
import DispenseCoreButton from './DispenseCoreButton.js';

export default defineComponent({
  name: 'PortraitView',
  components: {
    CircularGauge,
    TempPresets,
    VolumeSelector,
    ScaldSafetyLock,
    DispenseCoreButton
  },
  props: {
    dispenser: { type: Object, required: true }
  },
  emits: ['open-engineering', 'open-preset-editor', 'open-recipes'],
  setup() {
    const isMobileScreen = ref(typeof window !== 'undefined' ? window.innerWidth < 640 : false);
    function updateScreen() {
      isMobileScreen.value = window.innerWidth < 640;
    }
    onMounted(() => window.addEventListener('resize', updateScreen));
    onUnmounted(() => window.removeEventListener('resize', updateScreen));
    const gaugeSize = computed(() => isMobileScreen.value ? 175 : 250);
    return { isMobileScreen, gaugeSize };
  },
  template: `
    <div class="w-full max-w-md mx-auto flex flex-col justify-between items-center py-1 px-2.5 sm:px-4 space-y-1 sm:space-y-2.5">
      <!-- Portrait Top Status Bar: RF & Filter -->
      <div class="w-full flex items-center justify-between text-xs text-gray-400 border-b border-white/5 pb-1 px-1">
        <div class="flex items-center space-x-1.5">
          <span class="text-gray-400">RF 訊號:</span>
          <div class="flex items-end space-x-0.5 h-3">
            <span 
              v-for="bar in 5" 
              :key="bar" 
              class="w-1 rounded-sm transition-all"
              :class="bar <= dispenser.ws.telemetry.rf_link_quality ? 'bg-cyan-400 shadow-[0_0_4px_rgba(34,211,238,0.5)]' : 'bg-gray-700'"
              :style="{ height: (bar * 20) + '%' }"
            ></span>
          </div>
        </div>
        <div class="flex items-center space-x-1.5">
          <span class="text-gray-400">濾芯:</span>
          <div v-if="!dispenser.isFilterExpired.value" class="flex items-center space-x-0.5 font-mono">
            <span class="text-gray-500">[</span>
            <span 
              v-for="bar in 4" 
              :key="bar" 
              class="w-2 h-2 rounded-sm transition-all inline-block"
              :class="bar <= dispenser.filterBars.value ? (dispenser.filterBars.value === 1 ? 'bg-amber-400 shadow-[0_0_4px_rgba(251,191,36,0.6)]' : 'bg-cyan-400 shadow-[0_0_4px_rgba(34,211,238,0.6)]') : 'bg-gray-800 border border-gray-700'"
            ></span>
            <span class="text-gray-500">]</span>
          </div>
          <div v-else class="flex items-center space-x-1">
            <button 
              @click="$emit('open-engineering', 'filter')" 
              class="px-1.5 py-0.5 text-[10px] font-bold rounded bg-red-500/20 text-red-400 border border-red-500/50 hover:bg-red-500/30 animate-pulse cursor-pointer"
            >
              ⚠️ 需更換濾芯
            </button>
          </div>
          <span class="text-[11px] font-mono text-cyan-300">({{ dispenser.totalDispensedLText.value }})</span>
        </div>
      </div>

      <!-- Filter Replacement Alert Banner -->
      <div 
        v-if="dispenser.isFilterExpired.value" 
        class="w-full p-2 bg-gradient-to-r from-red-950/80 via-amber-950/60 to-red-950/80 border border-red-500/70 rounded-xl flex items-center justify-between text-[11px] text-red-200 shadow-[0_0_15px_rgba(239,68,68,0.35)] animate-pulse"
      >
        <div class="flex items-center space-x-1.5">
          <span class="text-sm">⚠️</span>
          <span><strong>更換濾芯提示：</strong>主機濾芯壽命耗盡，請更換全新濾芯！</span>
        </div>
        <button 
          @click="$emit('open-engineering', 'filter')" 
          class="px-2 py-0.5 bg-red-600 hover:bg-red-500 text-white font-bold rounded text-[10px] whitespace-nowrap shadow transition active:scale-95 cursor-pointer"
        >
          更換重設 ➔
        </button>
      </div>

      <!-- 1. Top Section: Large Circular Gauge (Responsive: 175px Mobile, 250px Desktop) -->
      <div class="flex-shrink-0 pt-0.5">
        <CircularGauge
          :target-temp="dispenser.targetTemp.value"
          :current-temp="dispenser.ws.telemetry.current_temp"
          :dispensed-ml="dispenser.ws.telemetry.dispensed_ml"
          :target-ml="dispenser.targetVolume.value"
          :is-continuous="dispenser.isContinuous.value"
          :state="dispenser.ws.telemetry.state"
          :theme-color="dispenser.themeColor.value"
          :size="gaugeSize"
        />
      </div>

      <!-- 3. Middle Section: Temperature Quick Pills & Fine Slider -->
      <div class="w-full">
        <TempPresets
          :target-temp="dispenser.targetTemp.value"
          :presets="dispenser.tempPresets"
          :disabled="dispenser.isDispensing.value"
          :theme-color="dispenser.themeColor.value"
          @select-temp="dispenser.setPresetTemp"
          @update-temp="(val) => dispenser.setPresetTemp(val)"
        />
      </div>

      <!-- 4. Lower Section: Volume Selector -->
      <div class="w-full">
        <VolumeSelector
          :target-volume="dispenser.targetVolume.value"
          :is-continuous="dispenser.isContinuous.value"
          :disabled="dispenser.isDispensing.value"
          :theme-color="dispenser.themeColor.value"
          @select-volume="dispenser.setPresetVolume"
        />
      </div>

      <!-- 5. Bottom Section: Tactile Core Dispense / Stop Button -->
      <div class="w-full pb-2">
        <DispenseCoreButton
          :is-dispensing="dispenser.isDispensing.value"
          :is-heating="dispenser.isHeating.value"
          :is-locked="dispenser.isLocked.value"
          :theme-color="dispenser.themeColor.value"
          :target-temp="dispenser.targetTemp.value"
          @start-dispense="dispenser.triggerDispense"
          @start-dispense-authorized="() => { dispenser.grantScaldAuthorization(); dispenser.triggerDispense(); }"
          @stop-dispense="() => dispenser.triggerEmergencyStop('USER_CLICK')"
          @request-unlock="dispenser.grantScaldAuthorization"
        />
      </div>
    </div>
  `
});
