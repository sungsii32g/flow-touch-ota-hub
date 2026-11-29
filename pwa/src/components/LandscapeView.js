/**
 * @file LandscapeView.js
 * Horizontal Dual-Screen Layout for Tablets and Central Kitchen Consoles
 */

import { defineComponent } from 'vue';
import CircularGauge from './CircularGauge.js';
import TempPresets from './TempPresets.js';
import VolumeSelector from './VolumeSelector.js';
import ScaldSafetyLock from './ScaldSafetyLock.js';
import DispenseCoreButton from './DispenseCoreButton.js';

export default defineComponent({
  name: 'LandscapeView',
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
  template: `
    <div class="w-full max-w-6xl mx-auto grid grid-cols-12 gap-6 p-6 min-h-[90vh] items-center">
      <!-- LEFT PANE (5 cols): Dynamic Water Monitor, RF Bars & Watchdog -->
      <div class="col-span-12 md:col-span-5 flex flex-col items-center justify-center p-6 bg-white/[0.02] border border-white/5 rounded-3xl backdrop-blur-xl space-y-6">
        <!-- Top Status Bar: RF Quality & Hardware Watchdog -->
        <div class="w-full flex items-center justify-between text-xs text-gray-400 border-b border-white/5 pb-3">
          <!-- RF Signal Quality -->
          <div class="flex items-center space-x-1.5">
            <span class="text-gray-400">RF 訊號:</span>
            <div class="flex items-end space-x-0.5 h-3.5">
              <span 
                v-for="bar in 5" 
                :key="bar" 
                class="w-1 rounded-sm transition-all"
                :class="bar <= dispenser.ws.telemetry.rf_link_quality ? 'bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.5)]' : 'bg-gray-700'"
                :style="{ height: (bar * 20) + '%' }"
              ></span>
            </div>
          </div>
          <!-- Filter 4-bar indicator & local dispensed liters -->
          <div class="flex items-center space-x-2 text-xs">
            <span class="text-gray-400">濾芯:</span>
            <div v-if="!dispenser.isFilterExpired.value" class="flex items-center space-x-1 font-mono">
              <span class="text-gray-500">[</span>
              <span 
                v-for="bar in 4" 
                :key="bar" 
                class="w-2.5 h-2.5 rounded-sm transition-all inline-block"
                :class="bar <= dispenser.filterBars.value ? (dispenser.filterBars.value === 1 ? 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.6)]' : 'bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.6)]') : 'bg-gray-800 border border-gray-700'"
              ></span>
              <span class="text-gray-500">]</span>
            </div>
            <div v-else class="flex items-center space-x-1">
              <button 
                @click="$emit('open-engineering', 'filter')" 
                class="px-2 py-0.5 text-[11px] font-bold rounded bg-red-500/20 text-red-400 border border-red-500/50 hover:bg-red-500/30 animate-pulse cursor-pointer"
              >
                ⚠️ 需更換濾芯
              </button>
            </div>
            <span class="text-[11px] font-mono text-cyan-300">({{ dispenser.totalDispensedLText.value }})</span>
          </div>
        </div>

        <!-- Filter Replacement Alert Banner (Landscape) -->
        <div 
          v-if="dispenser.isFilterExpired.value" 
          class="w-full p-2.5 bg-gradient-to-r from-red-950/80 via-amber-950/60 to-red-950/80 border border-red-500/70 rounded-xl flex items-center justify-between text-xs text-red-200 shadow-[0_0_15px_rgba(239,68,68,0.35)] animate-pulse"
        >
          <div class="flex items-center space-x-2">
            <span class="text-base">⚠️</span>
            <span><strong>更換濾芯提示：</strong>主機更換濾芯燈已亮起，請更換全新濾芯！</span>
          </div>
          <button 
            @click="$emit('open-engineering', 'filter')" 
            class="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white font-bold rounded text-xs whitespace-nowrap shadow transition active:scale-95 cursor-pointer"
          >
            更換重設 ➔
          </button>
        </div>

        <!-- Central Circular Gauge -->
        <CircularGauge
          :target-temp="dispenser.targetTemp.value"
          :current-temp="dispenser.ws.telemetry.current_temp"
          :dispensed-ml="dispenser.ws.telemetry.dispensed_ml"
          :target-ml="dispenser.targetVolume.value"
          :is-continuous="dispenser.isContinuous.value"
          :state="dispenser.ws.telemetry.state"
          :theme-color="dispenser.themeColor.value"
          :size="290"
        />

        <!-- Secondary Real-time Data Summary -->
        <div class="w-full grid grid-cols-2 gap-3 text-center">
          <div class="p-2.5 bg-black/30 border border-white/5 rounded-xl">
            <div class="text-[11px] text-gray-500">當前即時水溫</div>
            <div class="text-lg font-mono font-bold text-white mt-0.5">
              {{ dispenser.ws.telemetry.current_temp }}°C
            </div>
          </div>
          <div class="p-2.5 bg-black/30 border border-white/5 rounded-xl">
            <div class="text-[11px] text-gray-500">累計出水量</div>
            <div class="text-lg font-mono font-bold text-white mt-0.5">
              {{ dispenser.ws.telemetry.dispensed_ml }} ml
            </div>
          </div>
        </div>
      </div>

      <!-- RIGHT PANE (7 cols): Temp Matrix, Scald Lock, Volume & Master Button -->
      <div class="col-span-12 md:col-span-7 flex flex-col justify-between p-6 bg-white/[0.02] border border-white/5 rounded-3xl backdrop-blur-xl space-y-5">
        <!-- Temperature Matrix & Precision Slider -->
        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs text-gray-400 font-medium px-1">
            <span>溫度設定 Temperature</span>
            <span class="font-mono text-white font-bold">{{ dispenser.targetTemp.value }}°C</span>
          </div>
          <TempPresets
            :target-temp="dispenser.targetTemp.value"
            :presets="dispenser.tempPresets"
            :disabled="dispenser.isDispensing.value"
            :theme-color="dispenser.themeColor.value"
            @select-temp="dispenser.setPresetTemp"
            @update-temp="(val) => dispenser.setPresetTemp(val)"
          />
        </div>

        <!-- Volume Presets -->
        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs text-gray-400 font-medium px-1">
            <span>出水量設定 Volume</span>
            <span class="font-mono text-white font-bold">{{ dispenser.isContinuous.value ? '自由出水' : dispenser.targetVolume.value + ' ml' }}</span>
          </div>
          <VolumeSelector
            :target-volume="dispenser.targetVolume.value"
            :is-continuous="dispenser.isContinuous.value"
            :disabled="dispenser.isDispensing.value"
            :theme-color="dispenser.themeColor.value"
            @select-volume="dispenser.setPresetVolume"
          />
        </div>

        <!-- Master Core Dispense / Emergency Stop Button -->
        <div class="pt-2">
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
    </div>
  `
});
