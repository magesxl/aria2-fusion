import { computed, ref } from 'vue';
import { defaultAria2Config, parseAria2Url, requestAria2, writeAria2Config } from '../shared/aria2.js';
import { parseExtensionList, parseSiteList } from '../shared/download-rules.js';

export default {
  props: { config: { type: Object, required: true } },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const rpcUrl = ref(props.config.rpcUrl);
    const secret = ref(props.config.secret);
    const enabled = ref(props.config.enabled);
    const fileSize = ref(props.config.fileSize);
    const extensions = ref((props.config.extensions || []).join(', '));
    const onlySites = ref((props.config.onlySites || []).join('\n'));
    const skipSites = ref((props.config.skipSites || []).join('\n'));
    const status = ref({ text: '', type: '' });
    const testing = ref(false);
    const saving = ref(false);

    const statusClass = computed(() => {
      if (status.value.type === 'success') return 'text-emerald-600';
      if (status.value.type === 'error') return 'text-red-600';
      return 'text-gray-500';
    });

    function readForm() {
      return {
        rpcUrl: parseAria2Url(rpcUrl.value.trim()).href,
        secret: secret.value,
        enabled: enabled.value,
        fileSize: Number(fileSize.value),
        extensions: parseExtensionList(extensions.value),
        onlySites: parseSiteList(onlySites.value),
        skipSites: parseSiteList(skipSites.value)
      };
    }

    function setStatus(text, type = '') {
      status.value = { text, type };
    }

    function resetSettings() {
      rpcUrl.value = defaultAria2Config.rpcUrl;
      secret.value = defaultAria2Config.secret;
      enabled.value = defaultAria2Config.enabled;
      fileSize.value = defaultAria2Config.fileSize;
      extensions.value = defaultAria2Config.extensions.join(', ');
      onlySites.value = '';
      skipSites.value = '';
      setStatus('');
    }

    async function testConnection() {
      testing.value = true;
      setStatus('正在测试连接…', '');
      try {
        const version = await requestAria2(readForm(), 'aria2.getVersion');
        if (!version?.version) throw new Error('无效的响应数据');
        setStatus('连接成功。Aria2 版本 ' + version.version, 'success');
      } catch (error) {
        setStatus('连接失败：' + error.message, 'error');
      } finally {
        testing.value = false;
      }
    }

    async function saveSettings() {
      saving.value = true;
      try {
        const next = readForm();
        if (!Number.isSafeInteger(next.fileSize) || next.fileSize < 0) {
          throw new Error('文件大小须为非负整数');
        }
        await writeAria2Config(next);
        emit('saved', next);
        setStatus('设置已保存', 'success');
      } catch (error) {
        setStatus('保存失败：' + error.message, 'error');
      } finally {
        saving.value = false;
      }
    }

    return {
      rpcUrl, secret, enabled, fileSize, extensions, onlySites, skipSites, status, statusClass, testing, saving,
      resetSettings, testConnection, saveSettings,
      close: () => emit('close')
    };
  },
  template: `
    <div class="absolute inset-0 bg-white p-4">
      <div class="h-full overflow-y-auto hide-scrollbar">
        <div class="flex items-center justify-between mb-5">
          <h2 class="text-xl font-semibold text-gray-800">设置</h2>
          <button class="p-2 rounded-lg hover:bg-gray-100 transition-all" @click="close">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-5 h-5 text-gray-600">
              <path d="M18 6 6 18"></path>
              <path d="m6 6 12 12"></path>
            </svg>
          </button>
        </div>

        <div class="mb-6 bg-white rounded-xl border border-gray-200 shadow-sm p-4">
          <h3 class="text-base font-medium text-gray-800 mb-3 pb-2 border-b border-gray-100">Aria2 连接设置</h3>

          <div class="space-y-4">
            <div class="space-y-1.5">
              <label for="aria2url" class="block text-sm font-medium text-gray-700">服务器地址</label>
              <input type="text" id="aria2url" v-model="rpcUrl" placeholder="http://localhost:6800/jsonrpc"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm">
              <p class="mt-1 text-xs text-gray-500">格式：http(s)://主机地址:端口/RPC路径</p>
            </div>

            <div class="space-y-1.5">
              <label for="aria2secret" class="block text-sm font-medium text-gray-700">RPC 密钥</label>
              <input type="password" id="aria2secret" v-model="secret" placeholder="没有密钥则留空"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm">
            </div>
          </div>

          <div v-if="status.text" class="mt-4 text-sm" :class="statusClass">{{ status.text }}</div>

          <button :disabled="testing"
            class="mt-4 w-full flex justify-center items-center py-2 px-4 border border-gray-300 rounded-lg shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
            @click="testConnection">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="mr-4">
              <path d="M5 12.55a11 11 0 0 1 14.08 0"></path>
              <path d="M1.42 9a16 16 0 0 1 21.16 0"></path>
              <path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path>
              <line x1="12" y1="20" x2="12.01" y2="20"></line>
            </svg>
            测试连接
          </button>
        </div>

        <div class="mb-6 bg-white rounded-xl border border-gray-200 shadow-sm p-4">
          <h3 class="text-base font-medium text-gray-800 mb-3 pb-2 border-b border-gray-100">下载设置</h3>

          <div class="space-y-4">
            <div class="flex items-center">
              <input type="checkbox" id="aria2enabled" v-model="enabled"
                class="w-4 h-4 text-primary-600 focus:ring-primary-500 border-gray-300 rounded">
              <label for="aria2enabled" class="ml-2 block text-sm text-gray-700">启用自动拦截下载</label>
            </div>

            <div class="space-y-1.5">
              <label for="aria2fileSize" class="block text-sm font-medium text-gray-700">最小文件大小 (MB)</label>
              <input type="number" id="aria2fileSize" v-model="fileSize" placeholder="10"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm">
              <p class="mt-1 text-xs text-gray-500">大于此大小的文件将自动发送到 Aria2 下载，小于此大小的文件将使用浏览器默认下载。</p>
            </div>
          </div>
        </div>

        <div class="mb-6 bg-white rounded-xl border border-gray-200 shadow-sm p-4">
          <h3 class="text-base font-medium text-gray-800 mb-3 pb-2 border-b border-gray-100">接管规则</h3>

          <div class="space-y-4">
            <div class="space-y-1.5">
              <label for="aria2extensions" class="block text-sm font-medium text-gray-700">接管扩展名</label>
              <input type="text" id="aria2extensions" v-model="extensions" placeholder="zip, exe, mp4"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm">
              <p class="mt-1 text-xs text-gray-500">逗号分隔；留空表示不按扩展名判定。</p>
            </div>

            <div class="space-y-1.5">
              <label for="aria2onlySites" class="block text-sm font-medium text-gray-700">仅接管站点</label>
              <textarea id="aria2onlySites" v-model="onlySites" rows="2" placeholder="example.com"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm"></textarea>
              <p class="mt-1 text-xs text-gray-500">每行一个域名，子域名一并匹配；留空表示不限制。</p>
            </div>

            <div class="space-y-1.5">
              <label for="aria2skipSites" class="block text-sm font-medium text-gray-700">跳过站点</label>
              <textarea id="aria2skipSites" v-model="skipSites" rows="2" placeholder="intranet.local"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors text-sm"></textarea>
              <p class="mt-1 text-xs text-gray-500">每行一个域名，这些站点不自动接管。</p>
            </div>
          </div>
        </div>

        <div class="flex gap-3 mb-4">
          <button class="flex-1 py-2.5 px-4 border border-gray-300 rounded-lg shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
            @click="close">
            取消
          </button>
          <button class="flex-1 py-2.5 px-4 border border-gray-300 rounded-lg shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
            @click="resetSettings">
            重置
          </button>
          <button :disabled="saving" class="flex-1 py-2.5 px-4 border border-gray-300 rounded-lg shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
            @click="saveSettings">
            保存设置
          </button>
        </div>
      </div>
    </div>
  `
};
