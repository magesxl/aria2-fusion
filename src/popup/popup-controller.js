import { computed, reactive, ref } from 'vue';
import { affectsAria2Config, readAria2Config, sameAria2Connection } from '../shared/aria2.js';
import { createDownloadList } from '../shared/download-list.js';
import { formatTask, totalSpeed } from '../shared/download-view.js';
import { pendingCount } from '../shared/pending-count.js';
import { observationTime } from '../shared/badge-updates.js';
import { requestTaskCommand } from '../shared/task-commands.js';

const MAX_DATA_POINTS = 30;

// 弹窗状态与编排：App 只负责模板，测试直接穿过这里。
export function createPopupController({
  readConfig = readAria2Config,
  sendMessage = message => chrome.runtime.sendMessage(message),
  watchStorage = listener => chrome.storage.onChanged.addListener(listener),
  confirmAction = message => confirm(message),
  createList = createDownloadList
} = {}) {
  const config = ref(null);
  const view = ref('main');
  const snapshot = ref({ state: 'loading', tasks: undefined });
  const connected = ref(null);
  const showAddModal = ref(false);
  const detailGid = ref(null);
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

  const downloadList = createList({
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
    void Promise.resolve(sendMessage({
      action: 'observeBadge',
      connection: { rpcUrl: config.value.rpcUrl, secret: config.value.secret },
      count: pendingCount(tasks),
      observedAt: observationTime()
    })).catch(() => {});
  }

  function applySettings(next) {
    const changed = !sameAria2Connection(config.value, next);
    config.value = next;
    if (changed) {
      history.value = [0];
      detailGid.value = null;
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
    return requestTaskCommand(sendMessage, config.value, command, payload);
  }

  async function clearAllTasks() {
    if (!config.value || clearing.value || !confirmAction('确定要停止所有下载并清空任务记录吗？')) return;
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

  function openDetail({ gid }) {
    detailGid.value = gid;
  }

  function closeDetail() {
    detailGid.value = null;
  }

  function openSettings() {
    view.value = 'settings';
    downloadList.setVisible(false);
  }

  function closeSettings() {
    view.value = 'main';
    downloadList.setVisible(true);
  }

  function setVisible(next) {
    downloadList.setVisible(next);
  }

  async function start() {
    try {
      applySettings(await readConfig());
    } catch {
      showToast('无法读取 Aria2 设置');
      return;
    }
    watchStorage(async (changes, area) => {
      if (!affectsAria2Config(changes, area)) return;
      try {
        applySettings(await readConfig());
      } catch {
        showToast('无法读取 Aria2 设置');
      }
    });
  }

  return {
    config, view, connected, showAddModal, detailGid, clearing, toasts, history, busyGids,
    rows, listStatus, emptyVisible,
    start, applySettings, showToast, clearAllTasks, addTask, runRowAction,
    openDetail, closeDetail, openSettings, closeSettings, setVisible
  };
}
