// RecipesModal.js - VOCA Flow Touch Component
export default {
      props: ['dispenser'],
      emits: ['close', 'start-recipe'],
      setup(props, { emit }) {
        const isEditing = Vue.ref(false);
        const editingRecipe = Vue.ref(null);

        const emojiOptions = ['☕', '🍼', '🍵', '🥣', '🥤', '🌿', '🍯', '🍺', '🍲', '⚡'];

        function createNewRecipe() {
          editingRecipe.value = {
            id: 'custom_' + Date.now(),
            name: '新自訂飲品',
            icon: '☕',
            desc: '自訂多段溫控注水排程',
            category: 'custom',
            steps: [
              { type: 'DISPENSE', temp: 85, volume: 150, label: '第1段出水' },
              { type: 'PAUSE', seconds: 15, label: '暫停等待' },
              { type: 'DISPENSE', temp: 85, volume: 150, label: '第2段出水' }
            ]
          };
          isEditing.value = true;
        }

        function editExisting(rec) {
          editingRecipe.value = JSON.parse(JSON.stringify(rec));
          isEditing.value = true;
        }

        function addStep() {
          if (!editingRecipe.value) return;
          const lastType = editingRecipe.value.steps[editingRecipe.value.steps.length - 1]?.type;
          if (lastType === 'DISPENSE') {
            editingRecipe.value.steps.push({ type: 'PAUSE', seconds: 15, label: '暫停等待' });
          } else {
            editingRecipe.value.steps.push({ type: 'DISPENSE', temp: 85, volume: 100, label: '注水' });
          }
        }

        function removeStep(idx) {
          if (!editingRecipe.value || editingRecipe.value.steps.length <= 1) return;
          editingRecipe.value.steps.splice(idx, 1);
        }

        function saveRecipeEdit() {
          if (!editingRecipe.value) return;
          if (!editingRecipe.value.name) editingRecipe.value.name = '自訂飲品';
          props.dispenser.saveRecipe(editingRecipe.value);
          isEditing.value = false;
          editingRecipe.value = null;
        }

        function deleteRecipeItem(recId) {
          props.dispenser.deleteRecipe(recId);
        }

        function start(rec) {
          props.dispenser.startRecipe(rec);
          emit('close');
        }

        function calcTotalVolume(rec) {
          return (rec.steps || []).reduce((acc, s) => acc + (s.type === 'DISPENSE' ? (s.volume || 0) : 0), 0);
        }

        return {
          isEditing,
          editingRecipe,
          emojiOptions,
          createNewRecipe,
          editExisting,
          addStep,
          removeStep,
          saveRecipeEdit,
          deleteRecipeItem,
          start,
          calcTotalVolume
        };
      },
      template: `
        <div class="fixed inset-0 z-50 bg-black/85 backdrop-blur-2xl flex items-center justify-center p-3 sm:p-6 animate-fade-in select-none" @click.self="$emit('close')">
          <div class="max-w-xl w-full bg-[#0c1017] border border-amber-500/40 rounded-3xl p-4 sm:p-6 shadow-[0_0_60px_rgba(245,158,11,0.25)] flex flex-col max-h-[92vh] overflow-hidden">
            <!-- Header -->
            <div class="flex items-center justify-between pb-3 border-b border-white/10 shrink-0">
              <div class="flex items-center space-x-2">
                <span class="text-xl">☕</span>
                <div>
                  <h3 class="text-base sm:text-lg font-bold text-white tracking-wide">智能調飲腳本工坊</h3>
                  <p class="text-[10px] sm:text-xs text-gray-400 font-mono">多段溫度水量排程 • 自動悶蒸等待 • 滿杯自動停水</p>
                </div>
              </div>
              <button @click="$emit('close')" class="text-gray-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition cursor-pointer text-lg leading-none">✕</button>
            </div>

            <!-- List View -->
            <div v-if="!isEditing" class="flex-1 overflow-y-auto space-y-3 py-3 pr-1">
              <div
                v-for="rec in dispenser.recipes.value" :key="rec.id"
                class="p-3.5 bg-white/[0.02] border border-white/5 rounded-2xl hover:border-amber-500/30 transition flex flex-col space-y-2.5"
              >
                <div class="flex items-start justify-between">
                  <div class="flex items-center space-x-2.5">
                    <span class="text-2xl p-2 bg-amber-500/10 border border-amber-500/20 rounded-xl">{{ rec.icon }}</span>
                    <div>
                      <div class="flex items-center space-x-2">
                        <span class="font-bold text-white text-sm sm:text-base">{{ rec.name }}</span>
                        <span class="text-[10px] font-mono px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-semibold">
                          總量 {{ calcTotalVolume(rec) }}ml • {{ rec.steps.length }} 步驟
                        </span>
                      </div>
                      <p class="text-xs text-gray-400 mt-0.5">{{ rec.desc }}</p>
                    </div>
                  </div>
                </div>

                <!-- Steps Preview Chips -->
                <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <template v-for="(s, sIdx) in rec.steps" :key="sIdx">
                    <span
                      class="px-2 py-0.5 rounded-md border flex items-center space-x-1"
                      :class="s.type === 'DISPENSE' ? 'bg-cyan-950/40 border-cyan-500/30 text-cyan-300' : 'bg-amber-950/40 border-amber-500/30 text-amber-300'"
                    >
                      <span>{{ s.type === 'DISPENSE' ? '💧 ' + s.temp + '°C ' + s.volume + 'ml' : '⏳ 悶蒸 ' + s.seconds + 's' }}</span>
                    </span>
                    <span v-if="sIdx < rec.steps.length - 1" class="text-gray-600">➔</span>
                  </template>
                </div>

                <!-- Actions -->
                <div class="flex items-center justify-between pt-1 border-t border-white/5">
                  <div class="flex items-center space-x-1.5">
                    <button
                      @click="editExisting(rec)"
                      class="px-2.5 py-1 text-xs text-gray-400 hover:text-white bg-white/5 hover:bg-white/10 rounded-lg transition cursor-pointer"
                    >
                      ✏️ 編輯
                    </button>
                    <button
                      v-if="rec.category === 'custom'"
                      @click="deleteRecipeItem(rec.id)"
                      class="px-2.5 py-1 text-xs text-red-400 hover:text-red-300 bg-red-950/30 hover:bg-red-900/40 rounded-lg transition cursor-pointer"
                    >
                      🗑️ 刪除
                    </button>
                  </div>
                  <button
                    @click="start(rec)"
                    class="px-4 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(245,158,11,0.35)] active:scale-95 transition cursor-pointer"
                  >
                    🚀 啟動此腳本
                  </button>
                </div>
              </div>
            </div>

            <!-- Edit / Create Form View -->
            <div v-else class="flex-1 overflow-y-auto space-y-3 py-3 pr-1">
              <div class="flex items-center justify-between pb-2 border-b border-white/5">
                <button @click="isEditing = false" class="text-xs text-cyan-400 hover:underline cursor-pointer">← 返回腳本列表</button>
                <span class="text-xs font-bold text-amber-300">編輯腳本</span>
              </div>

              <!-- Basic Info -->
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div class="sm:col-span-2 space-y-1">
                  <label class="text-[10px] text-gray-400 font-mono">腳本名稱</label>
                  <input type="text" v-model="editingRecipe.name" class="w-full bg-black/40 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400" />
                </div>
                <div class="space-y-1">
                  <label class="text-[10px] text-gray-400 font-mono">圖示</label>
                  <div class="flex items-center space-x-1 bg-black/40 border border-white/10 rounded-xl p-1">
                    <span class="text-xl px-1">{{ editingRecipe.icon }}</span>
                    <select v-model="editingRecipe.icon" class="bg-transparent text-white text-xs focus:outline-none flex-1">
                      <option v-for="em in emojiOptions" :key="em" :value="em">{{ em }}</option>
                    </select>
                  </div>
                </div>
              </div>

              <div class="space-y-1">
                <label class="text-[10px] text-gray-400 font-mono">簡短說明</label>
                <input type="text" v-model="editingRecipe.desc" class="w-full bg-black/40 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400" />
              </div>

              <!-- Steps List -->
              <div class="space-y-2 pt-2">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold text-gray-300">執行步驟 (按序執行)</span>
                  <button @click="addStep" class="text-xs text-cyan-400 hover:text-cyan-300 font-bold cursor-pointer">+ 新增步驟</button>
                </div>

                <div v-for="(step, sIdx) in editingRecipe.steps" :key="sIdx" class="p-2.5 bg-white/[0.02] border border-white/5 rounded-2xl space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="text-[11px] font-mono font-bold text-amber-400">第 {{ sIdx + 1 }} 步</span>
                    <div class="flex items-center space-x-2">
                      <select v-model="step.type" class="bg-black/40 border border-white/10 rounded-lg text-[10px] text-white px-2 py-0.5">
                        <option value="DISPENSE">💧 注水 (DISPENSE)</option>
                        <option value="PAUSE">⏳ 暫停等待 (PAUSE)</option>
                      </select>
                      <button v-if="editingRecipe.steps.length > 1" @click="removeStep(sIdx)" class="text-red-400 text-xs px-1 hover:text-red-300 cursor-pointer">✕</button>
                    </div>
                  </div>

                  <!-- Step Detail -->
                  <div v-if="step.type === 'DISPENSE'" class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div>
                      <label class="text-[9px] text-gray-500 font-mono">水溫 (°C)</label>
                      <input type="number" min="25" max="98" v-model.number="step.temp" class="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white font-mono" />
                    </div>
                    <div>
                      <label class="text-[9px] text-gray-500 font-mono">水量 (ml)</label>
                      <input type="number" min="10" max="9999" step="10" v-model.number="step.volume" class="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white font-mono" />
                    </div>
                    <div class="col-span-2 sm:col-span-1">
                      <label class="text-[9px] text-gray-500 font-mono">提示標籤</label>
                      <input type="text" v-model="step.label" class="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white" placeholder="步驟標籤" />
                    </div>
                  </div>
                  <div v-else class="grid grid-cols-2 gap-2">
                    <div>
                      <label class="text-[9px] text-gray-500 font-mono">等待秒數 (s)</label>
                      <input type="number" min="1" max="180" v-model.number="step.seconds" class="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white font-mono" />
                    </div>
                    <div>
                      <label class="text-[9px] text-gray-500 font-mono">提示標籤</label>
                      <input type="text" v-model="step.label" class="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white" placeholder="如: 悶蒸等待" />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Footer -->
            <div class="pt-3 border-t border-white/10 flex items-center justify-between shrink-0">
              <button
                v-if="!isEditing"
                @click="createNewRecipe"
                class="px-3 py-1.5 text-xs text-cyan-300 bg-cyan-950/40 border border-cyan-500/30 rounded-xl hover:bg-cyan-900/40 transition cursor-pointer font-bold"
              >
                + 建立新腳本
              </button>
              <button
                v-if="!isEditing"
                @click="dispenser.resetRecipesToDefault"
                class="px-3 py-1.5 text-xs text-gray-400 hover:text-white rounded-xl transition cursor-pointer"
              >
                🔄 恢復原廠腳本
              </button>
              <div v-if="isEditing" class="flex items-center space-x-2 ml-auto">
                <button @click="isEditing = false" class="px-3 py-1.5 text-xs text-gray-400 hover:text-white rounded-xl cursor-pointer">取消</button>
                <button @click="saveRecipeEdit" class="px-4 py-1.5 text-xs font-bold text-black bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md cursor-pointer">儲存腳本</button>
              </div>
            </div>
          </div>
        </div>
      `
    };
