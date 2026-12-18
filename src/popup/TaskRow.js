import { computed, ref, watch } from 'vue';
import { downloadStatus } from '../shared/download-view.js';

export default {
  props: { task: Object, item: Object, busy: Boolean },
  emits: ['action', 'detail'],
  setup(props, { emit }) {
    const root = ref(null);
    const status = computed(() => props.task.status);
    const style = computed(() => downloadStatus[status.value] || {});
    const shows = (...states) => states.includes(status.value);

    watch(() => props.task.status, (next, previous) => {
      if (!previous || !root.value) return;
      const highlight = (downloadStatus[next] || {}).highlight || '#f0f9ff';
      root.value.animate([{ backgroundColor: highlight }, { backgroundColor: 'white' }], 800);
    });

    function action(name) {
      if (props.busy) return;
      emit('action', { action: name, gid: props.task.gid });
    }

    function detail() {
      emit('detail', { gid: props.task.gid });
    }

    return { root, style, shows, action, detail };
  },
  template: `
    <div ref="root" class="relative p-4 bg-white rounded-lg border border-gray-200 shadow-sm hover:shadow-md transition-shadow">
      <div v-if="busy" class="absolute inset-0 bg-black/10 flex items-center justify-center rounded-lg z-10" role="status">处理中…</div>
      <div class="flex justify-between items-start mb-2">
        <div class="truncate flex-1 pr-2" style="cursor: pointer" @click="detail">
          <h3 class="font-medium truncate text-gray-800" :title="item.filename">{{ item.filename }}</h3>
          <p class="text-xs text-gray-500 mt-0.5 truncate" :title="item.url">{{ item.url }}</p>
        </div>
        <div class="flex items-center gap-1">
          <button v-if="shows('active', 'waiting')" class="p-1.5 rounded-lg hover:bg-gray-100 transition-all"
            :disabled="busy" title="暂停" @click="action('pause')">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-4 h-4 text-gray-600">
              <rect x="6" y="4" width="4" height="16"></rect>
              <rect x="14" y="4" width="4" height="16"></rect>
            </svg>
          </button>

          <button v-if="shows('paused')" class="p-1.5 rounded-lg hover:bg-gray-100 transition-all"
            :disabled="busy" title="继续" @click="action('resume')">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-4 h-4 text-gray-600">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
          </button>

          <button v-if="shows('complete')" class="p-1.5 rounded-lg hover:bg-gray-100 transition-all"
            :disabled="busy" title="打开文件夹" @click="action('open')">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-4 h-4 text-gray-600">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
          </button>

          <button v-if="shows('error')" class="p-1.5 rounded-lg hover:bg-gray-100 transition-all"
            :disabled="busy" title="重试" @click="action('retry')">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-4 h-4 text-gray-600">
              <path d="M21 2v6h-6"></path>
              <path d="M3 12a9 9 0 0 1 15-6.7L21 8"></path>
              <path d="M3 22v-6h6"></path>
              <path d="M21 12a9 9 0 0 1-15 6.7L3 16"></path>
            </svg>
          </button>

          <button class="p-1.5 rounded-lg hover:bg-gray-100 transition-all" :disabled="busy" title="删除"
            @click="action('remove')">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-4 h-4 text-gray-600">
              <path d="M3 6h18"></path>
              <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
              <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
            </svg>
          </button>
        </div>
      </div>

      <div v-if="shows('active', 'paused', 'waiting')" class="mt-2">
        <div class="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
          <div class="h-full rounded-full progress-bar" :class="style.progress || ''" :style="{ width: item.progress + '%' }"></div>
        </div>
        <div class="flex justify-between mt-2 text-xs text-gray-500">
          <div>{{ item.progressText }}</div>
          <div v-if="shows('active')" class="flex items-center gap-1">
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-3 h-3 text-gray-500">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            <span>{{ item.speed }}</span>
          </div>
          <div v-if="shows('paused', 'waiting')" class="flex items-center gap-1">
            <span class="status-badge px-2 py-0.5 rounded-full border" :class="style.badge || ''">{{ item.statusText }}</span>
          </div>
        </div>
      </div>

      <div v-if="shows('complete', 'error')" class="flex justify-between mt-2 text-xs text-gray-500">
        <div v-if="shows('complete')">{{ item.filesize }}</div>
        <div v-if="shows('error')">{{ item.errorMessage }}</div>
        <div class="flex items-center gap-1.5">
          <span class="status-badge px-2 py-0.5 rounded-full border" :class="style.badge || ''">{{ item.statusText }}</span>
        </div>
      </div>
    </div>
  `
};
