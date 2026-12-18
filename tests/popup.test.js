import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { Window } from 'happy-dom';

const tasks = [
  { gid: 'aaaaaaaaaaaaaaaa', status: 'active', files: [{ index: '1', path: 'D:\\dl\\Movie.mkv', length: '1000000', completedLength: '420000', selected: 'true', uris: [{ uri: 'https://example.test/Movie.mkv' }] }], totalLength: '1000000', completedLength: '420000', downloadSpeed: '51200', uploadSpeed: '1024', eta: '3600', connections: '6', infoHash: 'abc', numSeeders: '3', seeder: 'false' },
  { gid: 'bbbbbbbbbbbbbbbb', status: 'waiting', files: [{ path: '', uris: [{ uri: 'https://example.test/queue.iso' }] }], totalLength: '0', completedLength: '0', downloadSpeed: '0' },
  { gid: 'cccccccccccccccc', status: 'error', files: [{ path: 'D:\\dl\\broken.zip', uris: [{ uri: 'https://example.test/broken.zip' }] }], totalLength: '2048', completedLength: '0', downloadSpeed: '0', errorCode: '1', errorMessage: 'network down' }
];

const settle = () => new Promise(resolve => setTimeout(resolve, 30));

test('popup app renders tasks, sparkline, modal and settings with mocked chrome', async () => {
  const window = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'Event', 'MouseEvent']) {
    globalThis[key] = key === 'window' ? window : window[key];
  }
  const sent = [];
  globalThis.chrome = {
    storage: {
      sync: {
        get: async () => ({ rpcUrl: 'http://127.0.0.1:6800/jsonrpc', aria2secret: '', aria2enabled: true, aria2fileSize: 10 }),
        set: async () => {}
      },
      onChanged: { addListener() {} }
    },
    runtime: {
      sendMessage: async message => {
        sent.push(structuredClone(message));
        return { success: true, result: undefined };
      }
    }
  };
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    let result;
    if (body.method === 'system.multicall') result = [[tasks], [[]], [[]]];
    else if (body.method === 'aria2.tellStatus') result = tasks[0];
    else if (body.method === 'aria2.getPeers') {
      result = [{ seeder: 'true' }, { seeder: 'false' }, { seeder: 'false' }];
    } else result = { version: '1.37.0' };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), {
      headers: { 'Content-Type': 'application/json' }
    });
  };
  document.body.innerHTML = '<div id="app"></div>';

  const { createApp, nextTick } = await import('vue');
  const { default: App } = await import('../src/popup/App.js');
  const app = createApp(App);
  app.mount('#app');
  await settle();
  await settle();

  assert.match(document.body.textContent, /Movie\.mkv/);
  assert.match(document.body.textContent, /queue\.iso/);
  assert.match(document.body.textContent, /错误代码: 1/);
  assert.equal(document.querySelector('#heartbeatLine').getAttribute('d').startsWith('M'), true);
  assert.match(document.querySelector('#downloadSpeed').textContent, /50 KB\/s/);
  assert.match(document.body.textContent, /已连接/);
  assert.ok(sent.some(message => message.action === 'observeBadge' && message.count === 2));

  // 添加任务弹窗校验 + 提交
  document.querySelector('[title="添加任务"]').click();
  await nextTick();
  assert.match(document.body.textContent, /添加下载任务/);
  document.querySelector('[title="添加任务"]').click;
  const confirm = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === '开始下载');
  confirm.click();
  await nextTick();
  assert.ok(!sent.some(message => message.command === 'add'));

  const urlInput = document.querySelector('#downloadUrl');
  urlInput.value = 'https://example.test/new.zip';
  urlInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  document.querySelectorAll('button').forEach(button => {
    if (button.textContent.includes('高级选项')) button.click();
  });
  await nextTick();
  const priority = document.querySelector('#downloadPriority');
  priority.value = '2';
  priority.dispatchEvent(new window.Event('change', { bubbles: true }));
  await nextTick();
  [...document.querySelectorAll('button')].find(button => button.textContent.trim() === '开始下载').click();
  await settle();
  const addMessage = sent.find(message => message.command === 'add');
  assert.equal(addMessage.url, 'https://example.test/new.zip');
  assert.deepEqual(structuredClone(addMessage.options), { maxConnectionPerServer: 5, priority: '2' });

  // 打开设置后停止轮询并显示当前配置
  document.querySelector('[title="设置"]').click();
  await nextTick();
  assert.match(document.body.textContent, /Aria2 连接设置/);
  assert.equal(document.querySelector('#aria2url').value, 'http://127.0.0.1:6800/jsonrpc');

  app.unmount();
});

