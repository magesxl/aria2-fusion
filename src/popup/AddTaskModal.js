import { ref } from 'vue';
import { parseConnectionLimit } from '../shared/download-source.js';

export default {
  props: { submit: { type: Function, required: true } },
  emits: ['close', 'error'],
  setup(props, { emit }) {
    const url = ref('');
    const connections = ref(5);
    const priority = ref('0');
    const advancedOpen = ref(false);
    const busy = ref(false);

    async function confirmAdd() {
      if (busy.value) return;
      const value = url.value.trim();
      if (!value) {
        emit('error', '请输入下载链接');
        return;
      }
      const count = parseConnectionLimit(connections.value);
      if (!count) {
        emit('error', '连接数须为 1 至 16 的整数');
        return;
      }
      busy.value = true;
      try {
        await props.submit({
          url: value,
          options: { maxConnectionPerServer: count, priority: priority.value }
        });
        emit('close');
      } catch (error) {
        emit('error', '添加失败：' + error.message);
      } finally {
        busy.value = false;
      }
    }

    return { url, connections, priority, advancedOpen, busy, confirmAdd, close: () => emit('close') };
  },
  template: `
    <div class="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center">
      <div class="relative w-[90%] max-w-md bg-white rounded-xl shadow-2xl overflow-hidden">
        <div class="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 class="text-lg font-semibold text-gray-800">添加下载任务</h2>
          <button class="p-1.5 rounded-lg hover:bg-gray-100 transition-all" @click="close">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-5 h-5 text-gray-600">
              <path d="M18 6 6 18"></path>
              <path d="m6 6 12 12"></path>
            </svg>
          </button>
        </div>

        <div class="p-6 space-y-4">
          <div class="space-y-1.5">
            <label for="downloadUrl" class="block text-sm font-medium text-gray-700">下载链接</label>
            <input type="text" id="downloadUrl" v-model="url" placeholder="输入URL..." aria-describedby="downloadUrl-help"
              class="w-full px-3 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors">
            <p id="downloadUrl-help" class="text-xs text-gray-500">支持 HTTP/HTTPS/磁力链接/BT种子</p>
          </div>
          <div class="border border-gray-200 rounded-lg overflow-hidden">
            <button class="w-full flex items-center justify-between px-4 py-3 bg-gray-50 hover:bg-gray-100 transition-colors"
              @click="advancedOpen = !advancedOpen">
              <span class="text-sm font-medium text-gray-700">高级选项</span>
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                class="w-4 h-4 text-gray-600">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </button>

            <div v-if="advancedOpen" class="p-4 bg-white space-y-3 border-t border-gray-200">
              <div class="space-y-1.5">
                <label class="block text-sm font-medium text-gray-700">下载优先级</label>
                <select id="downloadPriority" v-model="priority"
                  class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm">
                  <option value="0">正常</option>
                  <option value="1">高</option>
                  <option value="2">最高</option>
                </select>
              </div>

              <div class="space-y-1.5">
                <label for="connections" class="block text-sm font-medium text-gray-700">连接数</label>
                <input type="number" id="connections" v-model="connections" min="1" max="16"
                  class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm">
              </div>
            </div>
          </div>
        </div>

        <div class="px-6 py-4 bg-gray-50 border-t border-gray-200 flex justify-end gap-3">
          <button
            class="px-4 py-2 border border-gray-300 rounded-lg shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
            @click="close">
            取消
          </button>
          <button :disabled="busy"
            class="px-4 py-2 border border-gray-300 rounded-lg shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
            @click="confirmAdd">
            开始下载
          </button>
        </div>
      </div>
    </div>
  `
};
