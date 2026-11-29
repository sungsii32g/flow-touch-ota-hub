/**
 * @file CircularGauge.js
 * High-end circular gauge with HTML5 Canvas dynamic fluid wave animation
 * and reactive color grading.
 */

import { defineComponent, ref, onMounted, onUnmounted, watch } from 'vue';

export default defineComponent({
  name: 'CircularGauge',
  props: {
    targetTemp: { type: Number, required: true },
    currentTemp: { type: Number, default: 28 },
    dispensedMl: { type: Number, default: 0 },
    targetMl: { type: Number, default: 300 },
    isContinuous: { type: Boolean, default: false },
    state: { type: String, default: 'STANDBY' },
    themeColor: { type: String, default: '#00E5FF' },
    size: { type: Number, default: 280 }
  },
  setup(props) {
    const canvasRef = ref(null);
    let animId = null;
    let waveOffset = 0;
    let lastDrawTime = 0;

    function drawWave(timestamp = 0) {
      const isDispensing = props.state === 'DISPENSING' || props.state === 'HEATING';
      // In standby, throttle to ~30fps (delta >= 32ms) to save mobile GPU and battery
      if (!isDispensing && timestamp - lastDrawTime < 32) {
        animId = requestAnimationFrame(drawWave);
        return;
      }
      lastDrawTime = timestamp;

      const canvas = canvasRef.value;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;

      ctx.clearRect(0, 0, w, h);

      // Clip canvas into a perfect circle
      ctx.save();
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, (w / 2) - 8, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      // Calculate fill height
      let fillRatio = 0.25; // Base fluid level
      if (isDispensing) {
        if (props.isContinuous) {
          fillRatio = 0.55;
        } else {
          fillRatio = Math.min(1.0, 0.2 + (props.dispensedMl / Math.max(props.targetMl, 1)) * 0.75);
        }
      }

      const waterLevelY = h - (h * fillRatio);

      // Primary wave
      waveOffset += isDispensing ? 0.05 : 0.015;
      ctx.beginPath();
      ctx.moveTo(0, h);

      for (let x = 0; x <= w; x += 5) {
        const waveAmp = isDispensing ? 10 : 4;
        const waveFreq = 0.025;
        const y = waterLevelY + Math.sin(x * waveFreq + waveOffset) * waveAmp;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();

      // Color styling
      const grad = ctx.createLinearGradient(0, waterLevelY - 20, 0, h);
      grad.addColorStop(0, `${props.themeColor}88`);
      grad.addColorStop(1, `${props.themeColor}1A`);
      ctx.fillStyle = grad;
      ctx.fill();

      // Secondary layered wave for realism
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 5) {
        const waveAmp2 = isDispensing ? 8 : 3;
        const y2 = waterLevelY + Math.cos(x * 0.02 - waveOffset * 0.8) * waveAmp2;
        ctx.lineTo(x, y2);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = `${props.themeColor}33`;
      ctx.fill();

      ctx.restore();

      animId = requestAnimationFrame(drawWave);
    }

    onMounted(() => {
      drawWave();
    });

    onUnmounted(() => {
      if (animId) cancelAnimationFrame(animId);
    });

    return {
      canvasRef
    };
  },
  template: `
    <div class="relative flex items-center justify-center select-none" :style="{ width: size + 'px', height: size + 'px' }">
      <!-- Ambient Outer Halo -->
      <div 
        class="absolute inset-0 rounded-full transition-all duration-700 pointer-events-none"
        :style="{
          boxShadow: '0 0 45px ' + themeColor + '30',
          border: '1px solid ' + themeColor + '35'
        }"
      ></div>

      <!-- Outer SVG Progress Arc -->
      <svg class="absolute inset-0 w-full h-full transform -rotate-90" :viewBox="'0 0 ' + size + ' ' + size">
        <circle
          :cx="size/2"
          :cy="size/2"
          :r="(size/2) - 10"
          stroke="rgba(255,255,255,0.06)"
          stroke-width="5"
          fill="none"
        />
        <circle
          :cx="size/2"
          :cy="size/2"
          :r="(size/2) - 10"
          :stroke="themeColor"
          stroke-width="5"
          stroke-linecap="round"
          fill="none"
          :stroke-dasharray="2 * Math.PI * ((size/2) - 10)"
          :stroke-dashoffset="
            state === 'DISPENSING' && !isContinuous
              ? (2 * Math.PI * ((size/2) - 10)) * (1 - Math.min(1, dispensedMl / targetMl))
              : (2 * Math.PI * ((size/2) - 10)) * (1 - (targetTemp / 100))
          "
          class="transition-all duration-300"
        />
      </svg>

      <!-- Canvas Fluid Wave inside circle -->
      <canvas 
        ref="canvasRef" 
        :width="size" 
        :height="size" 
        class="absolute inset-0 rounded-full pointer-events-none"
      ></canvas>

      <!-- Center Digital Typography Overlay -->
      <div class="relative z-10 flex flex-col items-center justify-center text-center">
        <!-- Status Pill -->
        <div 
          class="px-2.5 py-0.5 mb-1 text-[11px] font-semibold tracking-widest rounded-full uppercase transition-all duration-300"
          :style="{
            backgroundColor: themeColor + '18',
            color: themeColor,
            border: '1px solid ' + themeColor + '40'
          }"
        >
          <span v-if="state === 'DISPENSING'">出水中 Dispensing</span>
          <span v-else-if="state === 'HEATING'">瞬熱中 Heating</span>
          <span v-else-if="state === 'STOPPED'">已停水 Stopped</span>
          <span v-else-if="state === 'ERROR'">異常 Error</span>
          <span v-else>待命 Standby</span>
        </div>

        <!-- Dispensed Volume / Target Temp Big Number -->
        <div class="flex items-baseline justify-center">
          <span class="text-5xl font-extrabold tracking-tight font-mono text-white drop-shadow-md">
            {{ state === 'DISPENSING' || state === 'HEATING' ? dispensedMl : targetTemp }}
          </span>
          <span class="ml-1 text-lg font-medium" :style="{ color: themeColor }">
            {{ state === 'DISPENSING' || state === 'HEATING' ? 'ml' : '°C' }}
          </span>
        </div>

        <!-- Target Info Subtext -->
        <div class="text-xs font-medium text-gray-400 mt-1 flex items-center space-x-2">
          <span>目標: <strong class="text-gray-200">{{ targetTemp }}°C</strong></span>
          <span class="text-gray-600">|</span>
          <span>容量: <strong class="text-gray-200">{{ isContinuous ? '連續' : targetMl + 'ml' }}</strong></span>
        </div>
      </div>
    </div>
  `
});
