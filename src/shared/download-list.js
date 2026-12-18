import { requestAria2, withAria2Token } from './aria2.js';
import { createConnectionPoller } from './connection-poller.js';

export async function readDownloadTasks(config, signal) {
  const keys = ['gid', 'status', 'files', 'totalLength', 'completedLength', 'downloadSpeed', 'errorCode', 'errorMessage'];
  const methods = [
    { methodName: 'aria2.tellActive', params: withAria2Token(config, [keys]) },
    { methodName: 'aria2.tellWaiting', params: withAria2Token(config, [0, 1000, keys]) },
    { methodName: 'aria2.tellStopped', params: withAria2Token(config, [0, 1000, keys]) }
  ];
  const results = await requestAria2(config, 'system.multicall', [methods], signal);
  if (!Array.isArray(results) || results.length !== methods.length ||
      results.some(result => !Array.isArray(result) || !Array.isArray(result[0]))) {
    throw new Error('Aria2 未返回完整的任务列表');
  }
  return results.flatMap(([tasks]) => tasks);
}

export function createDownloadList({ render, read = readDownloadTasks, interval = 1000, idleInterval = 4000, maxInterval = 30000 }) {
  let visible = true;
  let timer;
  let tasks;
  let delay = idleInterval;

  const poller = createConnectionPoller({
    fetch: (config, signal) => read(config, signal),
    onResult(result) {
      tasks = result;
      delay = tasks.some(({ status }) => status === 'active') ? interval : idleInterval;
      render({ state: 'ready', tasks });
    },
    onError() {
      // 出错后指数退避，避免对掉线的 Aria2 持续高频请求。
      delay = Math.min(delay * 2, maxInterval);
      render({ state: 'error', tasks });
    },
    onIdle() {
      clearTimeout(timer);
      if (visible) timer = setTimeout(refresh, delay);
    }
  });

  function refresh() {
    clearTimeout(timer);
    if (!visible) return;
    return poller.refresh();
  }

  function cancel() {
    clearTimeout(timer);
    poller.cancel();
  }

  function setConnection(next) {
    if (!poller.setConnection(next)) return;
    clearTimeout(timer);
    tasks = undefined;
    render({ state: 'loading', tasks });
    refresh();
  }

  function setVisible(next) {
    if (visible === next) return;
    visible = next;
    if (visible) refresh();
    else cancel();
  }

  return { setConnection, setVisible, refresh };
}