test('popup controller owns list, settings sync and command state', async () => {
  const window = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'Event', 'MouseEvent']) {
    globalThis[key] = key === 'window' ? window : window[key];
  }
  const config = { rpcUrl: 'http://127.0.0.1:6800/jsonrpc', secret: '', enabled: true, fileSize: 10 };
  const next = { ...config, rpcUrl: 'http://127.0.0.1:6801/jsonrpc' };
  const messages = [];
  const calls = [];
  let current = config;
  let render;
  let onStorage;
  const { createPopupController } = await import('../src/popup/popup-controller.js');
  const controller = createPopupController({
    readConfig: async () => current,
    sendMessage: async message => {
      messages.push(structuredClone(message));
      if (message.command === 'clear') return { success: true, result: { failedGids: ['g2'], historyCleared: false } };
      return { success: true, result: { oldResultRemoved: true } };
    },
    watchStorage: listener => { onStorage = listener; },
    confirmAction: () => true,
    createList(options) {
      render = options.render;
      return {
        setConnection: target => calls.push(['setConnection', target.rpcUrl]),
        setVisible: visible => calls.push(['setVisible', visible]),
        refresh: () => calls.push(['refresh'])
      };
    }
  });

  await controller.start();
  assert.deepEqual(calls[0], ['setConnection', config.rpcUrl]);

  render({ state: 'ready', tasks: [{ gid: 'aaaaaaaaaaaaaaaa', status: 'active', downloadSpeed: '100' }] });
  assert.equal(controller.connected.value, true);
  assert.equal(controller.rows.value[0].item.filename, '未知文件');
  assert.deepEqual([...controller.history.value], [0, 100]);
  const observed = messages.find(message => message.action === 'observeBadge');
  assert.equal(observed.count, 1);
  assert.equal(observed.connection.rpcUrl, config.rpcUrl);
  assert.ok(Number.isFinite(observed.observedAt));

  await controller.clearAllTasks();
  assert.match(controller.toasts.value.at(-1).message, /1 个任务无法停止，任务历史清除失败/);
  assert.equal(controller.clearing.value, false);

  current = next;
  await onStorage({ rpcUrl: next.rpcUrl }, 'sync');
  assert.deepEqual(calls.at(-1), ['setConnection', next.rpcUrl]);
  assert.deepEqual([...controller.history.value], [0]);

  await controller.runRowAction({ action: 'pause', gid: 'g1' });
  assert.ok(messages.some(message => message.command === 'pause' && message.gid === 'g1'));
  assert.equal(controller.busyGids.size, 0);
  assert.equal(controller.maskedGids.size, 0);

  // 打开文件夹不遮罩、不刷新列表
  const callsBeforeOpen = calls.length;
  await controller.runRowAction({ action: 'open', gid: 'g1' });
  assert.ok(messages.some(message => message.command === 'open' && message.gid === 'g1'));
  assert.equal(calls.length, callsBeforeOpen);

  controller.openSettings();
  assert.deepEqual(calls.at(-1), ['setVisible', false]);
});

test('popup controller masks only remove and retry rows while busy', async () => {
  const window = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'Event', 'MouseEvent']) {
    globalThis[key] = key === 'window' ? window : window[key];
  }
  const config = { rpcUrl: 'http://127.0.0.1:6800/jsonrpc', secret: '', enabled: true, fileSize: 10 };
  const pending = [];
  const { createPopupController } = await import('../src/popup/popup-controller.js');
  const controller = createPopupController({
    readConfig: async () => config,
    sendMessage: () => {
      const request = Promise.withResolvers();
      pending.push(request);
      return request.promise;
    },
    watchStorage: () => {},
    confirmAction: () => true,
    createList: () => ({ setConnection: () => {}, setVisible: () => {}, refresh: () => {} })
  });
  await controller.start();

  const actions = [
    ['pause', false],
    ['resume', false],
    ['remove', true],
    ['retry', true]
  ];
  for (const [action, masked] of actions) {
    const running = controller.runRowAction({ action, gid: 'g1' });
    assert.equal(controller.busyGids.has('g1'), true);
    assert.equal(controller.maskedGids.has('g1'), masked);
    pending.at(-1).resolve({ success: true, result: { oldResultRemoved: true } });
    await running;
    assert.equal(controller.busyGids.has('g1'), false);
    assert.equal(controller.maskedGids.has('g1'), false);
  }
});

test('popup controller discards stale settings reads', async () => {
  const window = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'Event', 'MouseEvent']) {
    globalThis[key] = key === 'window' ? window : window[key];
  }
  const config = { rpcUrl: 'http://127.0.0.1:6800/jsonrpc', secret: '', enabled: true, fileSize: 10 };
  const next = { ...config, rpcUrl: 'http://127.0.0.1:6801/jsonrpc' };
  const reads = [];
  const calls = [];
  let onStorage;
  const { createPopupController } = await import('../src/popup/popup-controller.js');
  const controller = createPopupController({
    readConfig: () => {
      const pending = Promise.withResolvers();
      reads.push(pending);
      return pending.promise;
    },
    sendMessage: async () => ({ success: true }),
    watchStorage: listener => { onStorage = listener; },
    confirmAction: () => true,
    createList: () => ({
      setConnection: target => calls.push(['setConnection', target.rpcUrl]),
      setVisible: () => {},
      refresh: () => {}
    })
  });

  const started = controller.start();
  reads[0].resolve(config);
  await started;
  assert.deepEqual(calls, [['setConnection', config.rpcUrl]]);

  const stale = onStorage({ rpcUrl: 'x' }, 'sync');
  const fresh = onStorage({ rpcUrl: 'y' }, 'sync');
  reads[2].resolve(next);
  await fresh;
  reads[1].resolve(config);
  await stale;
  assert.deepEqual(calls, [['setConnection', config.rpcUrl], ['setConnection', next.rpcUrl]]);
});
