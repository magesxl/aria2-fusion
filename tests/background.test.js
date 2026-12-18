import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { createBackground } from '../src/background-app.js';
import { observationTime } from '../src/shared/badge-updates.js';

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

function createEvent() {
  const listeners = [];
  return {
    listeners,
    addListener: listener => listeners.push(listener),
    fire: (...args) => listeners.map(listener => listener(...args))
  };
}

test('background module wires chrome events and messages through one interface', async () => {
  const texts = [];
  const notifications = [];
  const menus = [];
  const alarms = [];
  const rpcCalls = [];
  let stored = {
    rpcUrl: 'http://127.0.0.1:6800/jsonrpc',
    aria2enabled: true,
    aria2fileSize: 1
  };
  const events = {
    beforeSend: createEvent(),
    headersReceived: createEvent(),
    downloadCreated: createEvent(),
    downloadChanged: createEvent(),
    installed: createEvent(),
    menuClicked: createEvent(),
    message: createEvent(),
    storageChanged: createEvent(),
    alarm: createEvent(),
    startup: createEvent()
  };
  const chrome = {
    webRequest: {
      onBeforeSendHeaders: events.beforeSend,
      onHeadersReceived: events.headersReceived
    },
    action: {
      setBadgeText: async ({ text }) => { texts.push(text); },
      setBadgeBackgroundColor: async () => {}
    },
    cookies: { getAll: async () => [] },
    downloads: {
      onCreated: events.downloadCreated,
      onChanged: events.downloadChanged,
      search: async () => [],
      cancel: async () => {},
      erase: async () => {}
    },
    runtime: {
      onInstalled: events.installed,
      onMessage: events.message,
      onStartup: events.startup
    },
    storage: {
      sync: {
        get: async keys => Object.fromEntries(keys.filter(key => key in stored).map(key => [key, stored[key]])),
        set: async value => Object.assign(stored, value)
      },
      onChanged: events.storageChanged
    },
    contextMenus: {
      removeAll: callback => callback(),
      create: options => menus.push(options),
      onClicked: events.menuClicked
    },
    notifications: {
      create: (options, callback) => {
        notifications.push(options);
        callback?.();
      }
    },
    extension: { isAllowedFileSchemeAccess: async () => true },
    tabs: { create: async () => {} },
    alarms: {
      get: async () => undefined,
      create: (name, info) => { alarms.push([name, info]); },
      onAlarm: events.alarm
    }
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('jsonrpc')) {
      const body = JSON.parse(init.body);
      rpcCalls.push(body.method);
      let result;
      if (body.method === 'aria2.getGlobalStat') result = { numActive: '2', numWaiting: '0' };
      else if (body.method === 'aria2.addUri') result = '1234567890abcdef';
      else if (body.method === 'aria2.pause') result = 'OK';
      else result = { version: '1.37.0' };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), {
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(null, {
      status: 206,
      headers: {
        'Content-Range': 'bytes 0-99/2048',
        'Content-Disposition': 'attachment; filename="file.bin"'
      }
    });
  };

  createBackground({ chrome, connect: () => ({ close() {} }) }).install();
  await settle();

  assert.deepEqual(alarms, [['refresh-download-badge', { periodInMinutes: 0.5 }]]);
  assert.equal(events.beforeSend.listeners.length, 1);
  assert.equal(events.headersReceived.listeners.length, 1);
  assert.equal(events.downloadCreated.listeners.length, 1);
  assert.equal(events.downloadChanged.listeners.length, 1);
  assert.equal(texts.at(-1), '2');

  events.installed.fire();
  assert.equal(menus.length, 4);

  const connection = { rpcUrl: stored.rpcUrl, secret: '' };
  events.message.fire(
    { action: 'observeBadge', connection, count: 5, observedAt: observationTime() + 1000 },
    {},
    () => {}
  );
  assert.equal(texts.at(-1), '5');

  const responses = [];
  events.message.fire(
    { action: 'taskCommand', command: 'pause', gid: 'g1', connection },
    {},
    response => responses.push(response)
  );
  await settle();
  assert.deepEqual(structuredClone(responses), [{ success: true, result: 'OK' }]);
  assert.ok(rpcCalls.includes('aria2.pause'));

  await Promise.all(events.menuClicked.fire({
    menuItemId: 'aria2-download-link',
    linkUrl: 'https://example.test/file.bin',
    pageUrl: 'https://site.test/'
  }, { url: 'https://site.test/' }));
  await settle();
  assert.ok(rpcCalls.includes('aria2.addUri'));
  assert.ok(notifications.some(({ title }) => title === '下载已添加'));

  globalThis.fetch = originalFetch;
});
