import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { createAria2Tasks } from '../src/shared/aria2-tasks.js';
import { downloadOptions, filenameFromDisposition, inspectDownloadUrl, readCookieHeader } from '../src/shared/download-source.js';
import { createDownloadHandoff } from '../src/shared/download-handoff.js';
import { createDownloadSubmission } from '../src/shared/download-submission.js';
import { createLocalFolderOpener } from '../src/shared/local-folder.js';
import { createDownloadList } from '../src/shared/download-list.js';
import { createBadgeUpdates, observationTime } from '../src/shared/badge-updates.js';
import { createConnectionPoller } from '../src/shared/connection-poller.js';
import { pendingCount, pendingCountFromStats } from '../src/shared/pending-count.js';
import { downloadStatus, formatTask, formatBytes, sparklineGeometry, totalSpeed } from '../src/shared/download-view.js';
import { createTaskCommandHandler, requestTaskCommand, taskCommandAction } from '../src/shared/task-commands.js';

const config = { rpcUrl: 'http://127.0.0.1:6800/jsonrpc', secret: 'fixture', enabled: true, fileSize: 1 };
const next = { ...config, rpcUrl: 'http://127.0.0.1:6801/jsonrpc' };

const flush = () => new Promise(resolve => setImmediate(resolve));

test('retry reports the replacement even if removing the old result fails', async () => {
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
    submission: createDownloadSubmission({
      inspect: async url => ({
        url,
        length: item.totalBytes,
        anonymousGetVerified: true,
        supportsRanges: false
      })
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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, { headers, credentials, method = 'GET' }) => {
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
  };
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
    submission: createDownloadSubmission({ inspect: inspectDownloadUrl }),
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
  globalThis.fetch = originalFetch;
  assert.deepEqual(probeRequests[0], [original, 'bytes=0-99', 'include', 'GET']);
  assert.deepEqual(events, [['add', redirected, 'file.tgz', '1'], 'cancel', 'erase', 'completed']);
});

test('a timed-out GitHub asset probe keeps Chrome running until aria2 verifies the transfer', async () => {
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
    submission: createDownloadSubmission({
      async inspect(url) {
        assert.equal(url, asset);
        return { url, probeUnavailable: true };
      }
    }),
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
  const encoded = '%E4%B8%9C%E9%83%A8%E6%96%B0%E5%9F%8E.gfc2';
  assert.equal(filenameFromDisposition(`attachment; filename="${encoded}"`), '东部新城.gfc2');
  assert.equal(filenameFromDisposition(`attachment; filename*=UTF-8''${encoded}`), '东部新城.gfc2');
  assert.equal(filenameFromDisposition('attachment; filename="100%.txt"'), '100%.txt');
});

test('authenticated downloads carry browser cookies to aria2 and verify there', async () => {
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
    submission: createDownloadSubmission({
      inspect: async url => ({ url, anonymousGetVerified: false, probeUnavailable: false }),
      cookies: { getAll: async () => [{ name: 'id', value: 'abc' }] }
    }),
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

test('formatTask keeps the existing row display shape', () => {
  assert.deepEqual(structuredClone(formatTask({
    status: 'active',
    files: [{ path: 'D:\\dl\\file.bin', uris: [{ uri: 'https://example.test/file.bin' }] }],
    completedLength: '512',
    totalLength: '1024',
    downloadSpeed: '2048'
  })), {
    filename: 'file.bin',
    url: 'https://example.test/file.bin',
    progress: 50,
    progressText: '512 B / 1 KB (50%)',
    speed: '2 KB/s',
    statusText: '下载中',
    errorMessage: '',
    filesize: '1 KB'
  });

  const fallback = formatTask({ status: 'error', errorCode: '1', errorMessage: 'x'.repeat(60), files: [{ uris: [{ uri: 'https://example.test/a/b/file.iso' }] }] });
  assert.equal(fallback.filename, 'file.iso');
  assert.equal(fallback.errorMessage.length, 40);
  assert.equal(fallback.statusText, '错误');

  const empty = formatTask({ status: 'removed' });
  assert.equal(empty.filename, '未知文件');
  assert.equal(empty.progressText, '0 B / 未知 (0%)');
  assert.equal(empty.statusText, '已移除');
  assert.equal(formatTask({ status: 'weird' }).statusText, '未知');
});

test('pending count and total speed share one definition', () => {
  const tasks = [
    { status: 'active', downloadSpeed: '100' },
    { status: 'waiting' },
    { status: 'paused', downloadSpeed: '20' },
    { status: 'complete', downloadSpeed: '500' },
    { status: 'error', downloadSpeed: 'bad' },
    { status: 'removed' }
  ];
  assert.equal(pendingCount(tasks), 3);
  assert.equal(pendingCountFromStats({ numActive: '2', numWaiting: '1' }), 3);
  assert.equal(totalSpeed(tasks), 620);
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
});

test('connection poller coalesces refreshes and drops superseded results', async () => {
  const reads = [];
  const results = [];
  const errors = [];
  let idle = 0;
  const poller = createConnectionPoller({
    fetch(config, signal) {
      const pending = Promise.withResolvers();
      reads.push({ config, signal, ...pending });
      return pending.promise;
    },
    onResult: result => results.push(result),
    onError: error => errors.push(error.message),
    onIdle: () => { idle++; }
  });

  assert.equal(poller.setConnection(config), true);
  assert.equal(poller.setConnection({ ...config }), false);
  poller.refresh();
  poller.refresh();
  assert.equal(reads.length, 1);
  reads[0].resolve('stale');
  await flush();
  assert.equal(reads.length, 2);
  reads[1].resolve('fresh');
  await flush();
  assert.deepEqual(results, ['fresh']);
  assert.equal(idle, 1);

  poller.refresh();
  reads[2].reject(new Error('down'));
  await flush();
  assert.deepEqual(errors, ['down']);
  assert.equal(idle, 2);

  poller.refresh();
  poller.setConnection(next);
  assert.equal(reads[3].signal.aborted, true);
  reads[3].resolve('old-server');
  await flush();
  assert.deepEqual(results, ['fresh']);
  assert.equal(idle, 2);
});

test('task command protocol is owned by one module', async () => {
  const calls = [];
  const tasks = {
    pause: async gid => { calls.push(['pause', gid]); return 'OK'; },
    completedDirectory: async () => 'D:\\dl'
  };
  const handler = createTaskCommandHandler({
    readConfig: async () => config,
    tasksFor: () => tasks,
    submit: async (_, url, options) => { calls.push(['add', url, options]); return 'gid1'; },
    openFolder: async (target, directory) => { calls.push(['open', target.rpcUrl, directory]); }
  });

  const connection = { rpcUrl: config.rpcUrl, secret: config.secret };
  assert.deepEqual(structuredClone(await handler.handle({ action: taskCommandAction, command: 'pause', gid: 'g1', connection })),
    { success: true, result: 'OK' });
  assert.deepEqual(structuredClone(await handler.handle({ action: taskCommandAction, command: 'add', url: 'https://x/y', options: { priority: '1' }, connection })),
    { success: true, result: 'gid1' });
  const opened = await handler.handle({ action: taskCommandAction, command: 'open', gid: 'g1', connection });
  assert.equal(opened.success, true);
  assert.deepEqual(calls, [
    ['pause', 'g1'],
    ['add', 'https://x/y', { priority: '1' }],
    ['open', config.rpcUrl, 'D:\\dl']
  ]);

  const mismatch = await handler.handle({ action: taskCommandAction, command: 'pause', gid: 'g1', connection: { ...connection, rpcUrl: next.rpcUrl } });
  assert.equal(mismatch.success, false);
  assert.match(mismatch.error, /连接已切换/);
  const unknown = await handler.handle({ action: taskCommandAction, command: 'walkThePlank', connection });
  assert.deepEqual(structuredClone(unknown), { success: false, error: '未知任务操作' });

  const sent = [];
  const result = await requestTaskCommand(async message => {
    sent.push(structuredClone(message));
    return { success: true, result: 42 };
  }, config, 'retry', { gid: 'g9' });
  assert.equal(result, 42);
  assert.deepEqual(sent, [{ action: 'taskCommand', command: 'retry', connection, gid: 'g9' }]);
  await assert.rejects(() => requestTaskCommand(async () => ({ success: false, error: 'boom' }), config, 'retry', { gid: 'g9' }), /boom/);
  await assert.rejects(() => requestTaskCommand(async () => undefined, config, 'retry', { gid: 'g9' }), /后台未返回操作结果/);
});

test('sparkline geometry maps history into the 96x24 box', () => {
  const { points, line, area } = sparklineGeometry([0, 100, 50], 96, 24, 3);
  assert.deepEqual(structuredClone(points), [{ x: 3, y: 21 }, { x: 48, y: 3 }, { x: 93, y: 12 }]);
  assert.equal(line, 'M3.0 21.0 L48.0 3.0 L93.0 12.0');
  assert.equal(area, 'M3.0 21.0 L48.0 3.0 L93.0 12.0 L93.0 24 L3.0 24 Z');

  const idle = sparklineGeometry([0, 0], 96, 24, 3);
  assert.deepEqual(structuredClone(idle.points), [{ x: 3, y: 21 }, { x: 93, y: 21 }]);
  const single = sparklineGeometry([0], 96, 24, 3);
  assert.equal(single.points.length, 1);
  assert.equal(single.points[0].y, 21);
});

test('download submission builds options and priority from one interface', async () => {
  const added = [];
  const submission = createDownloadSubmission({
    inspect: async url => ({ url, filename: 'probe.bin', length: 5, anonymousGetVerified: true, supportsRanges: true }),
    cookies: { getAll: async () => [{ name: 'sid', value: '1' }] }
  });
  const tasks = { add: async (uris, options, position) => { added.push({ uris, options, position }); return 'gid'; } };

  await submission.submit(tasks, 'https://example.test/a.bin', { maxConnectionPerServer: '4', priority: '2' }, 'https://ref.test/page');
  assert.deepEqual(structuredClone(added[0]), {
    uris: ['https://example.test/a.bin'],
    options: { out: 'probe.bin', 'max-connection-per-server': '4', header: ['Cookie: sid=1'], referer: 'https://ref.test/' },
    position: 0
  });

  await submission.submit(tasks, 'https://example.test/b.bin', { maxConnectionPerServer: '99' });
  assert.equal(added[1].options['max-connection-per-server'], undefined);
  assert.equal(added[1].position, undefined);
});

test('local folder opener restricts remote aria2 and encodes the path', async () => {
  const tabs = [];
  const opener = createLocalFolderOpener({
    isAllowedFileSchemeAccess: async () => true,
    createTab: async options => tabs.push(options)
  });
  await opener(config, 'D:\\dl\\中文 目录');
  assert.deepEqual(structuredClone(tabs), [{ url: 'file:///D:/dl/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/' }]);
  await assert.rejects(() => opener({ ...config, rpcUrl: 'http://nas.test:6800/jsonrpc' }, 'D:\\dl'), /下载目录位于 Aria2 服务器/);
  await assert.rejects(() => opener(config, '//dl'), /无法打开下载目录/);

  const denied = createLocalFolderOpener({
    isAllowedFileSchemeAccess: async () => false,
    createTab: async () => { throw new Error('should not open'); }
  });
  await assert.rejects(() => denied(config, '/dl'), /允许访问文件网址/);
});

test('badge config sync discards stale settings reads', async () => {
  const texts = [];
  const badge = createBadgeUpdates({
    request: () => new Promise(() => {}),
    connect: () => ({ close() {} }),
    setText: text => texts.push(text)
  });
  const reads = [];
  const readConfig = () => {
    const pending = Promise.withResolvers();
    reads.push(pending);
    return pending.promise;
  };
  const stale = badge.syncConfig(readConfig);
  const fresh = badge.syncConfig(readConfig);
  reads[1].resolve(next);
  await flush();
  reads[0].resolve(config);
  await stale;
  await fresh;

  const observedAt = observationTime() + 1000;
  badge.observe(config, 3, observedAt);
  badge.observe(next, 2, observedAt);
  assert.deepEqual(texts, ['', '2']);
});

