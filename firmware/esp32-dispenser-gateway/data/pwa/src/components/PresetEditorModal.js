// PresetEditorModal.js - VOCA Flow Touch Component
export default {
      props: ['dispenser', 'initialTab'],
      emits: ['close'],
      setup(props, { emit }) {
        const activeTab = Vue.ref(props.initialTab || 'temp');
        
        // Deep clone local working state
        const localTemps = Vue.ref(JSON.parse(JSON.stringify(props.dispenser.tempPresets.value || [])));
        const localVols = Vue.ref(JSON.parse(JSON.stringify(props.dispenser.volumePresets.value || [])));
        const localDefTemp = Vue.ref(props.dispenser.defaultTempIndex.value || 0);
        const localDefVol = Vue.ref(props.dispenser.defaultVolumeIndex.value || 0);

        const quickTempTags = ['常溫', '溫奶', '蜂蜜', '泡茶', '咖啡', '手沖', '沸水', '泡麵', '冷泡'];
        const quickVolTags = ['漱飲杯', '馬克杯', '隨行瓶', '保溫杯', '冰霸杯', '奶瓶'];

        function stepTemp(idx, delta) {
          const cur = localTemps.value[idx].temp;
          localTemps.value[idx].temp = Math.min(98, Math.max(25, cur + delta));
        }

        function stepVol(idx, delta) {
          const cur = localVols.value[idx].vol;
          localVols.value[idx].vol = Math.min(2000, Math.max(50, cur + delta));
        }

        function save() {
          props.dispenser.saveCustomPresets(
            localTemps.value,
            localVols.value,
            localDefTemp.value,
            localDefVol.value
          );
          emit('close');
        }

        function reset() {
          props.dispenser.resetCustomPresets();
          localTemps.value = JSON.parse(JSON.stringify(props.dispenser.tempPresets.value));
          localVols.value = JSON.parse(JSON.stringify(props.dispenser.volumePresets.value));
          localDefTemp.value = props.dispenser.defaultTempIndex.value;
          localDefVol.value = props.dispenser.defaultVolumeIndex.value;
        }

        return {
          activeTab,
          localTemps,
          localVols,
          localDefTemp,
          localDefVol,
          quickTempTags,
          quickVolTags,
          stepTemp,
          stepVol,
          save,
          reset
        };
      },
      template: `
        <div class="fixed inset-0 z-50 bg-black/85 backdrop-blur-2xl flex items-center justify-center p-3 sm:p-6 animate-fade-in select-none" @click.self="$emit('close')">
          <div class="max-w-lg w-full bg-[#0c1017] border border-cyan-500/40 rounded-3xl p-4 sm:p-6 shadow-[0_0_60px_rgba(6,182,212,0.25)] flex flex-col max-h-[92vh] overflow-hidden">
            <!-- Header -->
            <div class="flex items-center justify-between pb-3 border-b border-white/10 shrink-0">
              <div class="flex items-center space-x-2">
                <span class="text-xl">✏️</span>
                <div>
                  <h3 class="text-base sm:text-lg font-bold text-white tracking-wide">自訂預設小卡與開機預設</h3>
                  <p class="text-[10px] sm:text-xs text-gray-400 font-mono">自由編輯 6 個水溫與 3 個出水量之數值、名稱與開機預設</p>
                </div>
              </div>
              <button @click="$emit('close')" class="text-gray-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition cursor-pointer text-lg leading-none">✕</button>
            </div>

            <!-- Tab Switcher -->
            <div class="flex border-b border-white/10 shrink-0 my-3 bg-black/30 p-1 rounded-xl">
              <button
                @click="activeTab = 'temp'"
                class="flex-1 py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center space-x-1.5 cursor-pointer"
                :class="activeTab === 'temp' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm' : 'text-gray-400 hover:text-white'"
              >
                <span>🌡️</span>
                <span>水溫小卡 (6檔)</span>
              </button>
              <button
                @click="activeTab = 'volume'"
                class="flex-1 py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center space-x-1.5 cursor-pointer"
                :class="activeTab === 'volume' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm' : 'text-gray-400 hover:text-white'"
              >
                <span>💧</span>
                <span>出水量小卡 (3檔)</span>
              </button>
            </div>

            <!-- Scrollable Content -->
            <div class="flex-1 overflow-y-auto space-y-3 pr-1">
              <!-- Temperature Tab -->
              <div v-if="activeTab === 'temp'" class="space-y-2.5">
                <div v-for="(item, idx) in localTemps" :key="idx" class="p-2.5 bg-white/[0.02] border border-white/5 rounded-2xl flex flex-col space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="text-[11px] font-mono font-bold text-cyan-400">小卡 #{{ idx + 1 }}</span>
                    <button
                      @click="localDefTemp = idx"
                      class="text-[10px] font-semibold px-2 py-0.5 rounded-full border transition flex items-center space-x-1 cursor-pointer"
                      :class="localDefTemp === idx ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-[0_0_10px_rgba(245,158,11,0.3)]' : 'bg-white/5 text-gray-400 border-white/10 hover:text-white'"
                    >
                      <span>{{ localDefTemp === idx ? '⭐ 開機預設' : '設為預設' }}</span>
                    </button>
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <!-- Temp Stepper -->
                    <div class="flex items-center space-x-1.5 bg-black/40 border border-white/10 rounded-xl p-1">
                      <button @click="stepTemp(idx, -1)" class="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/10 text-white font-bold flex items-center justify-center cursor-pointer">-</button>
                      <div class="flex-1 text-center font-mono font-bold text-cyan-300 text-sm">{{ item.temp }}°C</div>
                      <button @click="stepTemp(idx, 1)" class="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/10 text-white font-bold flex items-center justify-center cursor-pointer">+</button>
                    </div>
                    <!-- Name Input -->
                    <div class="flex items-center">
                      <input
                        type="text"
                        v-model="item.name"
                        maxlength="6"
                        class="w-full bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-400 font-medium"
                        placeholder="小卡名稱"
                      />
                    </div>
                  </div>
                  <!-- Quick Tags -->
                  <div class="flex flex-wrap gap-1 pt-1">
                    <button
                      v-for="tag in quickTempTags" :key="tag"
                      @click="item.name = tag"
                      class="text-[9px] px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/10 text-gray-400 hover:text-cyan-300 transition cursor-pointer"
                    >
                      {{ tag }}
                    </button>
                  </div>
                </div>
              </div>

              <!-- Volume Tab -->
              <div v-if="activeTab === 'volume'" class="space-y-2.5">
                <div v-for="(item, idx) in localVols" :key="idx" class="p-2.5 bg-white/[0.02] border border-white/5 rounded-2xl flex flex-col space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="text-[11px] font-mono font-bold text-cyan-400">水量小卡 #{{ idx + 1 }}</span>
                    <button
                      @click="localDefVol = idx"
                      class="text-[10px] font-semibold px-2 py-0.5 rounded-full border transition flex items-center space-x-1 cursor-pointer"
                      :class="localDefVol === idx ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-[0_0_10px_rgba(245,158,11,0.3)]' : 'bg-white/5 text-gray-400 border-white/10 hover:text-white'"
                    >
                      <span>{{ localDefVol === idx ? '⭐ 開機預設' : '設為預設' }}</span>
                    </button>
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <!-- Vol Stepper -->
                    <div class="flex items-center space-x-1.5 bg-black/40 border border-white/10 rounded-xl p-1">
                      <button @click="stepVol(idx, -50)" class="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/10 text-white font-bold flex items-center justify-center cursor-pointer">-</button>
                      <div class="flex-1 text-center font-mono font-bold text-cyan-300 text-sm">{{ item.vol }}ml</div>
                      <button @click="stepVol(idx, 50)" class="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/10 text-white font-bold flex items-center justify-center cursor-pointer">+</button>
                    </div>
                    <!-- Name Input -->
                    <div class="flex items-center">
                      <input
                        type="text"
                        v-model="item.name"
                        maxlength="6"
                        class="w-full bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-400 font-medium"
                        placeholder="小卡名稱"
                      />
                    </div>
                  </div>
                  <!-- Quick Tags -->
                  <div class="flex flex-wrap gap-1 pt-1">
                    <button
                      v-for="tag in quickVolTags" :key="tag"
                      @click="item.name = tag"
                      class="text-[9px] px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/10 text-gray-400 hover:text-cyan-300 transition cursor-pointer"
                    >
                      {{ tag }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- Footer Actions -->
            <div class="pt-3 border-t border-white/10 flex items-center justify-between shrink-0">
              <button
                @click="reset"
                class="px-3 py-1.5 text-xs text-gray-400 hover:text-white hover:bg-white/10 rounded-xl transition cursor-pointer"
              >
                🔄 恢復原廠預設
              </button>
              <div class="flex items-center space-x-2">
                <button
                  @click="$emit('close')"
                  class="px-3 py-1.5 text-xs text-gray-400 hover:text-white rounded-xl transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  @click="save"
                  class="px-4 py-1.5 text-xs font-bold text-black bg-cyan-400 hover:bg-cyan-300 rounded-xl transition active:scale-95 shadow-md cursor-pointer"
                >
                  儲存自訂設定
                </button>
              </div>
            </div>
          </div>
        </div>
      `
    };

    // ==========================================
    // SMART RECIPES MODAL (智能調飲腳本工坊)
    // ==========================================;
