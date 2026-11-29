/**
 * @file DashboardPanels.js
 * Switchable Simple & Legible Control Panels (5 New Styles) + Theme & Voice Modal.
 * Shares the single useDispenser safety state machine (>45C scald lock, STOP priority, RF & Filter status).
 */

import { defineComponent, ref, computed, watch, onUnmounted } from 'vue';
import DispenseCoreButton from './DispenseCoreButton.js';
import { audioHaptics } from '../assets/audio-haptics.js';
import { DASHBOARD_STYLES } from '../composables/useDispenser.js';

export function getThemeColorForTemp(temp) {
  const t = Number(temp) || 30;
  if (t < 50) return '#00E5FF';
  if (t < 70) return '#FFB300';
  return '#FF3D57';
}

export function getStateLabelZh(state) {
  switch (state) {
    case 'HEATING': return '高溫加熱中，請稍候';
    case 'DISPENSING': return '正在出水中';
    case 'STOPPED': return '已停止出水';
    case 'ERROR': return '系統狀態異常';
    default: return '待命準備就緒';
  }
}

export function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

export function describeArc(cx, cy, r, startAngle, endAngle) {
  const span = Math.abs(endAngle - startAngle);
  if (span < 0.2) return '';
  const safeEnd = span >= 359.9 ? startAngle + 359.8 : endAngle;
  const start = polarToCartesian(cx, cy, r, safeEnd);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = safeEnd - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function useHoldUnlock() {
  const activeHoldId = ref(null);
  const holdProgress = ref(0);
  const shortTapId = ref(null);
  let holdTimer = null;
  let holdStartMs = 0;
  let shortHintTimer = null;

  function clearHold() {
    if (holdTimer) {
      clearInterval(holdTimer);
      holdTimer = null;
    }
    activeHoldId.value = null;
    holdProgress.value = 0;
  }

  function startHold(id, needsLock, onWakeup, onCompleted, onInstant) {
    if (!needsLock) {
      if (onInstant) onInstant();
      return;
    }
    if (onWakeup) onWakeup();
    if (shortHintTimer) {
      clearTimeout(shortHintTimer);
      shortHintTimer = null;
    }
    shortTapId.value = null;
    holdStartMs = Date.now();
    activeHoldId.value = id;
    holdProgress.value = 0;
    audioHaptics.hapticTick();

    if (holdTimer) clearInterval(holdTimer);
    holdTimer = setInterval(() => {
      const elapsed = Date.now() - holdStartMs;
      const pct = Math.min(100, Math.round((elapsed / 1000) * 100));
      holdProgress.value = pct;
      if (pct >= 100) {
        clearHold();
        audioHaptics.hapticUnlockSuccess();
        audioHaptics.playSuccess();
        if (onCompleted) onCompleted();
      }
    }, 20);
  }

  function cancelHold(id) {
    if (activeHoldId.value !== id && activeHoldId.value !== null) return;
    if (holdTimer) {
      const elapsed = Date.now() - holdStartMs;
      clearHold();
      if (elapsed < 900) {
        shortTapId.value = id;
        audioHaptics.hapticEmergency();
        if (shortHintTimer) clearTimeout(shortHintTimer);
        shortHintTimer = setTimeout(() => {
          shortTapId.value = null;
        }, 2200);
      }
    }
  }

  onUnmounted(clearHold);

  return {
    activeHoldId,
    holdProgress,
    shortTapId,
    startHold,
    cancelHold,
    clearHold
  };
}

export const StatusMiniBar = defineComponent({
  name: 'StatusMiniBar',
  props: {
    dispenser: { type: Object, required: true },
    compact: { type: Boolean, default: false }
  },
  emits: ['open-engineering', 'open-preset-editor', 'open-recipes', 'open-style-modal'],
  template: `
    <div class="w-full space-y-1.5 select-none">
      <div class="w-full flex flex-wrap items-center justify-between gap-1.5 text-xs text-gray-400 border-b border-white/10 pb-1.5 px-1">
        <div class="flex items-center space-x-2">
          <div class="flex items-center space-x-1" title="2.4GHz 射頻訊號品質">
            <span class="text-gray-400">RF</span>
            <div class="flex items-end space-x-0.5 h-3">
              <span
                v-for="bar in 5"
                :key="bar"
                class="w-1 rounded-sm transition-all"
                :class="bar <= dispenser.telemetry.rf_link_quality ? 'bg-cyan-400 shadow-[0_0_4px_rgba(34,211,238,0.5)]' : 'bg-gray-700'"
                :style="{ height: (bar * 20) + '%' }"
              ></span>
            </div>
          </div>
          <div class="flex items-center space-x-1">
            <span class="text-gray-400">濾芯</span>
            <div v-if="!dispenser.isFilterExpired.value" class="flex items-center space-x-0.5 font-mono">
              <span
                v-for="bar in 4"
                :key="bar"
                class="w-2 h-2 rounded-sm inline-block"
                :class="bar <= dispenser.filterBars.value ? (dispenser.filterBars.value === 1 ? 'bg-amber-400' : 'bg-cyan-400') : 'bg-gray-800 border border-gray-700'"
              ></span>
            </div>
            <button
              v-else
              @click="$emit('open-engineering', 'filter')"
              class="px-1.5 py-0.5 text-[10px] font-bold rounded bg-red-500/20 text-red-400 border border-red-500/50 animate-pulse cursor-pointer"
            >⚠️ 換濾芯</button>
            <span class="text-[11px] font-mono text-cyan-300">{{ dispenser.totalDispensedLText.value }}</span>
          </div>
        </div>

        <div v-if="!compact" class="flex items-center space-x-1.5">
          <button
            @click="$emit('open-preset-editor', 'temp')"
            class="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-cyan-300 cursor-pointer transition"
          >✏️ 自訂卡</button>
          <button
            @click="$emit('open-recipes')"
            class="px-2 py-0.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] text-amber-300 cursor-pointer transition"
          >☕ 腳本</button>
        </div>
      </div>

      <div
        v-if="dispenser.isFilterExpired.value"
        class="w-full p-2 bg-gradient-to-r from-red-950/80 via-amber-950/60 to-red-950/80 border border-red-500/70 rounded-xl flex items-center justify-between text-[11px] text-red-200 animate-pulse"
      >
        <span><strong>⚠️ 更換濾芯提示：</strong>主機濾芯壽命耗盡，請更換新濾芯</span>
        <button
          @click="$emit('open-engineering', 'filter')"
          class="px-2 py-0.5 bg-red-600 text-white font-bold rounded text-[10px] whitespace-nowrap cursor-pointer"
        >重設 ➔</button>
      </div>
    </div>
  `
});

// =====================================================================
// 款式 1：極速直出九宮格 (One-Tap Express Tiles)
// =====================================================================
const EXPRESS_DEFAULT_CUPS = [300, 180, 250, 300, 300, 500];

export const ExpressPanel = defineComponent({
  name: 'ExpressPanel',
  components: { StatusMiniBar },
  props: {
    dispenser: { type: Object, required: true }
  },
  emits: ['open-engineering', 'open-preset-editor', 'open-recipes'],
  setup(props) {
    const cupOverride = ref('auto'); // 'auto' | 150 | 300 | 500
    const activeTileIdx = ref(null);
    const hold = useHoldUnlock();

    const tiles = computed(() => {
      return props.dispenser.tempPresets.value.map((p, idx) => {
        const vol = cupOverride.value === 'auto'
          ? (EXPRESS_DEFAULT_CUPS[idx] || props.dispenser.targetVolume.value || 300)
          : Number(cupOverride.value);
        return {
          idx,
          temp: p.temp,
          name: p.name,
          vol,
          color: getThemeColorForTemp(p.temp),
          locked: props.dispenser.scaldLockEnabled.value && p.temp > 45
        };
      });
    });

    const liveProgressPct = computed(() => {
      if (props.dispenser.isContinuous.value) return 100;
      const target = Math.max(1, props.dispenser.targetVolume.value || 300);
      return Math.min(100, Math.round(((props.dispenser.telemetry.dispensed_ml || 0) / target) * 100));
    });

    function dispatchTile(tile, needsAuth) {
      if (props.dispenser.isDispensing.value) return;
      activeTileIdx.value = tile.idx;
      props.dispenser.setPresetTemp(tile.temp);
      props.dispenser.setPresetVolume(tile.vol);
      if (needsAuth) {
        props.dispenser.grantScaldAuthorization({ silentVoice: true });
      }
      props.dispenser.triggerDispense();
    }

    function onTileDown(tile) {
      if (!tile.locked) return;
      if (props.dispenser.isDispensing.value || (props.dispenser.recipeRunner.value && props.dispenser.recipeRunner.value.isRecipeRunning)) {
        return;
      }
      hold.startHold(
        'tile-' + tile.idx,
        true,
        () => props.dispenser.wakeUpHost(),
        () => dispatchTile(tile, true),
        null
      );
    }

    function onTileClick(tile) {
      if (tile.locked) return;
      if (props.dispenser.isDispensing.value || (props.dispenser.recipeRunner.value && props.dispenser.recipeRunner.value.isRecipeRunning)) {
        return;
      }
      dispatchTile(tile, false);
    }

    function startContinuousCool() {
      if (props.dispenser.isDispensing.value) return;
      activeTileIdx.value = 'continuous';
      props.dispenser.setPresetTemp(30);
      props.dispenser.setPresetVolume('CONTINUOUS');
      props.dispenser.triggerDispense();
    }

    return {
      cupOverride,
      tiles,
      activeTileIdx,
      liveProgressPct,
      hold,
      onTileDown,
      onTileClick,
      startContinuousCool,
      getStateLabelZh
    };
  },
  template: `
    <div class="w-full max-w-2xl mx-auto px-3 sm:px-5 py-2 sm:py-4 flex flex-col space-y-3 select-none">
      <StatusMiniBar
        :dispenser="dispenser"
        @open-engineering="(t) => $emit('open-engineering', t)"
        @open-preset-editor="(t) => $emit('open-preset-editor', t)"
        @open-recipes="$emit('open-recipes')"
      />

      <!-- High-Contrast Live Readout Header -->
      <div
        class="w-full rounded-2xl border bg-black/50 backdrop-blur-xl px-4 py-3 flex items-center justify-between transition-all"
        :style="{ borderColor: dispenser.themeColor.value + '55', boxShadow: '0 0 28px ' + dispenser.themeColor.value + '18' }"
      >
        <div>
          <div class="text-xs font-bold tracking-wide" :style="{ color: dispenser.themeColor.value }">
            {{ getStateLabelZh(dispenser.telemetry.state) }}
          </div>
          <div class="text-xs text-gray-400 mt-0.5">
            {{ dispenser.isDispensing.value ? '設定目標 ' + dispenser.targetTemp.value + '°C · ' + (dispenser.isContinuous.value ? '連續出水' : dispenser.targetVolume.value + ' ml') : '點低溫卡直接出 · 熱水卡按住 1 秒直接出' }}
          </div>
        </div>
        <div class="text-right font-mono tabular-nums">
          <div class="text-3xl sm:text-4xl font-black text-white leading-none">
            {{ dispenser.isDispensing.value ? dispenser.telemetry.dispensed_ml : dispenser.targetTemp.value }}
            <span class="text-base font-bold" :style="{ color: dispenser.themeColor.value }">{{ dispenser.isDispensing.value ? 'ml' : '°C' }}</span>
          </div>
        </div>
      </div>

      <!-- Cup Override Filter Bar -->
      <div class="flex items-center justify-between bg-white/[0.03] border border-white/10 rounded-xl px-3 py-1.5 text-xs">
        <span class="text-gray-400 font-medium">預設杯量：</span>
        <div class="flex items-center space-x-1.5">
          <button
            v-for="opt in [{k:'auto',l:'智慧搭配'},{k:150,l:'150ml'},{k:300,l:'300ml'},{k:500,l:'500ml'}]"
            :key="opt.k"
            :disabled="dispenser.isDispensing.value"
            @click="cupOverride = opt.k"
            class="px-2.5 py-1 rounded-lg font-bold transition cursor-pointer disabled:opacity-40"
            :class="cupOverride === opt.k ? 'bg-cyan-500 text-black shadow' : 'bg-white/5 text-gray-300 hover:bg-white/10'"
          >{{ opt.l }}</button>
        </div>
      </div>

      <!-- 2x3 / 3x2 Express Tile Grid -->
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5">
        <button
          v-for="tile in tiles"
          :key="tile.idx"
          :disabled="dispenser.isDispensing.value && activeTileIdx !== tile.idx"
          @click.stop="onTileClick(tile)"
          @pointerdown.stop="onTileDown(tile)"
          @pointerup.stop="hold.cancelHold('tile-' + tile.idx)"
          @pointerleave.stop="hold.cancelHold('tile-' + tile.idx)"
          @pointercancel.stop="hold.cancelHold('tile-' + tile.idx)"
          @contextmenu.prevent
          class="relative overflow-hidden rounded-2xl border-2 p-3.5 sm:p-4 min-h-[108px] sm:min-h-[124px] flex flex-col justify-between text-left transition-all cursor-pointer active:scale-[0.97] disabled:opacity-40"
          :style="{
            backgroundColor: tile.color + '12',
            borderColor: (dispenser.isDispensing.value && activeTileIdx === tile.idx) ? tile.color : tile.color + '55',
            boxShadow: (dispenser.isDispensing.value && activeTileIdx === tile.idx) ? '0 0 28px ' + tile.color + '55' : 'none'
          }"
        >
          <!-- Hold-to-unlock progress fill OR active dispensing fluid fill -->
          <div
            v-if="hold.activeHoldId.value === 'tile-' + tile.idx"
            class="absolute inset-y-0 left-0 bg-amber-400/35 pointer-events-none transition-all duration-75"
            :style="{ width: hold.holdProgress.value + '%' }"
          ></div>
          <div
            v-else-if="dispenser.isDispensing.value && activeTileIdx === tile.idx"
            class="absolute bottom-0 inset-x-0 pointer-events-none transition-all duration-200"
            :style="{ height: liveProgressPct + '%', backgroundColor: tile.color + '30' }"
          ></div>

          <div class="relative z-10 flex items-center justify-between w-full">
            <span class="text-base sm:text-lg font-black text-white">{{ tile.name }}</span>
            <span class="text-xs px-1.5 py-0.5 rounded-md font-bold" :style="{ backgroundColor: tile.color + '25', color: tile.color }">
              {{ tile.locked ? '🔒 長按' : '▶ 直出' }}
            </span>
          </div>

          <div class="relative z-10 flex items-baseline justify-between w-full mt-2 font-mono tabular-nums">
            <span class="text-2xl sm:text-3xl font-black" :style="{ color: tile.color }">{{ tile.temp }}°C</span>
            <span class="text-sm sm:text-base font-extrabold text-white/90">{{ tile.vol }} <span class="text-xs text-gray-400">ml</span></span>
          </div>

          <div v-if="hold.shortTapId.value === 'tile-' + tile.idx" class="relative z-10 text-[11px] font-bold text-amber-300 mt-1 animate-bounce">
            請按住卡片 1 秒啟動熱水
          </div>
          <div v-else-if="dispenser.isDispensing.value && activeTileIdx === tile.idx" class="relative z-10 text-xs font-mono font-bold text-white mt-1">
            {{ dispenser.telemetry.dispensed_ml }} / {{ tile.vol }} ml ({{ liveProgressPct }}%)
          </div>
        </button>
      </div>

      <!-- Bottom Action: Emergency STOP or Continuous Cool -->
      <button
        v-if="dispenser.recipeRunner.value && dispenser.recipeRunner.value.isRecipeRunning"
        @click.stop="dispenser.stopRecipe"
        class="w-full py-5 rounded-2xl font-black text-xl tracking-wider text-white bg-gradient-to-r from-red-600 via-rose-600 to-red-700 border-2 border-red-400 shadow-[0_0_35px_rgba(239,68,68,0.65)] animate-pulse cursor-pointer"
      >⏹ 中斷調飲腳本 STOP</button>
      <button
        v-else-if="dispenser.isDispensing.value"
        @click.stop="dispenser.triggerEmergencyStop('USER_CLICK')"
        class="w-full py-5 rounded-2xl font-black text-xl tracking-wider text-white bg-gradient-to-r from-red-600 via-rose-600 to-red-700 border-2 border-red-400 shadow-[0_0_35px_rgba(239,68,68,0.65)] animate-pulse cursor-pointer"
      >⏹ 停止出水 STOP ({{ dispenser.telemetry.dispensed_ml }} ml)</button>
      <button
        v-else
        @click.stop="startContinuousCool"
        class="w-full py-4 rounded-2xl font-extrabold text-base tracking-wide text-cyan-200 bg-cyan-950/40 hover:bg-cyan-900/50 border border-cyan-400/50 transition active:scale-[0.98] cursor-pointer"
      >♾️ 連續常溫出水（60秒自動保護，再按下方紅鈕停止）</button>
    </div>
  `
});

// =====================================================================
// 款式 2：孝親／夜間大字極簡版 (High-Contrast Big-Type)
// =====================================================================
export const SeniorPanel = defineComponent({
  name: 'SeniorPanel',
  components: { StatusMiniBar },
  props: {
    dispenser: { type: Object, required: true }
  },
  emits: ['open-engineering', 'open-preset-editor', 'open-recipes'],
  setup(props) {
    const hold = useHoldUnlock();

    const fourTemps = computed(() => {
      const list = props.dispenser.tempPresets.value || [];
      const picks = [0, 1, 3, 5].map(i => list[i]).filter(Boolean);
      return picks.length ? picks : list.slice(0, 4);
    });

    const threeVols = computed(() =>
      (props.dispenser.volumePresets.value || []).slice(0, 3).map(v =>
        typeof v === 'object' ? v : { vol: v, name: v + ' 毫升' }
      )
    );

    const zhStatus = computed(() => {
      if (props.dispenser.telemetry.state === 'HEATING') return '正在加熱熱水，請稍候';
      if (props.dispenser.telemetry.state === 'DISPENSING') return '正在出水中';
      if (props.dispenser.telemetry.state === 'STOPPED') return '出水已經停止';
      if (props.dispenser.telemetry.state === 'ERROR') return '請檢查飲水機狀態';
      return '準備好了，請選水溫與杯量';
    });

    function onMainHoldStart() {
      if (props.dispenser.isDispensing.value) return;
      hold.startHold(
        'senior-unlock',
        true,
        () => props.dispenser.wakeUpHost(),
        () => {
          props.dispenser.grantScaldAuthorization({ silentVoice: true });
          props.dispenser.triggerDispense();
        },
        () => props.dispenser.triggerDispense()
      );
    }

    return {
      hold,
      fourTemps,
      threeVols,
      zhStatus,
      onMainHoldStart,
      getThemeColorForTemp
    };
  },
  template: `
    <div class="w-full max-w-xl mx-auto px-3 sm:px-5 py-2 sm:py-4 flex flex-col space-y-3.5 select-none">
      <StatusMiniBar
        :dispenser="dispenser"
        :compact="true"
        @open-engineering="(t) => $emit('open-engineering', t)"
      />

      <!-- Oversized High-Contrast Readout Card -->
      <div
        class="w-full rounded-3xl border-2 bg-black/70 px-5 py-5 text-center space-y-2 transition-all"
        :style="{ borderColor: dispenser.themeColor.value }"
      >
        <div
          class="inline-block px-4 py-1 rounded-full text-sm sm:text-base font-black"
          :style="{ backgroundColor: dispenser.themeColor.value + '25', color: dispenser.themeColor.value }"
        >{{ zhStatus }}</div>

        <div class="flex items-baseline justify-center space-x-2 font-mono tabular-nums">
          <span class="text-6xl sm:text-7xl font-black text-white leading-none">
            {{ dispenser.isDispensing.value ? dispenser.telemetry.dispensed_ml : dispenser.targetTemp.value }}
          </span>
          <span class="text-2xl sm:text-3xl font-black" :style="{ color: dispenser.themeColor.value }">
            {{ dispenser.isDispensing.value ? '毫升' : '度' }}
          </span>
        </div>

        <div class="text-lg sm:text-xl font-bold text-gray-200">
          {{ dispenser.isDispensing.value
            ? ('目標 ' + dispenser.targetTemp.value + ' 度 · ' + (dispenser.isContinuous.value ? '連續出水' : dispenser.targetVolume.value + ' 毫升'))
            : ('每次出水：' + (dispenser.isContinuous.value ? '連續放水' : dispenser.targetVolume.value + ' 毫升')) }}
        </div>
      </div>

      <!-- 2x2 Big Temperature Grid -->
      <div class="grid grid-cols-2 gap-3">
        <button
          v-for="(item, idx) in fourTemps"
          :key="idx"
          :disabled="dispenser.isDispensing.value"
          @click="dispenser.setPresetTemp(item.temp)"
          class="min-h-[76px] sm:min-h-[86px] rounded-2xl border-2 px-4 py-3 flex items-center justify-between transition active:scale-95 cursor-pointer disabled:opacity-40"
          :style="{
            backgroundColor: ((item.temp <= 30 && dispenser.targetTemp.value <= 30) || dispenser.targetTemp.value === item.temp) ? getThemeColorForTemp(item.temp) + '26' : 'rgba(255,255,255,0.04)',
            borderColor: ((item.temp <= 30 && dispenser.targetTemp.value <= 30) || dispenser.targetTemp.value === item.temp) ? getThemeColorForTemp(item.temp) : 'rgba(255,255,255,0.14)'
          }"
        >
          <span class="text-xl sm:text-2xl font-black text-white">{{ item.name }}</span>
          <span class="text-2xl sm:text-3xl font-black font-mono" :style="{ color: getThemeColorForTemp(item.temp) }">{{ item.temp }}°</span>
        </button>
      </div>

      <!-- 1x3 Big Cup Volume Grid -->
      <div class="grid grid-cols-3 gap-2.5 sm:gap-3">
        <button
          v-for="(v, idx) in threeVols"
          :key="idx"
          :disabled="dispenser.isDispensing.value"
          @click="dispenser.setPresetVolume(v.vol)"
          class="min-h-[72px] rounded-2xl border-2 px-2 py-2.5 flex flex-col items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-40"
          :class="(!dispenser.isContinuous.value && !dispenser.isCustomVolume.value && dispenser.targetVolume.value === v.vol)
            ? 'bg-cyan-500/20 border-cyan-400 text-white'
            : 'bg-white/[0.04] border-white/15 text-gray-200'"
        >
          <span class="text-base sm:text-lg font-black">{{ v.name }}</span>
          <span class="text-lg sm:text-xl font-black font-mono text-cyan-300">{{ v.vol }} ml</span>
        </button>
      </div>

      <!-- Oversized Tactile Primary Button -->
      <button
        v-if="dispenser.recipeRunner.value && dispenser.recipeRunner.value.isRecipeRunning"
        @click.stop="dispenser.stopRecipe"
        class="w-full min-h-[84px] rounded-3xl bg-red-600 hover:bg-red-500 border-2 border-red-300 text-white text-2xl sm:text-3xl font-black shadow-[0_0_40px_rgba(239,68,68,0.6)] animate-pulse cursor-pointer"
      >⏹ 馬上停止</button>
      <button
        v-else-if="dispenser.isDispensing.value"
        @click.stop="dispenser.triggerEmergencyStop('USER_CLICK')"
        class="w-full min-h-[84px] rounded-3xl bg-red-600 hover:bg-red-500 border-2 border-red-300 text-white text-2xl sm:text-3xl font-black shadow-[0_0_40px_rgba(239,68,68,0.6)] animate-pulse cursor-pointer"
      >⏹ 馬上停水</button>
      <div v-else-if="dispenser.isLocked.value" class="w-full space-y-1.5">
        <button
          @pointerdown.stop="onMainHoldStart"
          @pointerup.stop="hold.cancelHold('senior-unlock')"
          @pointerleave.stop="hold.cancelHold('senior-unlock')"
          @pointercancel.stop="hold.cancelHold('senior-unlock')"
          @contextmenu.prevent
          class="relative overflow-hidden w-full min-h-[84px] rounded-3xl border-2 border-amber-400 bg-amber-950/60 text-white text-xl sm:text-2xl font-black shadow-[0_0_30px_rgba(245,158,11,0.35)] cursor-pointer"
        >
          <div class="absolute inset-y-0 left-0 bg-gradient-to-r from-amber-500/60 to-rose-500/70 pointer-events-none transition-all duration-75" :style="{ width: hold.holdProgress.value + '%' }"></div>
          <span class="relative z-10">
            {{ hold.activeHoldId.value === 'senior-unlock' ? '按住不放 解鎖中 ' + hold.holdProgress.value + '%' : '🔒 按住 1 秒放熱水 (' + dispenser.targetTemp.value + '度)' }}
          </span>
        </button>
        <div v-if="hold.shortTapId.value === 'senior-unlock'" class="text-center text-base font-black text-amber-300 animate-bounce">
          ⚠️ 滾燙熱水請「按住不放 1 秒」才會出水
        </div>
      </div>
      <button
        v-else
        @click.stop="dispenser.triggerDispense"
        class="w-full min-h-[84px] rounded-3xl border-2 text-2xl sm:text-3xl font-black text-white shadow-2xl active:scale-95 transition cursor-pointer"
        :style="{ backgroundColor: dispenser.themeColor.value + '28', borderColor: dispenser.themeColor.value }"
      >▶ 點我開始出水</button>
    </div>
  `
});

// =====================================================================
// 款式 3：超跑雙環指針儀表 (Chrono Twin-Dial Cockpit)
// =====================================================================
export const ChronoPanel = defineComponent({
  name: 'ChronoPanel',
  components: { StatusMiniBar, DispenseCoreButton },
  props: {
    dispenser: { type: Object, required: true }
  },
  emits: ['open-engineering', 'open-preset-editor', 'open-recipes'],
  setup(props) {
    const SWEEP_START = -125;
    const SWEEP_END = 125;

    const displayedTemp = computed(() =>
      props.dispenser.isDispensing.value ? props.dispenser.telemetry.current_temp : props.dispenser.targetTemp.value
    );

    const tempRatio = computed(() => Math.max(0, Math.min(1, (displayedTemp.value - 20) / 80)));
    const tempAngle = computed(() => SWEEP_START + tempRatio.value * (SWEEP_END - SWEEP_START));
    const tempTrackArc = computed(() => describeArc(100, 100, 74, SWEEP_START, SWEEP_END));
    const tempFillArc = computed(() => describeArc(100, 100, 74, SWEEP_START, tempAngle.value));
    const tempNeedleTip = computed(() => polarToCartesian(100, 100, 56, tempAngle.value));

    const flowRatio = computed(() => {
      if (props.dispenser.isDispensing.value) {
        if (props.dispenser.isContinuous.value) return 0.72;
        return Math.max(0, Math.min(1, (props.dispenser.telemetry.dispensed_ml || 0) / Math.max(1, props.dispenser.targetVolume.value)));
      }
      if (props.dispenser.isContinuous.value) return 1.0;
      return Math.max(0.08, Math.min(1, (props.dispenser.targetVolume.value || 300) / 1000));
    });
    const flowAngle = computed(() => SWEEP_START + flowRatio.value * (SWEEP_END - SWEEP_START));
    const flowTrackArc = computed(() => describeArc(100, 100, 74, SWEEP_START, SWEEP_END));
    const flowFillArc = computed(() => describeArc(100, 100, 74, SWEEP_START, flowAngle.value));
    const flowNeedleTip = computed(() => polarToCartesian(100, 100, 56, flowAngle.value));

    function stepTemp(delta) {
      if (props.dispenser.isDispensing.value) return;
      const next = Math.min(98, Math.max(25, props.dispenser.targetTemp.value + delta));
      props.dispenser.setPresetTemp(next);
    }

    function stepVol(delta) {
      if (props.dispenser.isDispensing.value) return;
      const base = props.dispenser.isContinuous.value ? 300 : (props.dispenser.targetVolume.value || 300);
      if (props.dispenser.updateCustomVolume) {
        props.dispenser.updateCustomVolume(base + delta);
      } else {
        props.dispenser.setPresetVolume(Math.max(50, Math.min(9999, Math.round(base + delta))));
      }
    }

    const normVolPresets = computed(() =>
      (props.dispenser.volumePresets.value || []).map(v => typeof v === 'object' ? v : { vol: v, name: v + 'ml' })
    );

    return {
      displayedTemp,
      tempTrackArc,
      tempFillArc,
      tempNeedleTip,
      flowTrackArc,
      flowFillArc,
      flowNeedleTip,
      flowRatio,
      normVolPresets,
      stepTemp,
      stepVol,
      getStateLabelZh
    };
  },
  template: `
    <div class="w-full max-w-4xl mx-auto px-3 sm:px-5 py-2 sm:py-4 flex flex-col space-y-3.5 select-none">
      <StatusMiniBar
        :dispenser="dispenser"
        @open-engineering="(t) => $emit('open-engineering', t)"
        @open-preset-editor="(t) => $emit('open-preset-editor', t)"
        @open-recipes="$emit('open-recipes')"
      />

      <!-- Twin Cockpit Analog+Digital Dials -->
      <div class="grid grid-cols-2 gap-3 sm:gap-5">
        <!-- Left Dial: Thermal Tachometer -->
        <div class="relative rounded-3xl bg-white/[0.025] border border-white/10 p-3 sm:p-5 flex flex-col items-center justify-center backdrop-blur-xl">
          <div class="text-[10px] sm:text-xs font-mono tracking-widest text-gray-400 uppercase mb-1">THERMAL DIAL · 水溫</div>
          <svg viewBox="0 0 200 175" class="w-full max-w-[205px]">
            <path :d="tempTrackArc" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="10" stroke-linecap="round" />
            <path v-if="tempFillArc" :d="tempFillArc" fill="none" :stroke="dispenser.themeColor.value" stroke-width="10" stroke-linecap="round" class="transition-all duration-200" />
            <line x1="100" y1="100" :x2="tempNeedleTip.x" :y2="tempNeedleTip.y" :stroke="dispenser.themeColor.value" stroke-width="3.5" stroke-linecap="round" class="transition-all duration-200" />
            <circle cx="100" cy="100" r="7" fill="#0F172A" :stroke="dispenser.themeColor.value" stroke-width="3" />
            <text x="100" y="138" text-anchor="middle" fill="#FFFFFF" class="font-mono font-black" style="font-size:28px">{{ displayedTemp }}°</text>
            <text x="100" y="158" text-anchor="middle" fill="#94A3B8" class="font-mono" style="font-size:11px">目標 {{ dispenser.targetTemp.value }}°C</text>
          </svg>
        </div>

        <!-- Right Dial: Flow Volume Meter -->
        <div class="relative rounded-3xl bg-white/[0.025] border border-white/10 p-3 sm:p-5 flex flex-col items-center justify-center backdrop-blur-xl">
          <div class="text-[10px] sm:text-xs font-mono tracking-widest text-gray-400 uppercase mb-1">FLOW METER · 水量</div>
          <svg viewBox="0 0 200 175" class="w-full max-w-[205px]">
            <path :d="flowTrackArc" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="10" stroke-linecap="round" />
            <path v-if="flowFillArc" :d="flowFillArc" fill="none" stroke="#38BDF8" stroke-width="10" stroke-linecap="round" class="transition-all duration-150" />
            <line x1="100" y1="100" :x2="flowNeedleTip.x" :y2="flowNeedleTip.y" stroke="#38BDF8" stroke-width="3.5" stroke-linecap="round" class="transition-all duration-150" />
            <circle cx="100" cy="100" r="7" fill="#0F172A" stroke="#38BDF8" stroke-width="3" />
            <text x="100" y="138" text-anchor="middle" fill="#FFFFFF" class="font-mono font-black" style="font-size:28px">
              {{ dispenser.isDispensing.value ? dispenser.telemetry.dispensed_ml : (dispenser.isContinuous.value ? '∞' : dispenser.targetVolume.value) }}
            </text>
            <text x="100" y="158" text-anchor="middle" fill="#94A3B8" class="font-mono" style="font-size:11px">
              {{ dispenser.isDispensing.value ? ('目標 ' + (dispenser.isContinuous.value ? '連續' : dispenser.targetVolume.value + 'ml')) : 'ml 目標' }}
            </text>
          </svg>
        </div>
      </div>

      <!-- Pit-Stop Compact Control Deck -->
      <div class="rounded-2xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <button :disabled="dispenser.isDispensing.value" @click="stepTemp(-1)" class="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-mono font-bold text-white cursor-pointer disabled:opacity-40">-1°</button>
          <div class="flex-1 grid grid-cols-6 gap-1">
            <button
              v-for="(item, idx) in dispenser.tempPresets.value"
              :key="idx"
              :disabled="dispenser.isDispensing.value"
              @click="dispenser.setPresetTemp(item.temp)"
              class="py-1.5 rounded-lg border text-center transition cursor-pointer disabled:opacity-40"
              :class="((item.temp <= 30 && dispenser.targetTemp.value <= 30) || dispenser.targetTemp.value === item.temp) ? 'bg-white/15 border-cyan-400 text-white font-black' : 'bg-black/30 border-white/10 text-gray-300'"
            >
              <div class="text-xs font-mono font-bold">{{ item.temp }}°</div>
              <div class="text-[9px] text-gray-400 truncate px-0.5">{{ item.name }}</div>
            </button>
          </div>
          <button :disabled="dispenser.isDispensing.value" @click="stepTemp(1)" class="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-mono font-bold text-white cursor-pointer disabled:opacity-40">+1°</button>
        </div>

        <div class="flex items-center justify-between gap-2">
          <button :disabled="dispenser.isDispensing.value" @click="stepVol(-50)" class="px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-mono font-bold text-white cursor-pointer disabled:opacity-40">-50</button>
          <div class="flex-1 grid grid-cols-4 gap-1.5">
            <button
              v-for="(v, idx) in normVolPresets"
              :key="idx"
              :disabled="dispenser.isDispensing.value"
              @click="dispenser.setPresetVolume(v.vol)"
              class="py-1.5 rounded-lg border text-xs font-mono font-bold transition cursor-pointer disabled:opacity-40"
              :class="(!dispenser.isContinuous.value && !(dispenser.isCustomVolume && dispenser.isCustomVolume.value) && dispenser.targetVolume.value === v.vol) ? 'bg-cyan-500/20 border-cyan-400 text-white' : 'bg-black/30 border-white/10 text-gray-300'"
            >{{ v.vol }}ml</button>
            <button
              :disabled="dispenser.isDispensing.value"
              @click="dispenser.setPresetVolume('CONTINUOUS')"
              class="py-1.5 rounded-lg border text-xs font-bold transition cursor-pointer disabled:opacity-40"
              :class="dispenser.isContinuous.value ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200' : 'bg-black/30 border-white/10 text-gray-300'"
            >♾️ 連續</button>
          </div>
          <button :disabled="dispenser.isDispensing.value" @click="stepVol(50)" class="px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-mono font-bold text-white cursor-pointer disabled:opacity-40">+50</button>
        </div>
      </div>

      <DispenseCoreButton
        :is-dispensing="dispenser.isDispensing.value"
        :is-heating="dispenser.isHeating.value"
        :is-locked="dispenser.isLocked.value"
        :theme-color="dispenser.themeColor.value"
        :target-temp="dispenser.targetTemp.value"
        :recipe-runner="dispenser.recipeRunner.value"
        @start-dispense="dispenser.triggerDispense"
        @start-dispense-authorized="() => { dispenser.grantScaldAuthorization({ silentVoice: true }); dispenser.triggerDispense(); }"
        @stop-dispense="() => dispenser.triggerEmergencyStop('USER_CLICK')"
        @stop-recipe="dispenser.stopRecipe"
        @request-unlock="dispenser.grantScaldAuthorization"
        @request-wakeup="dispenser.wakeUpHost"
      />
    </div>
  `
});

// =====================================================================
// 款式 4：咖啡師精密電子秤台 (Barista Precision Scale)
// =====================================================================
export const BaristaPanel = defineComponent({
  name: 'BaristaPanel',
  components: { StatusMiniBar, DispenseCoreButton },
  props: {
    dispenser: { type: Object, required: true }
  },
  emits: ['open-engineering', 'open-preset-editor', 'open-recipes'],
  setup(props) {
    const elapsedMs = ref(0);
    const flowRate = ref('0.0');
    let brewTick = null;
    let brewStartedAt = 0;
    let lastSampleMs = 0;
    let lastSampleMl = 0;

    function startBrewTimer() {
      if (brewTick) return;
      brewStartedAt = Date.now();
      elapsedMs.value = 0;
      lastSampleMs = Date.now();
      lastSampleMl = props.dispenser.telemetry.dispensed_ml || 0;
      flowRate.value = '0.0';
      brewTick = setInterval(() => {
        const now = Date.now();
        elapsedMs.value = now - brewStartedAt;
        const dt = (now - lastSampleMs) / 1000;
        if (dt >= 0.5) {
          const curMl = props.dispenser.telemetry.dispensed_ml || 0;
          const dMl = curMl - lastSampleMl;
          if (dMl >= 0) {
            flowRate.value = (dMl / dt).toFixed(1);
          }
          lastSampleMs = now;
          lastSampleMl = curMl;
        }
      }, 100);
    }

    function stopBrewTimer() {
      if (brewTick) {
        clearInterval(brewTick);
        brewTick = null;
      }
      flowRate.value = '0.0';
    }

    function resetTimer() {
      if (!props.dispenser.isDispensing.value && !props.dispenser.recipeRunner.value.isRecipeRunning) {
        elapsedMs.value = 0;
      }
    }

    watch(
      () => props.dispenser.isDispensing.value || (props.dispenser.recipeRunner.value && props.dispenser.recipeRunner.value.isRecipeRunning),
      (active, prev) => {
        if (active && !prev) startBrewTimer();
        else if (!active && prev) stopBrewTimer();
      }
    );

    onUnmounted(stopBrewTimer);

    const formattedTime = computed(() => {
      const totalTenths = Math.floor(elapsedMs.value / 100);
      const tenths = totalTenths % 10;
      const totalSec = Math.floor(totalTenths / 10);
      const sec = totalSec % 60;
      const min = Math.floor(totalSec / 60);
      return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
    });

    const brewPct = computed(() => {
      if (props.dispenser.isContinuous.value) return props.dispenser.isDispensing.value ? 100 : 0;
      return Math.min(100, Math.round(((props.dispenser.telemetry.dispensed_ml || 0) / Math.max(1, props.dispenser.targetVolume.value)) * 100));
    });

    function stepTemp(delta) {
      if (props.dispenser.isDispensing.value) return;
      props.dispenser.setPresetTemp(Math.min(98, Math.max(25, props.dispenser.targetTemp.value + delta)));
    }

    function stepVol(delta) {
      if (props.dispenser.isDispensing.value) return;
      const base = props.dispenser.isContinuous.value ? 250 : (props.dispenser.targetVolume.value || 250);
      props.dispenser.updateCustomVolume(base + delta);
    }

    return {
      formattedTime,
      flowRate,
      brewPct,
      resetTimer,
      stepTemp,
      stepVol,
      getStateLabelZh
    };
  },
  template: `
    <div class="w-full max-w-2xl mx-auto px-3 sm:px-5 py-2 sm:py-4 flex flex-col space-y-3 select-none">
      <StatusMiniBar
        :dispenser="dispenser"
        @open-engineering="(t) => $emit('open-engineering', t)"
        @open-preset-editor="(t) => $emit('open-preset-editor', t)"
        @open-recipes="$emit('open-recipes')"
      />

      <!-- OLED Black-Mirror Scale Display -->
      <div class="rounded-3xl bg-black/80 border border-white/15 p-4 sm:p-5 space-y-3 shadow-2xl">
        <div class="flex items-center justify-between text-xs font-mono">
          <span class="px-2 py-0.5 rounded-full font-bold" :style="{ backgroundColor: dispenser.themeColor.value + '22', color: dispenser.themeColor.value }">
            {{ (dispenser.recipeRunner.value && dispenser.recipeRunner.value.isRecipeRunning)
              ? ('☕ ' + dispenser.recipeRunner.value.activeRecipe.name + ' (' + (dispenser.recipeRunner.value.currentStepIndex + 1) + '/' + dispenser.recipeRunner.value.totalSteps + ')')
              : getStateLabelZh(dispenser.telemetry.state) }}
          </span>
          <div class="flex items-center space-x-2">
            <span class="text-gray-400">流速 <strong class="text-cyan-300">{{ flowRate }}</strong> ml/s</span>
            <button @click="resetTimer" class="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-gray-300 cursor-pointer">⟲ 歸零</button>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3 border-y border-white/10 py-3 font-mono tabular-nums">
          <div class="text-left border-r border-white/10 pr-3">
            <div class="text-[10px] tracking-widest text-gray-500 uppercase">TIMER · 計時</div>
            <div class="text-3xl sm:text-4xl font-black text-amber-300 mt-1">{{ formattedTime }}</div>
            <div v-if="dispenser.recipeRunner.value && dispenser.recipeRunner.value.isRecipeRunning && dispenser.recipeRunner.value.currentStep && dispenser.recipeRunner.value.currentStep.type === 'PAUSE'" class="text-xs text-amber-400 mt-0.5 font-bold">
              悶蒸倒數 {{ dispenser.recipeRunner.value.pauseRemainingSec }}s
            </div>
          </div>
          <div class="text-right pl-2">
            <div class="text-[10px] tracking-widest text-gray-500 uppercase">POURED · 注水量</div>
            <div class="text-3xl sm:text-4xl font-black text-white mt-1">
              {{ dispenser.telemetry.dispensed_ml }}<span class="text-sm text-cyan-400 ml-1">ml</span>
            </div>
            <div class="text-xs text-gray-400 mt-0.5">
              目標 {{ dispenser.isContinuous.value ? '連續' : dispenser.targetVolume.value + ' ml' }} · {{ dispenser.targetTemp.value }}°C
            </div>
          </div>
        </div>

        <div class="w-full h-2 rounded-full bg-white/10 overflow-hidden">
          <div class="h-full transition-all duration-150" :style="{ width: brewPct + '%', backgroundColor: dispenser.themeColor.value }"></div>
        </div>
      </div>

      <!-- Precision Steppers Row -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div class="rounded-2xl bg-white/[0.03] border border-white/10 p-2.5 space-y-2">
          <div class="flex items-center justify-between text-xs text-gray-400">
            <span>溫度微調</span>
            <strong class="font-mono text-white text-sm">{{ dispenser.targetTemp.value }}°C</strong>
          </div>
          <div class="grid grid-cols-4 gap-1.5 font-mono text-xs font-bold">
            <button :disabled="dispenser.isDispensing.value" @click="stepTemp(-5)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">-5°</button>
            <button :disabled="dispenser.isDispensing.value" @click="stepTemp(-1)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">-1°</button>
            <button :disabled="dispenser.isDispensing.value" @click="stepTemp(1)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">+1°</button>
            <button :disabled="dispenser.isDispensing.value" @click="stepTemp(5)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">+5°</button>
          </div>
        </div>

        <div class="rounded-2xl bg-white/[0.03] border border-white/10 p-2.5 space-y-2">
          <div class="flex items-center justify-between text-xs text-gray-400">
            <span>注水量微調</span>
            <strong class="font-mono text-white text-sm">{{ dispenser.isContinuous.value ? '連續' : dispenser.targetVolume.value + ' ml' }}</strong>
          </div>
          <div class="grid grid-cols-4 gap-1.5 font-mono text-xs font-bold">
            <button :disabled="dispenser.isDispensing.value" @click="stepVol(-50)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">-50</button>
            <button :disabled="dispenser.isDispensing.value" @click="stepVol(-10)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">-10</button>
            <button :disabled="dispenser.isDispensing.value" @click="stepVol(10)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">+10</button>
            <button :disabled="dispenser.isDispensing.value" @click="stepVol(50)" class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 cursor-pointer disabled:opacity-40">+50</button>
          </div>
        </div>
      </div>

      <!-- Pinned Top 3 Recipe Quick Triggers -->
      <div class="rounded-2xl bg-amber-950/15 border border-amber-500/25 p-2.5 space-y-1.5">
        <div class="flex items-center justify-between text-xs px-1">
          <span class="font-bold text-amber-300">☕ 一鍵沖煮配方捷徑</span>
          <button @click="$emit('open-recipes')" class="text-[11px] text-cyan-300 hover:underline cursor-pointer">全部腳本 ➔</button>
        </div>
        <div class="grid grid-cols-3 gap-1.5">
          <button
            v-for="rec in dispenser.recipes.value.slice(0, 3)"
            :key="rec.id"
            :disabled="dispenser.isDispensing.value || (dispenser.recipeRunner.value && dispenser.recipeRunner.value.isRecipeRunning)"
            @click="dispenser.startRecipe(rec)"
            class="p-2 rounded-xl bg-black/40 hover:bg-amber-500/15 border border-white/10 text-left transition cursor-pointer disabled:opacity-40"
          >
            <div class="text-xs font-bold text-white truncate">{{ rec.icon }} {{ rec.name }}</div>
            <div class="text-[10px] text-gray-400 truncate mt-0.5">{{ rec.steps.length }} 步驟</div>
          </button>
        </div>
      </div>

      <DispenseCoreButton
        :is-dispensing="dispenser.isDispensing.value"
        :is-heating="dispenser.isHeating.value"
        :is-locked="dispenser.isLocked.value"
        :theme-color="dispenser.themeColor.value"
        :target-temp="dispenser.targetTemp.value"
        :recipe-runner="dispenser.recipeRunner.value"
        @start-dispense="dispenser.triggerDispense"
        @start-dispense-authorized="() => { dispenser.grantScaldAuthorization({ silentVoice: true }); dispenser.triggerDispense(); }"
        @stop-dispense="() => dispenser.triggerEmergencyStop('USER_CLICK')"
        @stop-recipe="dispenser.stopRecipe"
        @request-unlock="dispenser.grantScaldAuthorization"
        @request-wakeup="dispenser.wakeUpHost"
      />
    </div>
  `
});

// =====================================================================
// 款式 5：單手拇指弧形飛輪 (Thumb-Arc Rotary Dial)
// =====================================================================
export const ThumbPanel = defineComponent({
  name: 'ThumbPanel',
  components: { StatusMiniBar },
  props: {
    dispenser: { type: Object, required: true }
  },
  emits: ['open-engineering', 'open-preset-editor', 'open-recipes'],
  setup(props) {
    const rotaryMode = ref('temp'); // 'temp' | 'vol'
    const arcSvgRef = ref(null);
    const dragging = ref(false);
    const hold = useHoldUnlock();

    const arcRatio = computed(() => {
      if (rotaryMode.value === 'temp') {
        return Math.max(0, Math.min(1, (props.dispenser.targetTemp.value - 25) / 73));
      }
      const vol = props.dispenser.isContinuous.value ? 1500 : (props.dispenser.targetVolume.value || 300);
      return Math.max(0, Math.min(1, (vol - 50) / 1450));
    });

    const knobAngle = computed(() => -90 + arcRatio.value * 180);
    const trackArcPath = describeArc(160, 145, 118, -90, 90);
    const activeArcPath = computed(() => describeArc(160, 145, 118, -90, knobAngle.value));
    const knobPos = computed(() => polarToCartesian(160, 145, 118, knobAngle.value));

    function applyPointerToArc(e) {
      if (props.dispenser.isDispensing.value || !arcSvgRef.value) return;
      const rect = arcSvgRef.value.getBoundingClientRect();
      const scaleX = 320 / Math.max(1, rect.width);
      const scaleY = 160 / Math.max(1, rect.height);
      const x = (e.clientX - rect.left) * scaleX - 160;
      const y = (e.clientY - rect.top) * scaleY - 145;
      // Left end (-160, 0) -> ratio 0; Top (0, -145) -> ratio 0.5; Right end (+160, 0) -> ratio 1
      let degFromLeft = (Math.atan2(-y, -x) * 180) / Math.PI;
      if (y > 20) degFromLeft = x < 0 ? 0 : 180;
      const clampedRatio = Math.max(0, Math.min(1, degFromLeft / 180));

      if (rotaryMode.value === 'temp') {
        const val = Math.round(25 + clampedRatio * 73);
        if (val !== props.dispenser.targetTemp.value) {
          props.dispenser.setPresetTemp(val);
        }
      } else {
        const val = Math.max(50, Math.min(1500, Math.round((50 + clampedRatio * 1450) / 10) * 10));
        if (val !== props.dispenser.targetVolume.value || props.dispenser.isContinuous.value) {
          props.dispenser.updateCustomVolume(val);
        }
      }
    }

    function onArcDown(e) {
      if (props.dispenser.isDispensing.value) return;
      dragging.value = true;
      if (e.currentTarget && e.currentTarget.setPointerCapture) {
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
      }
      applyPointerToArc(e);
    }

    function onArcMove(e) {
      if (!dragging.value) return;
      applyPointerToArc(e);
    }

    function onArcUp() {
      dragging.value = false;
    }

    function onThumbCoreDown() {
      if (props.dispenser.isDispensing.value || !props.dispenser.isLocked.value) return;
      hold.startHold(
        'thumb-core',
        true,
        () => props.dispenser.wakeUpHost(),
        () => {
          props.dispenser.grantScaldAuthorization({ silentVoice: true });
          props.dispenser.triggerDispense();
        },
        null
      );
    }

    function onThumbCoreClick() {
      if (props.dispenser.isDispensing.value || props.dispenser.isLocked.value) return;
      props.dispenser.triggerDispense();
    }

    const coreRingOffset = computed(() => {
      const c = 2 * Math.PI * 44;
      return c * (1 - hold.holdProgress.value / 100);
    });

    const thumbShortcuts = computed(() => {
      const tList = (props.dispenser.tempPresets && props.dispenser.tempPresets.value) || props.dispenser.tempPresets || [];
      if (rotaryMode.value === 'temp') {
        return [0, 1, 3, 5].map(i => tList[i]).filter(Boolean);
      }
      const vList = (props.dispenser.volumePresets && props.dispenser.volumePresets.value) || props.dispenser.volumePresets || [];
      return [
        ...vList.slice(0, 3).map(v => {
          const volNum = typeof v === 'object' ? v.vol : v;
          return { label: volNum + 'ml', vol: volNum };
        }),
        { label: '♾️ 連續', vol: 'CONTINUOUS' }
      ];
    });

    return {
      rotaryMode,
      arcSvgRef,
      trackArcPath,
      activeArcPath,
      knobPos,
      onArcDown,
      onArcMove,
      onArcUp,
      onThumbCoreDown,
      onThumbCoreClick,
      hold,
      coreRingOffset,
      thumbShortcuts,
      getStateLabelZh
    };
  },
  template: `
    <div class="w-full max-w-md mx-auto px-3 py-2 flex flex-col justify-between space-y-3 select-none">
      <StatusMiniBar
        :dispenser="dispenser"
        :compact="true"
        @open-engineering="(t) => $emit('open-engineering', t)"
      />

      <!-- Top Ultra-Clear Long-Distance Readout Deck -->
      <div
        class="w-full rounded-3xl border bg-black/60 px-5 py-4 text-center space-y-1.5 backdrop-blur-xl"
        :style="{ borderColor: dispenser.themeColor.value + '50', boxShadow: '0 0 32px ' + dispenser.themeColor.value + '20' }"
      >
        <div class="text-xs font-bold" :style="{ color: dispenser.themeColor.value }">{{ getStateLabelZh(dispenser.telemetry.state) }}</div>
        <div class="flex items-baseline justify-center space-x-3 font-mono tabular-nums">
          <div class="text-5xl font-black text-white">
            {{ dispenser.isDispensing.value ? dispenser.telemetry.dispensed_ml : dispenser.targetTemp.value }}
            <span class="text-xl" :style="{ color: dispenser.themeColor.value }">{{ dispenser.isDispensing.value ? 'ml' : '°C' }}</span>
          </div>
          <span class="text-gray-600 text-2xl">·</span>
          <div class="text-2xl font-extrabold text-cyan-300">
            {{ dispenser.isDispensing.value
              ? (dispenser.targetTemp.value + '°C')
              : (dispenser.isContinuous.value ? '連續' : dispenser.targetVolume.value + 'ml') }}
          </div>
        </div>
      </div>

      <!-- Lower Thumb Reachability Zone -->
      <div class="rounded-3xl bg-white/[0.025] border border-white/10 p-3 flex flex-col items-center space-y-2.5">
        <!-- Rotary Mode Switch -->
        <div class="grid grid-cols-2 gap-2 w-full max-w-[240px] bg-black/50 p-1 rounded-xl border border-white/10 text-xs font-bold">
          <button
            @click="rotaryMode = 'temp'"
            class="py-1.5 rounded-lg transition cursor-pointer"
            :class="rotaryMode === 'temp' ? 'bg-cyan-500 text-black shadow' : 'text-gray-400 hover:text-white'"
          >🌡️ 調水溫</button>
          <button
            @click="rotaryMode = 'vol'"
            class="py-1.5 rounded-lg transition cursor-pointer"
            :class="rotaryMode === 'vol' ? 'bg-cyan-500 text-black shadow' : 'text-gray-400 hover:text-white'"
          >💧 調水量</button>
        </div>

        <!-- Interactive Semicircular Thumb Arc -->
        <svg
          ref="arcSvgRef"
          viewBox="0 0 320 160"
          class="w-full max-w-[300px] touch-none cursor-pointer"
          @pointerdown="onArcDown"
          @pointermove="onArcMove"
          @pointerup="onArcUp"
          @pointercancel="onArcUp"
        >
          <path :d="trackArcPath" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="14" stroke-linecap="round" />
          <path v-if="activeArcPath" :d="activeArcPath" fill="none" :stroke="rotaryMode === 'temp' ? dispenser.themeColor.value : '#38BDF8'" stroke-width="14" stroke-linecap="round" />
          <circle :cx="knobPos.x" :cy="knobPos.y" r="14" fill="#FFFFFF" :stroke="rotaryMode === 'temp' ? dispenser.themeColor.value : '#38BDF8'" stroke-width="4" />
          <text x="160" y="138" text-anchor="middle" fill="#94A3B8" class="font-mono font-bold" style="font-size:13px">
            {{ rotaryMode === 'temp' ? ('滑動調溫：' + dispenser.targetTemp.value + '°C (25~98°)') : ('滑動調量：' + (dispenser.isContinuous.value ? '連續出水' : dispenser.targetVolume.value + ' ml')) }}
          </text>
        </svg>

        <!-- Thumb Shortcut Pills -->
        <div class="grid grid-cols-4 gap-1.5 w-full">
          <button
            v-for="(chip, idx) in thumbShortcuts"
            :key="idx"
            :disabled="dispenser.isDispensing.value"
            @click="rotaryMode === 'temp' ? dispenser.setPresetTemp(chip.temp) : dispenser.setPresetVolume(chip.vol)"
            class="py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-gray-200 cursor-pointer disabled:opacity-40 transition active:scale-95"
          >{{ rotaryMode === 'temp' ? (chip.name + ' ' + chip.temp + '°') : chip.label }}</button>
        </div>

        <!-- Centered Circular Thumb Start / Hold-Unlock / STOP Pad -->
        <div class="pt-1 flex flex-col items-center">
          <button
            v-if="dispenser.recipeRunner.value && dispenser.recipeRunner.value.isRecipeRunning"
            @click.stop="dispenser.stopRecipe"
            class="w-24 h-24 rounded-full bg-red-600 border-4 border-red-300 text-white font-black text-base shadow-[0_0_35px_rgba(239,68,68,0.75)] animate-pulse cursor-pointer"
          >STOP<br><span class="text-[11px]">停腳本</span></button>
          <button
            v-else-if="dispenser.isDispensing.value"
            @click.stop="dispenser.triggerEmergencyStop('USER_CLICK')"
            class="w-24 h-24 rounded-full bg-red-600 border-4 border-red-300 text-white font-black text-lg shadow-[0_0_35px_rgba(239,68,68,0.75)] animate-pulse cursor-pointer"
          >STOP<br><span class="text-xs font-bold">停水</span></button>
          <button
            v-else
            @click.stop="onThumbCoreClick"
            @pointerdown.stop="onThumbCoreDown"
            @pointerup.stop="hold.cancelHold('thumb-core')"
            @pointerleave.stop="hold.cancelHold('thumb-core')"
            @pointercancel.stop="hold.cancelHold('thumb-core')"
            @contextmenu.prevent
            class="relative w-24 h-24 rounded-full flex flex-col items-center justify-center font-black text-white shadow-2xl cursor-pointer transition active:scale-95"
            :style="{ backgroundColor: dispenser.isLocked.value ? 'rgba(245,158,11,0.22)' : dispenser.themeColor.value + '28' }"
          >
            <svg viewBox="0 0 100 100" class="absolute inset-0 w-full h-full -rotate-90 pointer-events-none">
              <circle cx="50" cy="50" r="44" fill="none" :stroke="dispenser.isLocked.value ? '#F59E0B55' : dispenser.themeColor.value + '66'" stroke-width="5" />
              <circle
                v-if="dispenser.isLocked.value"
                cx="50" cy="50" r="44" fill="none" stroke="#FB7185" stroke-width="6" stroke-linecap="round"
                :stroke-dasharray="2 * Math.PI * 44"
                :stroke-dashoffset="coreRingOffset"
              />
            </svg>
            <span class="relative z-10 text-base leading-tight">
              {{ dispenser.isLocked.value ? (hold.activeHoldId.value === 'thumb-core' ? hold.holdProgress.value + '%' : '🔒長按') : '▶出水' }}
            </span>
            <span class="relative z-10 text-[10px] text-gray-300 mt-0.5">{{ dispenser.targetTemp.value }}°C</span>
          </button>
          <div v-if="hold.shortTapId.value === 'thumb-core'" class="text-xs text-amber-300 font-bold mt-1.5 animate-bounce">
            請按住圓鈕 1 秒解鎖高溫出水
          </div>
        </div>
      </div>
    </div>
  `
});

// =====================================================================
// 控制面板樣式與語音設定彈窗 (Style & Voice Modal)
// =====================================================================
export const StyleAndVoiceModal = defineComponent({
  name: 'StyleAndVoiceModal',
  props: {
    dispenser: { type: Object, required: true }
  },
  emits: ['close'],
  setup() {
    const hours = Array.from({ length: 24 }, (_, i) => i);
    return { DASHBOARD_STYLES, hours };
  },
  template: `
    <div
      class="fixed inset-0 z-50 bg-black/85 backdrop-blur-2xl flex items-center justify-center p-3 sm:p-5 select-none"
      @click.self="$emit('close')"
    >
      <div class="max-w-xl w-full bg-[#0c1017] border border-cyan-500/40 rounded-3xl p-4 sm:p-6 shadow-[0_0_55px_rgba(0,229,255,0.2)] flex flex-col max-h-[90vh] overflow-hidden">
        <div class="flex items-center justify-between pb-3 border-b border-white/10">
          <div>
            <h2 class="text-base sm:text-lg font-extrabold text-white">🎨 控制面板樣式 & 🔊 語音提醒設定</h2>
            <p class="text-[11px] text-cyan-400/80 font-mono">即時切換 6 種錶盤樣式與離線雙軌語音播報</p>
          </div>
          <button @click="$emit('close')" class="text-gray-400 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10 cursor-pointer text-lg">✕</button>
        </div>

        <div class="flex-1 overflow-y-auto py-3.5 pr-1 space-y-5">
          <!-- Section 1: 6 Dashboard Styles -->
          <div class="space-y-2">
            <div class="text-xs font-bold text-gray-300 flex items-center justify-between">
              <span>選擇主控制錶盤樣式 (共用所有安全防護)</span>
              <span class="text-[11px] text-cyan-400 font-mono">即時切換</span>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                v-for="st in DASHBOARD_STYLES"
                :key="st.id"
                @click="dispenser.setDashboardStyle(st.id)"
                class="p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between"
                :class="dispenser.dashboardStyle.value === st.id
                  ? 'bg-cyan-500/20 border-cyan-400 shadow-[0_0_20px_rgba(0,229,255,0.25)]'
                  : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07]'"
              >
                <div class="flex items-center justify-between w-full">
                  <span class="text-xl">{{ st.icon }}</span>
                  <span
                    class="text-[10px] px-1.5 py-0.5 rounded-full font-bold"
                    :class="dispenser.dashboardStyle.value === st.id ? 'bg-cyan-400 text-black' : 'bg-white/10 text-gray-300'"
                  >{{ st.badge }}</span>
                </div>
                <div class="mt-2">
                  <div class="text-sm font-extrabold text-white">{{ st.name }}</div>
                  <div class="text-[10px] text-gray-400 leading-snug mt-0.5">{{ st.desc }}</div>
                </div>
              </button>
            </div>
          </div>

          <!-- Section 2: Hybrid Voice Mode Settings -->
          <div class="space-y-3 pt-3 border-t border-white/10">
            <div class="text-xs font-bold text-gray-300">語音提醒與音效模式</div>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="m in [{id:'voice',icon:'🔊',label:'語音＋音效'},{id:'sfx',icon:'🔔',label:'僅音效'},{id:'mute',icon:'🔇',label:'靜音'}]"
                :key="m.id"
                @click="dispenser.setSoundMode(m.id)"
                class="py-2.5 px-2 rounded-xl border text-xs font-bold transition cursor-pointer flex items-center justify-center space-x-1"
                :class="dispenser.soundMode.value === m.id ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300' : 'bg-white/[0.03] border-white/10 text-gray-300 hover:bg-white/[0.07]'"
              >
                <span>{{ m.icon }}</span>
                <span>{{ m.label }}</span>
              </button>
            </div>

            <div class="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5 text-xs">
              <label class="flex items-center justify-between cursor-pointer">
                <div>
                  <div class="font-bold text-white">🗣️ 動態報讀溫度與 CC 數 (TTS 增強)</div>
                  <div class="text-[10px] text-gray-400">支援時報「開始出水，85度，300毫升」；離線或無系統語音自動退回內建女聲片段</div>
                </div>
                <input
                  type="checkbox"
                  :checked="dispenser.voiceDetail.value"
                  @change="dispenser.setVoiceDetail($event.target.checked)"
                  class="w-4 h-4 accent-cyan-400 ml-3 shrink-0"
                />
              </label>

              <div class="pt-2 border-t border-white/10 space-y-2">
                <label class="flex items-center justify-between cursor-pointer">
                  <div>
                    <div class="font-bold text-white">🌙 夜間語音靜音時段</div>
                    <div class="text-[10px] text-gray-400">指定時段內自動暫停語音播報，保留提示音效不擾眠</div>
                  </div>
                  <input
                    type="checkbox"
                    :checked="dispenser.quietHoursEnabled.value"
                    @change="dispenser.setQuietHours($event.target.checked, dispenser.quietStartHour.value, dispenser.quietEndHour.value)"
                    class="w-4 h-4 accent-cyan-400 ml-3 shrink-0"
                  />
                </label>

                <div v-if="dispenser.quietHoursEnabled.value" class="flex items-center space-x-2 text-[11px] text-gray-300 pl-1">
                  <span>靜音區間：</span>
                  <select
                    :value="dispenser.quietStartHour.value"
                    @change="dispenser.setQuietHours(true, $event.target.value, dispenser.quietEndHour.value)"
                    class="bg-black/60 border border-white/15 rounded-lg px-2 py-1 font-mono"
                  >
                    <option v-for="h in hours" :key="h" :value="h">{{ String(h).padStart(2, '0') }}:00</option>
                  </select>
                  <span>至</span>
                  <select
                    :value="dispenser.quietEndHour.value"
                    @change="dispenser.setQuietHours(true, dispenser.quietStartHour.value, $event.target.value)"
                    class="bg-black/60 border border-white/15 rounded-lg px-2 py-1 font-mono"
                  >
                    <option v-for="h in hours" :key="h" :value="h">{{ String(h).padStart(2, '0') }}:00</option>
                  </select>
                </div>
              </div>
            </div>

            <button
              @click="dispenser.testVoice()"
              class="w-full py-2.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 font-bold text-xs cursor-pointer transition"
            >🔊 試聽目前語音提醒效果</button>
          </div>
        </div>

        <div class="pt-3 border-t border-white/10">
          <button @click="$emit('close')" class="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs cursor-pointer">完成並套用</button>
        </div>
      </div>
    </div>
  `
});

export default {
  StatusMiniBar,
  ExpressPanel,
  SeniorPanel,
  ChronoPanel,
  BaristaPanel,
  ThumbPanel,
  StyleAndVoiceModal
};
