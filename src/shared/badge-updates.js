import { parseAria2Url, requestAria2, sameAria2Connection } from './aria2.js';
import { pendingCountFromStats } from './pending-count.js';
import { createConnectionPoller } from './connection-poller.js';
import { createConfigSync } from './config-sync.js';

// 后台与弹窗的 observedAt 必须来自同一时钟才能比较先后。
export function observationTime() {
  return performance.timeOrigin + performance.now();
}

export function createBadgeUpdates({ request = requestAria2, connect, setText }) {
  let connection;
  let socket;
  let retryTimer;
  let eventTimer;
  let badgeText;
  let configSync;

  function display(text) {
    if (text === badgeText) return;
    setText(text);
    badgeText = text;
  }

  function publish(current, count, observedAt) {
    if (current !== connection || observedAt <= current.observedAt) return;
    current.observedAt = observedAt;
    display(Number.isSafeInteger(count) && count > 0 ? String(count) : '');
  }

  function observe(config, count, observedAt) {
    if (sameAria2Connection(connection?.config, config) &&
        Number.isSafeInteger(count) && count >= 0 && Number.isFinite(observedAt) &&
        observedAt >= connection.startedAt) {
      publish(connection, count, observedAt);
    }
  }

  const poller = createConnectionPoller({
    async fetch(config, signal) {
      const observedAt = observationTime();
      const stats = await request(config, 'aria2.getGlobalStat', [], signal).catch(() => undefined);
      return { observedAt, count: stats ? pendingCountFromStats(stats) : 0 };
    },
    onResult: ({ observedAt, count }) => publish(connection, count, observedAt),
    onError: () => {}
  });

  function refresh() {
    if (connection) return poller.refresh();
  }

  function openSocket(current, retryDelay) {
    const url = parseAria2Url(current.config.rpcUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const nextSocket = connect(url);
    socket = nextSocket;

    nextSocket.onopen = () => {
      retryDelay = 2000;
      if (current === connection) void refresh();
    };
    nextSocket.onmessage = event => {
      if (current !== connection) return;
      try {
        if (!JSON.parse(event.data)?.method?.startsWith('aria2.on')) return;
      } catch {
        return;
      }
      clearTimeout(eventTimer);
      // Aria2 can emit the event before its counters change.
      eventTimer = setTimeout(() => void refresh(), 300);
    };
    nextSocket.onclose = () => {
      if (current === connection) {
        retryTimer = setTimeout(() => openSocket(current, Math.min(retryDelay * 2, 30000)), retryDelay);
      }
    };
  }

  function setConnection(config) {
    if (sameAria2Connection(connection?.config, config)) return false;
    connection = { config, startedAt: observationTime(), observedAt: -Infinity };
    poller.setConnection(config);
    clearTimeout(retryTimer);
    clearTimeout(eventTimer);
    socket?.close();
    socket = undefined;
    display('');
    void refresh();
    try {
      openSocket(connection, 2000);
    } catch {
      // HTTP refresh remains available.
    }
    return true;
  }

  // 只有最后一次设置读取能切换连接；失败时等下一次存储变更或闹钟重试。
  async function syncConfig(readConfig, reload = false) {
    configSync ??= createConfigSync({ readConfig });
    const config = await configSync.sync();
    if (config && !setConnection(config) && reload) void refresh();
  }

  return { setConnection, observe, refresh, syncConfig };
}
