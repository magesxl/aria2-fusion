import { sameAria2Connection } from './aria2.js';

/**
 * @param {object} options
 * @param {Function} options.fetch
 * @param {(result: any) => void} options.onResult
 * @param {(error: unknown) => void} options.onError
 * @param {() => void} [options.onIdle]
 */
// 按连接轮询：合并并发请求、连接切换时取消并丢弃旧结果。
export function createConnectionPoller({ fetch, onResult, onError, onIdle }) {
  let connection;
  let controller;
  let running;
  let refreshRequested = false;

  function cancel() {
    controller?.abort();
    controller = undefined;
    running = undefined;
    refreshRequested = false;
  }

  function setConnection(config) {
    if (sameAria2Connection(connection, config)) return false;
    cancel();
    connection = config;
    return true;
  }

  function refresh() {
    if (!connection) return;
    if (running) {
      refreshRequested = true;
      return running;
    }

    const config = connection;
    const current = new AbortController();
    controller = current;
    running = (async () => {
      try {
        const result = await fetch(config, current.signal);
        // 已有更新的刷新在等，旧快照直接丢掉，避免界面回退。
        if (controller === current && !refreshRequested) onResult(result);
      } catch (error) {
        if (controller === current && !refreshRequested) onError(error);
      } finally {
        if (controller === current) {
          controller = undefined;
          running = undefined;
          if (refreshRequested) {
            refreshRequested = false;
            void refresh();
          } else {
            onIdle?.();
          }
        }
      }
    })();
    return running;
  }

  return { setConnection, refresh, cancel };
}
