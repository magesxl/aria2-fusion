const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['aria2.js', 'download-source.js', 'aria2-tasks.js', 'download-handoff.js', 'download-list.js', 'badge-updates.js'];
const config = { rpcUrl: 'http://127.0.0.1:6800/jsonrpc', secret: 'fixture', enabled: true, fileSize: 1 };
const next = { ...config, rpcUrl: 'http://127.0.0.1:6801/jsonrpc' };

function loadExtensionScripts(globals = {}) {
  const context = vm.createContext({ URL, AbortController, AbortSignal, performance, setTimeout, clearTimeout, ...globals });
  for (const filename of scripts) {
    const source = fs.readFileSync(path.join(__dirname, '..', filename), 'utf8');
    vm.runInContext(source, context, { filename });
  }
  return context;
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('retry reports the replacement even if removing the old result fails', async () => {
  const { createAria2Tasks } = loadExtensionScripts();
  const calls = [];
  const tasks = createAria2Tasks(config, async (target, method, params) => {
    assert.equal(target, config);
    calls.push(method);
    switch (method) {
      case 'aria2.tellStatus':
        return { status: 'error', files: [{ uris: [{ uri: 'https://example.test/file.bin' }] }] };
      case 'aria2.getOption':
        return { out: 'file.bin', pause: 'true', gid: 'old', header: 'Cookie: sample\nAccept: */*' };
      case 'aria2.addUri':
        assert.deepEqual(structuredClone(params), [
          ['https://example.test/file.bin'],
          { out: 'file.bin', pause: 'false', header: ['Accept: */*'] }
        ]);
        return '1234567890abcdef';
      case 'aria2.removeDownloadResult':
        throw new Error('cleanup refused');
      default:
        throw new Error('Unexpected RPC method ' + method);
    }
  });

  const result = await tasks.retry('original');
  assert.deepEqual(structuredClone(result), { gid: '1234567890abcdef', oldResultRemoved: false });
  assert.deepEqual(calls.slice(-2), ['aria2.addUri', 'aria2.removeDownloadResult']);
});

test('clear collects waiting pages before stopping tasks and reports each failure', async () => {
  const { createAria2Tasks } = loadExtensionScripts();
  const calls = [];
  const tasks = createAria2Tasks(config, async (_, method, params) => {
    calls.push(method);
    switch (method) {
      case 'aria2.tellActive':
        return [{ gid: 'running' }];
      case 'aria2.tellWaiting':
        return params[0] === 0
          ? Array.from({ length: 1000 }, (_, index) => ({ gid: 'queue-' + index }))
          : [{ gid: 'last' }];
      case 'aria2.forceRemove':
        if (params[0] === 'queue-2') throw new Error('stop refused');
        return 'OK';
      case 'aria2.tellStatus':
        return { status: params[0] === 'queue-2' ? 'waiting' : 'removed' };
      case 'aria2.purgeDownloadResult':
        throw new Error('history refused');
      default:
        throw new Error('Unexpected RPC method ' + method);
    }
  });

  const result = await tasks.clear();
  assert.deepEqual(structuredClone(result), { failedGids: ['queue-2'], historyCleared: false });
  assert.deepEqual(calls.slice(0, 3), ['aria2.tellActive', 'aria2.tellWaiting', 'aria2.tellWaiting']);
  assert.equal(calls.filter(method => method === 'aria2.forceRemove').length, 1002);
});

test('coalesced Chrome events roll back on the original connection', async () => {
  const { createDownloadHandoff } = loadExtensionScripts();
  let current = config;
  const item = { state: 'in_progress', totalBytes: 3000000, fileSize: 3000000, url: 'https://example.test/file.bin' };
  const events = [];
  const adding = Promise.withResolvers();
  const addStarted = Promise.withResolvers();

  const handoff = createDownloadHandoff({
    readConfig: async () => current,
    downloads: {
      search: async () => [item],
      async cancel() { events.push('cancel'); },
      async erase() {}
    },
    inspect: async url => ({
      url,
      length: item.totalBytes,
      anonymousGetVerified: true,
      supportsRanges: false
    }),
    tasksFor(target) {
      return {
        async add() {
          events.push('add');
          addStarted.resolve();
          await adding.promise;
          return '1234567890abcdef';
        },
        async remove(gid) {
          assert.equal(target, config);
          events.push('rollback ' + gid);
        }
      };
    },
    report: outcome => events.push(outcome)
  });
  const running = handoff(1);
  await addStarted.promise;
  await handoff(1);
  current = { ...next, enabled: false };
  adding.resolve();
  await running;
  await flush();
  assert.deepEqual(events, ['add', 'rollback 1234567890abcdef']);
});

test('handoff uses a verified Release redirect when a later range probe times out', async () => {
  const events = [];
  const original = 'https://github.com/example/release/download/v1/file.tgz';
  const redirected = 'https://release-assets.githubusercontent.com/file.tgz?sig=fixture';
  const fileSize = 783838458;
  const download = {
    state: 'in_progress',
    totalBytes: fileSize,
    fileSize,
    url: original,
    finalUrl: original
  };
  const probeRequests = [];
  const { createDownloadHandoff, inspectDownloadUrl } = loadExtensionScripts({
    async fetch(url, { headers, credentials, method = 'GET' }) {
      probeRequests.push([url, headers?.Range, credentials, method]);
      if (url !== original || headers?.Range !== 'bytes=0-99' || method !== 'GET') {
        throw new Error('probe timed out');
      }
      download.finalUrl = redirected;
      return {
        ok: true,
        status: 206,
        url: redirected,
        headers: new Map([
          ['Content-Range', 'bytes 0-99/' + fileSize],
          ['Content-Length', '100'],
          ['Content-Disposition', 'attachment; filename="file.tgz"']
        ])
      };
    }
  });
  const handoff = createDownloadHandoff({
    readConfig: async () => config,
    downloads: {
      search: async () => [download],
      async cancel() {
        events.push('cancel');
        download.state = 'interrupted';
        download.error = 'USER_CANCELED';
      },
      erase: async () => events.push('erase')
    },
    inspect: inspectDownloadUrl,
    tasksFor: () => ({
      add: async (uris, options) => {
        events.push(['add', ...uris, options.out, options.split]);
        return '1234567890abcdef';
      },
      remove: async () => events.push('rollback')
    }),
    report: outcome => events.push(outcome)
  });

  await handoff(1);
  assert.deepEqual(probeRequests[0], [original, 'bytes=0-99', 'include', 'GET']);
  assert.deepEqual(events, [['add', redirected, 'file.tgz', '1'], 'cancel', 'erase', 'completed']);
});

test('a timed-out GitHub asset probe keeps Chrome running until aria2 verifies the transfer', async () => {
  const { createDownloadHandoff } = loadExtensionScripts();
  const release = 'https://github.com/example/project/releases/download/v1/file.tgz';
  const asset = 'https://release-assets.githubusercontent.com/file.tgz?sig=fixture';
  const item = { state: 'in_progress', fileSize: 3000000, totalBytes: 3000000, url: release, finalUrl: asset };
  const events = [];
  let verificationFails = true;
  const handoff = createDownloadHandoff({
    readConfig: async () => config,
    downloads: {
      search: async () => [item],
      async cancel() {
        events.push('cancel');
        item.state = 'interrupted';
        item.error = 'USER_CANCELED';
      },
      async erase() {}
    },
    async inspect(url) {
      assert.equal(url, asset);
      return { url, probeUnavailable: true };
    },
    tasksFor: () => ({
      async add(uris, options) {
        events.push(['add', ...uris, options.split]);
        return '1234567890abcdef';
      },
      async verifyTransfer(gid, expectedSize) {
        events.push(['verify', gid, expectedSize]);
        assert.equal(item.state, 'in_progress');
        if (verificationFails) throw new Error('aria2 could not download the asset');
      },
      async remove(gid) {
        events.push(['remove', gid]);
      }
    }),
    report: outcome => events.push(outcome)
  });

  const transfer = [['add', asset, '1'], ['verify', '1234567890abcdef', item.totalBytes]];
  await handoff(1);
  assert.deepEqual(events, [...transfer, ['remove', '1234567890abcdef'], 'failed']);
  assert.equal(item.state, 'in_progress');

  events.length = 0;
  verificationFails = false;
  await handoff(1);
  assert.deepEqual(events, [...transfer, 'cancel', 'completed']);
});

test('an invalidated list refetches and ignores results from an old connection', async () => {
  const { createDownloadList } = loadExtensionScripts();
  const reads = [];
  const rendered = [];
  const list = createDownloadList({
    render: snapshot => rendered.push(structuredClone(snapshot)),
    read(connection, signal) {
      const pending = Promise.withResolvers();
      reads.push({ connection, signal, ...pending });
      return pending.promise;
    }
  });

  list.setConnection(config);
  list.refresh();
  assert.equal(reads.length, 1);
  reads[0].resolve([{ gid: 'before-command' }]);
  await flush();
  assert.equal(reads.length, 2);
  assert.deepEqual(rendered, [{ state: 'loading', tasks: undefined }]);

  list.setConnection(next);
  assert.equal(reads[1].signal.aborted, true);
  assert.equal(reads[2].connection, next);
  reads[1].resolve([{ gid: 'previous-server' }]);
  reads[2].resolve([{ gid: 'current-server' }]);
  await flush();

  list.refresh();
  reads[3].reject(new Error('unavailable'));
  await flush();
  list.setVisible(false);
  assert.deepEqual(rendered.at(-1), { state: 'error', tasks: [{ gid: 'current-server' }] });
  assert.ok(!rendered.some(({ tasks }) => tasks?.some(({ gid }) => gid === 'previous-server')));
});

test('badge reuses popup statistics and discards stale counts', async () => {
  const { createBadgeUpdates } = loadExtensionScripts();
  const stats = [];
  const texts = [];
  const badge = createBadgeUpdates({
    request(_, method) {
      assert.equal(method, 'aria2.getGlobalStat');
      const pending = Promise.withResolvers();
      stats.push(pending);
      return pending.promise;
    },
    connect: () => ({ close() {} }),
    setText: text => texts.push(text)
  });

  badge.setConnection(config);
  const now = performance.timeOrigin + performance.now();
  badge.observe(config, 1, now + 1);
  badge.observe(config, 0, now + 2);
  stats[0].resolve({ numActive: '1', numWaiting: '0' });
  await flush();
  assert.deepEqual(texts, ['', '1', '']);
  assert.equal(stats.length, 1);

  badge.setConnection(next);
  badge.observe(config, 2, now + 10);
  stats[1].resolve({ numActive: '0', numWaiting: '0' });
  await flush();
  assert.deepEqual(texts, ['', '1', '']);
});

test('percent-encoded Chinese filename is decoded', () => {
  const { filenameFromDisposition } = loadExtensionScripts();
  const encoded = '%E4%B8%9C%E9%83%A8%E6%96%B0%E5%9F%8E.gfc2';
  assert.equal(filenameFromDisposition(`attachment; filename="${encoded}"`), '东部新城.gfc2');
  assert.equal(filenameFromDisposition(`attachment; filename*=UTF-8''${encoded}`), '东部新城.gfc2');
  assert.equal(filenameFromDisposition('attachment; filename="100%.txt"'), '100%.txt');
});

test('authenticated downloads carry browser cookies to aria2 and verify there', async () => {
  const { createDownloadHandoff, readCookieHeader, downloadOptions } = loadExtensionScripts();
  assert.equal(await readCookieHeader({ getAll: async () => [{ name: 'id', value: 'abc' }, { name: 'token', value: '1' }] }, 'https://nas.test/x'), 'id=abc; token=1');
  assert.equal(await readCookieHeader(undefined, 'https://nas.test/x'), undefined);
  assert.deepEqual(structuredClone(downloadOptions({ url: 'https://nas.test/file.rar' }, { filename: 'PC.rar', cookieHeader: 'id=abc' })), {
    out: 'PC.rar',
    header: ['Cookie: id=abc'],
    'max-connection-per-server': '1',
    split: '1'
  });

  const item = { state: 'in_progress', totalBytes: 3000000, fileSize: 3000000, filename: 'PC.rar', url: 'https://nas.test/fbdownload/PC.rar' };
  const events = [];
  const handoff = createDownloadHandoff({
    readConfig: async () => config,
    downloads: {
      search: async () => [item],
      async cancel() {
        events.push('cancel');
        item.state = 'interrupted';
        item.error = 'USER_CANCELED';
      },
      async erase() {}
    },
    inspect: async url => ({ url, anonymousGetVerified: false, probeUnavailable: false }),
    cookies: { getAll: async () => [{ name: 'id', value: 'abc' }] },
    tasksFor: () => ({
      async add(uris, options) {
        events.push(['add', ...uris, options.out, options.header]);
        return '1234567890abcdef';
      },
      async verifyTransfer(gid, expectedSize) {
        events.push(['verify', gid, expectedSize]);
      },
      async remove() {
        events.push('remove');
      }
    }),
    report: outcome => events.push(outcome)
  });
  await handoff(1);
  assert.deepEqual(structuredClone(events), [['add', item.url, 'PC.rar', ['Cookie: id=abc']], ['verify', '1234567890abcdef', 3000000], 'cancel', 'completed']);
});
