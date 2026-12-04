async function readDownloadTasks(config, signal) {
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

function createDownloadList({ render, read = readDownloadTasks, interval = 1000 }) {
  let config;
  let visible = true;
  let timer;
  let request;
  let refreshRequested = false;
  let tasks;

  async function load() {
    const current = new AbortController();
    request = current;
    refreshRequested = false;

    try {
      const result = await read(config, current.signal);
      if (request !== current || refreshRequested) return;
      tasks = result;
      render({ state: 'ready', tasks });
    } catch {
      if (request !== current || refreshRequested) return;
      render({ state: 'error', tasks });
    } finally {
      if (request === current) {
        request = undefined;
        if (refreshRequested) refresh();
        else timer = setTimeout(refresh, interval);
      }
    }
  }

  function refresh() {
    clearTimeout(timer);
    if (!visible || !config) return;
    if (request) {
      refreshRequested = true;
      return;
    }
    void load();
  }

  function cancel() {
    clearTimeout(timer);
    const previous = request;
    request = undefined;
    previous?.abort();
  }

  function setConnection(next) {
    if (sameAria2Connection(config, next)) return;
    cancel();
    config = next;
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
