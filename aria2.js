const defaultAria2Config = Object.freeze({
  rpcUrl: 'http://localhost:6800/jsonrpc',
  secret: '',
  enabled: true,
  fileSize: 10
});

const aria2StorageKeys = ['rpcUrl', 'aria2rpcUrl', 'aria2secret', 'aria2enabled', 'aria2fileSize', 'secret', 'enabled', 'fileSize'];

function affectsAria2Config(changes, area) {
  return area === 'sync' && aria2StorageKeys.some(key => Object.hasOwn(changes, key));
}

async function readAria2Config() {
  const stored = await chrome.storage.sync.get(aria2StorageKeys);
  return {
    rpcUrl: stored.rpcUrl ?? stored.aria2rpcUrl ?? defaultAria2Config.rpcUrl,
    secret: stored.aria2secret ?? stored.secret ?? defaultAria2Config.secret,
    enabled: stored.aria2enabled ?? stored.enabled ?? defaultAria2Config.enabled,
    fileSize: stored.aria2fileSize ?? stored.fileSize ?? defaultAria2Config.fileSize
  };
}

function writeAria2Config(config) {
  return chrome.storage.sync.set({
    rpcUrl: config.rpcUrl,
    aria2secret: config.secret,
    aria2enabled: config.enabled,
    aria2fileSize: config.fileSize
  });
}

function parseAria2Url(value) {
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

function withAria2Token(config, params) {
  return config.secret ? [`token:${config.secret}`, ...params] : params;
}

function getPendingDownloadCount(stats) {
  return Number(stats.numActive) + Number(stats.numWaiting);
}

let nextAria2RequestId = 0;

async function requestAria2(config, method, params = []) {
  const url = parseAria2Url(config.rpcUrl);
  const id = String(++nextAria2RequestId);
  const response = await fetch(url.href, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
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

async function stopAria2Task(config, gid) {
  try {
    await requestAria2(config, 'aria2.forceRemove', [gid]);
  } catch (error) {
    const task = await requestAria2(config, 'aria2.tellStatus', [gid, ['status']]);
    if (!['complete', 'error', 'removed'].includes(task.status)) throw error;
    return;
  }

  for (let attempt = 0; attempt < 12; attempt++) {
    const task = await requestAria2(config, 'aria2.tellStatus', [gid, ['status']]);
    if (['complete', 'error', 'removed'].includes(task.status)) return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('任务仍在停止，请稍后刷新');
}
