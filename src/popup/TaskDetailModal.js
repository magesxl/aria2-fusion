import { onBeforeUnmount, ref, watch } from 'vue';
import { formatTaskDetail, readTaskDetail } from '../shared/task-detail.js';

export default {
  props: { config: Object, gid: String },
  emits: ['close'],
  setup(props, { emit }) {
    const detail = ref(null);
    const error = ref('');
    const loading = ref(false);
    let controller;

    async function load() {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      loading.value = true;
      error.value = '';
      try {
        const data = await readTaskDetail(props.config, props.gid, current.signal);
        if (controller !== current || current.signal.aborted) return;
        detail.value = formatTaskDetail(data);
      } catch (err) {
        if (controller !== current || current.signal.aborted) return;
        error.value = err.message || '无法读取任务详情';
      } finally {
        if (controller === current) loading.value = false;
      }
    }

    watch(() => [props.gid, props.config], load, { immediate: true });
    onBeforeUnmount(() => controller?.abort());

    return { detail, error, loading, load, close: () => emit('close') };
  },
  template: `
    <div class="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center">
      <div class="relative w-[90%] max-w-md bg-white rounded-xl shadow-2xl overflow-hidden">
        <div class="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <h2 class="text-base font-semibold text-gray-800">任务详情</h2>
          <div class="flex items-center gap-1">
            <button class="p-1.5 rounded-lg hover:bg-gray-100 transition-all" :disabled="loading" title="刷新" @click="load">
              <span class="text-xs text-gray-600">刷新</span>
            </button>
            <button class="p-1.5 rounded-lg hover:bg-gray-100 transition-all" title="关闭" @click="close">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                class="w-4 h-4 text-gray-600">
                <path d="M18 6 6 18"></path>
                <path d="m6 6 12 12"></path>
              </svg>
            </button>
          </div>
        </div>

        <div class="p-4 overflow-y-auto space-y-3" style="max-height: 520px">
          <div v-if="loading && !detail" class="text-sm text-gray-500" role="status">加载中…</div>
          <div v-if="error" class="text-sm text-red-700" role="alert">{{ error }}</div>

          <template v-if="detail">
            <div class="space-y-1">
              <div class="text-sm font-medium text-gray-800" style="word-break: break-all">{{ detail.filename }}</div>
              <div v-if="detail.url" class="text-xs text-gray-500" style="word-break: break-all">{{ detail.url }}</div>
            </div>

            <div class="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
              <div class="h-full rounded-full bg-blue-600 progress-bar" :style="{ width: detail.progress + '%' }"></div>
            </div>
            <div class="text-xs text-gray-500">{{ detail.progressText }}</div>

            <div class="space-y-1.5 text-xs">
              <div class="flex justify-between gap-2">
                <span class="text-gray-500">状态</span>
                <span class="text-gray-800">{{ detail.statusText }}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="text-gray-500">剩余时间</span>
                <span class="text-gray-800">{{ detail.etaText }}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="text-gray-500">下载速度</span>
                <span class="text-gray-800">{{ detail.downloadSpeedText }}</span>
              </div>
              <div v-if="detail.isTorrent" class="flex justify-between gap-2">
                <span class="text-gray-500">上传速度</span>
                <span class="text-gray-800">{{ detail.uploadSpeedText }}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="text-gray-500">连接数</span>
                <span class="text-gray-800">{{ detail.connections }}</span>
              </div>
              <div v-if="detail.isTorrent" class="flex justify-between gap-2">
                <span class="text-gray-500">做种 / 下载者</span>
                <span class="text-gray-800">{{ detail.seedersText }} / {{ detail.leechersText }}<template v-if="detail.localSeeder">（本机做种）</template></span>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>
  `
};
