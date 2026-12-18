import { defaultDownloadExtensions, parseExtensionList, parseSiteList } from './download-rules.js';

export const defaultAria2Config = Object.freeze({
  rpcUrl: 'http://localhost:6800/jsonrpc',
  secret: '',
  enabled: true,
  fileSize: 10,
  extensions: defaultDownloadExtensions,
  onlySites: [],
  skipSites: []
});

const aria2StorageKeys = [
  'rpcUrl', 'aria2rpcUrl', 'aria2secret', 'aria2enabled', 'aria2fileSize', 'secret', 'enabled', 'fileSize',
  'aria2extensions', 'aria2onlySites', 'aria2skipSites'
];

export function affectsAria2Config(changes, area) {
  return area === 'sync' && aria2StorageKeys.some(key => Object.hasOwn(changes, key));
}

export async function readAria2Config(storage = chrome.storage.sync) {
  const stored = await storage.get(aria2StorageKeys);
  return {
    rpcUrl: stored.rpcUrl ?? stored.aria2rpcUrl ?? defaultAria2Config.rpcUrl,
    secret: stored.aria2secret ?? stored.secret ?? defaultAria2Config.secret,
    enabled: stored.aria2enabled ?? stored.enabled ?? defaultAria2Config.enabled,
    fileSize: stored.aria2fileSize ?? stored.fileSize ?? defaultAria2Config.fileSize,
    extensions: stored.aria2extensions === undefined
      ? [...defaultDownloadExtensions]
      : parseExtensionList(stored.aria2extensions),
    onlySites: parseSiteList(stored.aria2onlySites),
    skipSites: parseSiteList(stored.aria2skipSites)
  };
}

export function writeAria2Config(config, storage = chrome.storage.sync) {
  return storage.set({
    rpcUrl: config.rpcUrl,
    aria2secret: config.secret,
    aria2enabled: config.enabled,
    aria2fileSize: config.fileSize,
    aria2extensions: config.extensions === undefined
      ? [...defaultDownloadExtensions]
      : parseExtensionList(config.extensions),
    aria2onlySites: parseSiteList(config.onlySites),
    aria2skipSites: parseSiteList(config.skipSites)
  });
}

export function parseAria2Url(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('请输入有效的 Aria2 RPC 地址');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('Aria2 RPC 地址必须是 HTTP 或 HTTPS 地址');
  }
  return url;
}

export function withAria2Token(config, params) {
  return config.secret ? [`token:${config.secret}`, ...params] : params;
}

export function sameAria2Connection(first, second) {
  return Boolean(first && second && first.rpcUrl === second.rpcUrl && first.secret === second.secret);
}

let nextAria2RequestId = 0;

export async function requestAria2(config, method, params = [], signal) {
  const url = parseAria2Url(config.rpcUrl);
  const id = String(++nextAria2RequestId);
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(url.href, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params: method === 'system.multicall' ? params : withAria2Token(config, params)
    })
  });
  if (!response.ok) throw new Error(`Aria2 HTTP 错误（${response.status}）`);

  const data = await response.json();
  if (data?.id !== id) throw new Error('Aria2 返回了无效的 RPC 响应');
  if (data.error) throw new Error(data.error.message || 'Aria2 请求失败');
  if (!Object.hasOwn(data, 'result')) throw new Error('Aria2 响应缺少结果');
  return data.result;
}
