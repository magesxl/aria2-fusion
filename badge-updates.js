function createBadgeUpdates({ request = requestAria2, connect, setText }) {
  let connection;
  let socket;
  let retryTimer;
  let eventTimer;
  let badgeText;

  function display(text) {
    if (text === badgeText) return;
    setText(text);
    badgeText = text;
  }

  function now() {
    return performance.timeOrigin + performance.now();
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

  async function readStats(current) {
    if (current.pending) {
      current.refreshRequested = true;
      return current.pending;
    }

    const observedAt = now();
    current.pending = (async () => {
      try {
        const stats = await request(current.config, 'aria2.getGlobalStat');
        publish(current, getPendingDownloadCount(stats), observedAt);
      } catch {
        publish(current, 0, observedAt);
      }
    })();

    try {
      await current.pending;
    } finally {
      current.pending = undefined;
      if (connection === current && current.refreshRequested) {
        current.refreshRequested = false;
        void readStats(current);
      }
    }
  }

  function refresh() {
    if (connection) return readStats(connection);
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
    connection = {
      config,
      startedAt: now(),
      observedAt: -Infinity,
      pending: undefined,
      refreshRequested: false
    };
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

  return { setConnection, observe, refresh };
}
