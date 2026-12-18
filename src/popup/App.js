import { computed, onMounted, reactive, ref } from 'vue';
import { affectsAria2Config, readAria2Config, sameAria2Connection } from '../shared/aria2.js';
import { createDownloadList } from '../shared/download-list.js';
import { formatTask, pendingCount, totalSpeed } from '../shared/download-view.js';
import { requestTaskCommand } from '../shared/task-commands.js';
import Sparkline from './Sparkline.js';
import TaskRow from './TaskRow.js';
import AddTaskModal from './AddTaskModal.js';
import SettingsPanel from './SettingsPanel.js';

const MAX_DATA_POINTS = 30;

export default {
  components: { Sparkline, TaskRow, AddTaskModal, SettingsPanel },
  setup() {
    const config = ref(null);
    const view = ref('main');
    const snapshot = ref({ state: 'loading', tasks: undefined });
    const connected = ref(null);
    const showAddModal = ref(false);
    const clearing = ref(false);
    const toasts = ref([]);
    const history = ref([0]);
    const busyGids = reactive(new Set());
    let nextToastId = 0;

    const rows = computed(() => {
      const seen = new Set();
      const result = [];
      for (const task of snapshot.value.tasks || []) {
        if (seen.has(task.gid)) continue;
        seen.add(task.gid);
        result.push({ task, item: formatTask(task) });
      }
      return result;
    });

    const listStatus = computed(() => {
      if (snapshot.value.state === 'loading') return '加载中…';
      if (snapshot.value.state === 'error') return '无法获取下载任务，正在重试';
      return '';
    });

    const emptyVisible = computed(() => snapshot.value.state === 'ready' && rows.value.length === 0);

    const downloadList = createDownloadList({
      render(next) {
        snapshot.value = next;
        if (next.state === 'ready') {
          connected.value = true;
          observeSpeed(next.tasks);
        } else if (next.state === 'error') {
          connected.value = false;
        }
      }
    });

    function observeSpeed(tasks) {
      const speed = totalSpeed(tasks);
      history.value = [...history.value, speed].slice(-MAX_DATA_POINTS);
      if (!config.value) return;
      void chrome.runtime.sendMessage({
        action: 'observeBadge',
        connection: { rpcUrl: config.value.rpcUrl, secret: config.value.secret },
        count: pendingCount(tasks),
        observedAt: performance.timeOrigin + performance.now()
      }).catch(() => {});
    }

    function applySettings(next) {
      const changed = !sameAria2Connection(config.value, next);
      config.value = next;
      if (changed) {
        history.value = [0];
        downloadList.setConnection(next);
      }
    }

    function showToast(message) {
      const id = ++nextToastId;
      toasts.value = [...toasts.value, { id, message }];
      setTimeout(() => {
        toasts.value = toasts.value.filter(toast => toast.id !== id);
      }, 3500);
    }

    function sendTaskCommand(command, payload) {
      return requestTaskCommand(message => chrome.runtime.sendMessage(message), config.value, command, payload);
    }

    async function clearAllTasks() {
      if (!config.value || clearing.value || !confirm('确定要停止所有下载并清空任务记录吗？')) return;
      clearing.value = true;
      try {
        const { failedGids, historyCleared } = await sendTaskCommand('clear');
        const warnings = [];
        if (failedGids.length) warnings.push('还有 ' + failedGids.length + ' 个任务无法停止');
        if (!historyCleared) warnings.push('任务历史清除失败');
        if (warnings.length) showToast(warnings.join('，'));
      } catch (error) {
        showToast('清空失败：' + error.message);
      } finally {
        clearing.value = false;
        downloadList.refresh();
      }
    }

    async function addTask(payload) {
      await sendTaskCommand('add', payload);
      downloadList.refresh();
    }

    async function runRowAction({ action, gid }) {
      if (!config.value || busyGids.has(gid)) return;
      busyGids.add(gid);
      try {
        const result = await sendTaskCommand(action, { gid });
        if (action === 'retry' && !result.oldResultRemoved) {
          showToast('已创建重试任务，但无法清除旧记录');
        }
      } catch (error) {
        showToast('操作失败：' + error.message);
      } finally {
        busyGids.delete(gid);
        downloadList.refresh();
      }
    }

    function openSettings() {
      view.value = 'settings';
      downloadList.setVisible(false);
    }

    function closeSettings() {
      view.value = 'main';
      downloadList.setVisible(true);
    }

    onMounted(async () => {
      window.addEventListener('beforeunload', () => downloadList.setVisible(false));
      try {
        applySettings(await readAria2Config());
      } catch {
        showToast('无法读取 Aria2 设置');
        return;
      }
      chrome.storage.onChanged.addListener(async (changes, area) => {
        if (!affectsAria2Config(changes, area)) return;
        try {
          applySettings(await readAria2Config());
        } catch {
          showToast('无法读取 Aria2 设置');
        }
      });
    });

    return {
      config, view, connected, showAddModal, clearing, toasts, history, busyGids,
      rows, listStatus, emptyVisible,
      applySettings, showToast, clearAllTasks, addTask, runRowAction, openSettings, closeSettings
    };
  },
  template: `
    <div class="flex flex-col h-full">
      <header class="p-4 bg-white border-b border-gray-200 shadow-sm">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              class="w-6 h-6 text-[#0284c7]" style="color: #0284c7;">
              <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"></path>
              <path d="M12 12v9"></path>
              <path d="m8 17 4 4 4-4"></path>
            </svg>
            <h1 class="text-xl font-semibold text-gray-800">Aria2 Fusion</h1>
          </div>
          <div class="px-3 py-1 rounded-full text-xs font-medium border flex items-center gap-1.5"
            :class="connected === false
              ? 'bg-red-100 text-red-700 border-red-200'
              : 'bg-emerald-100 text-emerald-700 border-emerald-200'">
            <span class="w-2 h-2 rounded-full" :class="connected === false ? 'bg-red-500' : 'bg-emerald-500 animate-pulse'"></span>
            {{ connected === null ? '正在连接…' : connected ? '已连接' : '连接失败' }}
          </div>
        </div>
      </header>

      <div class="bg-gray-50 border-b border-gray-200">
        <div class="flex items-center justify-between pl-0 pr-4 py-4">
          <sparkline :history="history"></sparkline>
          <div class="flex items-center space-x-1">
            <button class="p-2 rounded-lg bg-white hover:bg-gray-100 transition-all border border-gray-200 shadow-sm"
              title="添加任务" @click="showAddModal = true">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                class="text-gray-600">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>
            <button class="p-2 rounded-lg bg-white hover:bg-gray-100 transition-all border border-gray-200 shadow-sm"
              title="清空任务" :disabled="clearing" @click="clearAllTasks">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                class="text-gray-600">
                <path d="M3 6h18"></path>
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
              </svg>
            </button>
            <button class="p-2 rounded-lg bg-white hover:bg-gray-100 transition-all border border-gray-200 shadow-sm"
              title="设置" @click="openSettings">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                class="text-gray-600">
                <path
                  d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z">
                </path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div v-if="view === 'main'" class="flex-1 overflow-y-auto hide-scrollbar p-4 bg-white">
        <div class="text-sm text-gray-500" role="status">{{ listStatus }}</div>
        <div class="space-y-3">
          <task-row v-for="row in rows" :key="row.task.gid" :task="row.task" :item="row.item"
            :busy="busyGids.has(row.task.gid)" @action="runRowAction"></task-row>
        </div>
        <div v-if="emptyVisible" class="flex items-center justify-center h-24 p-2 rounded-lg bg-gray-50">
          <div class="text-center">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="1.5" class="w-8 h-8 text-gray-300 mx-auto mb-2">
              <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"></path>
              <path d="M12 12v9"></path><path d="m8 17 4 4 4-4"></path>
            </svg>
            <p class="text-gray-500 text-sm">暂无下载任务</p>
          </div>
        </div>
      </div>

      <settings-panel v-if="view === 'settings'" :config="config" @close="closeSettings" @saved="applySettings"></settings-panel>

      <add-task-modal v-if="showAddModal" :submit="addTask" @close="showAddModal = false"
        @error="showToast"></add-task-modal>

      <div v-for="toast in toasts" :key="toast.id"
        class="fixed bottom-4 left-4 bg-red-100 text-red-700 px-4 py-2 rounded-lg shadow-md z-50">{{ toast.message }}</div>
    </div>
  `
};
