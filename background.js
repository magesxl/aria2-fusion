importScripts('aria2.js');

const browserHandoffs = new Set();
const changedDuringHandoff = new Set();
const badgeRefreshAlarm = 'refresh-download-badge';
let badgeSocket;
let badgeRetry;
let badgeEventRefresh;
let badgeRequest = 0;

chrome.downloads.onCreated.addListener(download => {
  void handOffBrowserDownload(download.id);
});

chrome.downloads.onChanged.addListener(change => {
  if (change.fileSize || change.totalBytes || change.finalUrl) {
    void handOffBrowserDownload(change.id);
  }
});

async function handOffBrowserDownload(id) {
  if (browserHandoffs.has(id)) {
    changedDuringHandoff.add(id);
    return;
  }
  browserHandoffs.add(id);
  let handedOffGid;
  let config;

  try {
    config = await readAria2Config();
    if (!config.enabled) return;

    const [download] = await chrome.downloads.search({ id });
    const size = download?.fileSize >= 0 ? download.fileSize : download?.totalBytes;
    const url = download?.finalUrl || download?.url;
    if (download?.state !== 'in_progress' || download.paused ||
        !(size > config.fileSize * 1024 * 1024) || !isHttpUrl(url)) return;

    const source = await inspectDownloadUrl(url);
    if (source.url !== url || !source.anonymousGetVerified ||
        (download.totalBytes > 0 && source.length !== download.totalBytes)) return;
    const options = downloadOptions(source, {
      filename: filenameFromPath(download.filename) || source.filename,
      referrer: download.referrer
    });
    const currentConfig = await readAria2Config();
    if (!currentConfig.enabled || currentConfig.rpcUrl !== config.rpcUrl ||
        currentConfig.secret !== config.secret || size <= currentConfig.fileSize * 1024 * 1024) return;
    const [latest] = await chrome.downloads.search({ id });
    if (latest?.state !== 'in_progress' || latest.paused || (latest.finalUrl || latest.url) !== url) return;

    handedOffGid = await addAria2Uris(config, [source.url], options);
    const [beforeCancel] = await chrome.downloads.search({ id });
    const saved = await readAria2Config();
    if (!saved.enabled || saved.rpcUrl !== config.rpcUrl || saved.secret !== config.secret ||
        size <= saved.fileSize * 1024 * 1024 ||
        beforeCancel?.state !== 'in_progress' || beforeCancel.paused ||
        (beforeCancel.finalUrl || beforeCancel.url) !== url) {
      await discardHandoff(config, handedOffGid);
      return;
    }

    await chrome.downloads.cancel(id);
    const gid = handedOffGid;
    handedOffGid = undefined;
    const [canceled] = await chrome.downloads.search({ id }).catch(() => [undefined]);
    if (canceled && (canceled.state !== 'interrupted' || canceled.error !== 'USER_CANCELED')) {
      await discardHandoff(config, gid);
      return;
    }

    if (canceled) await chrome.downloads.erase({ id, state: 'interrupted' }).catch(() => {});
    void refreshBadge();
    showNotification('下载已接管', '下载已交给 Aria2。');
  } catch {
    if (handedOffGid) await discardHandoff(config, handedOffGid);
    showNotification('自动接管失败', '请在 Chrome 下载列表查看原任务。');
  } finally {
    browserHandoffs.delete(id);
    if (changedDuringHandoff.delete(id)) void handOffBrowserDownload(id);
  }
}

async function discardHandoff(config, gid) {
  try {
    await stopAria2Task(config, gid);
    await requestAria2(config, 'aria2.removeDownloadResult', [gid]);
  } catch {
    showNotification('接管任务清理失败', '请检查 Aria2 和 Chrome 中的下载任务。');
  }
}

const contextMenuSources = {
  'aria2-download-link': 'linkUrl',
  'aria2-download-image': 'srcUrl',
  'aria2-download-video': 'srcUrl',
  'aria2-download-audio': 'srcUrl'
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [context, title] of [
      ['link', '使用Aria2下载链接'],
      ['image', '使用Aria2下载图片'],
      ['video', '使用Aria2下载视频'],
      ['audio', '使用Aria2下载音频']
    ]) {
      chrome.contextMenus.create({ id: 'aria2-download-' + context, title, contexts: [context] });
    }
  });
  void startBadgeUpdates();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const url = info[contextMenuSources[info.menuItemId]];
  if (url) {
    void submitDownload(url, {}, info.frameUrl || info.pageUrl || tab?.url)
      .then(() => showNotification('下载已添加', '下载已发送到 Aria2。'))
      .catch(() => showNotification('添加下载失败', '请检查下载链接和 Aria2 连接。'));
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let operation;
  switch (message.action) {
    case 'addDownload':
      operation = submitDownload(message.url, message.options);
      break;
    case 'retryDownload':
      operation = retryAria2Download(message.gid);
      break;
    case 'openFolder':
      operation = openLocalDownloadFolder(message.gid);
      break;
    case 'refreshBadge':
      operation = refreshBadge();
      break;
    default:
      return;
  }

  operation.then(
    result => sendResponse({ success: true, result }),
    error => sendResponse({ success: false, error: error.message || '操作失败' })
  );
  return true;
});

async function submitDownload(url, input = {}, referrer) {
  const config = await readAria2Config();
  const source = await inspectDownloadUrl(parseDownloadUrl(url).href);
  const connectionLimit = Number(input.maxConnectionPerServer);
  const options = downloadOptions(source, {
    filename: source.filename,
    referrer,
    connectionLimit: Number.isInteger(connectionLimit) && connectionLimit >= 1 && connectionLimit <= 16
      ? connectionLimit : undefined
  });
  const position = input.priority === '2' ? 0 : input.priority === '1' ? 1 : undefined;
  const gid = await addAria2Uris(config, [source.url], options, position);
  void refreshBadge();
  return gid;
}

function parseDownloadUrl(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:', 'ftp:', 'sftp:', 'magnet:'].includes(url.protocol)) return url;
  } catch {
    // 无效 URL 与不支持的协议使用同一条提示。
  }
  throw new Error('请输入有效的 HTTP、HTTPS、FTP、SFTP 或磁力链接');
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(value || '');
}

function filenameFromPath(path) {
  return path?.split(/[\\/]/).pop();
}

function safeFilename(value) {
  return value?.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '');
}

function filenameFromDisposition(disposition) {
  if (!disposition) return undefined;
  const extended = disposition.match(/(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i);
  if (extended) {
    try {
      return safeFilename(decodeURIComponent(extended[1].trim()));
    } catch {
      // 畸形的扩展字段可以回退到普通 filename。
    }
  }
  const plain = disposition.match(/(?:^|;)\s*filename\s*=\s*(?:"((?:\\.|[^"])*)"|([^;]+))/i);
  return safeFilename(plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2]);
}

async function inspectDownloadUrl(url) {
  const source = { url, filename: undefined, length: 0, anonymousGetVerified: false, supportsRanges: false };
  if (!isHttpUrl(url)) return source;

  try {
    const signal = AbortSignal.timeout(3500);
    const head = await fetch(url, { method: 'HEAD', credentials: 'omit', signal });
    if (!head.ok) return source;

    const finalUrl = head.url || url;
    if (!isHttpUrl(finalUrl)) return source;
    source.url = finalUrl;
    source.filename = filenameFromDisposition(head.headers.get('Content-Disposition'));
    if (!source.filename) {
      const parsed = new URL(finalUrl);
      source.filename = filenameFromDisposition(parsed.searchParams.get('response-content-disposition'));
    }
    const length = Number(head.headers.get('Content-Length'));
    if (!Number.isSafeInteger(length) || length < 1) return source;
    source.length = length;

    const offsets = new Set([0, Math.floor(length / 2), Math.max(0, length - 100)]);
    for (const start of offsets) {
      const end = Math.min(start + 99, length - 1);
      const range = await fetch(finalUrl, {
        headers: { Range: 'bytes=' + start + '-' + end },
        credentials: 'omit',
        redirect: 'error',
        signal
      });
      const contentRange = range.headers.get('Content-Range')?.toLowerCase();
      const matchingRange = range.status === 206 && contentRange === 'bytes ' + start + '-' + end + '/' + length;
      if (start === 0) {
        source.anonymousGetVerified = matchingRange ||
          (range.status === 200 && Number(range.headers.get('Content-Length')) === length);
      }
      await range.body?.cancel();
      if (!matchingRange) return source;
    }
    source.supportsRanges = true;
  } catch {
    // 探测失败时仍可交给 Aria2，以单连接下载。
  }
  return source;
}

function downloadOptions(source, { filename, referrer, connectionLimit } = {}) {
  const options = {};
  if (source.url.startsWith('magnet:')) return options;
  const output = safeFilename(filename);
  if (output) options.out = output;
  if (connectionLimit) options['max-connection-per-server'] = String(connectionLimit);
  if (!isHttpUrl(source.url)) return options;

  const headers = [];
  if (isHttpUrl(referrer)) {
    const referrerUrl = new URL(referrer);
    options.referer = referrerUrl.origin + '/';
  }
  if (!source.supportsRanges) {
    options['max-connection-per-server'] = '1';
    options.split = '1';
  }
  return options;
}

async function addAria2Uris(config, uris, options, position) {
  const params = [uris, options];
  if (position !== undefined) params.push(position);
  const gid = await requestAria2(config, 'aria2.addUri', params);
  if (typeof gid !== 'string' || !/^[a-f\d]{16}$/i.test(gid)) {
    throw new Error('Aria2 未返回有效的下载任务编号');
  }
  return gid;
}

async function retryAria2Download(gid) {
  const config = await readAria2Config();
  const [task, options] = await Promise.all([
    requestAria2(config, 'aria2.tellStatus', [gid]),
    requestAria2(config, 'aria2.getOption', [gid])
  ]);
  if (task.status !== 'error') throw new Error('只有出错的任务可以重试');
  if (task.files?.length !== 1 || !task.files[0].uris?.length) {
    throw new Error('无法恢复原始下载链接，请使用原磁力链接或种子重新添加');
  }

  const uris = [...new Set(task.files[0].uris.map(({ uri }) => parseDownloadUrl(uri).href))];
  const retryOptions = { ...options };
  delete retryOptions.gid;
  if (retryOptions.pause) retryOptions.pause = 'false';
  if (retryOptions.header) {
    retryOptions.header = (Array.isArray(retryOptions.header) ? retryOptions.header : retryOptions.header.split(/\r?\n/))
      .filter(header => header && !/^\s*cookie\s*:/i.test(header));
  }
  const replacement = await addAria2Uris(config, uris, retryOptions);
  try {
    await requestAria2(config, 'aria2.removeDownloadResult', [gid]);
  } catch {
    throw new Error('已创建重试任务，但无法清除旧记录');
  } finally {
    void refreshBadge();
  }
  return replacement;
}

async function openLocalDownloadFolder(gid) {
  const config = await readAria2Config();
  const { hostname } = parseAria2Url(config.rpcUrl);
  const task = await requestAria2(config, 'aria2.tellStatus', [gid]);
  if (task.status !== 'complete' || !task.dir) throw new Error('找不到已完成任务的下载目录');
  if (hostname !== 'localhost' && hostname !== '[::1]' && !/^127(?:\.\d{1,3}){3}$/.test(hostname)) {
    throw new Error('下载目录位于 Aria2 服务器：' + task.dir);
  }

  const directory = task.dir.replace(/\\/g, '/');
  const drive = directory.match(/^([a-z]:)\//i);
  if ((!drive && !directory.startsWith('/')) || directory.startsWith('//')) {
    throw new Error('无法打开下载目录：' + task.dir);
  }
  const segments = directory.slice(drive ? drive[0].length : 1).split('/').filter(Boolean);
  const path = (drive ? drive[1] + '/' : '') + segments.map(encodeURIComponent).join('/');
  if (!await chrome.extension.isAllowedFileSchemeAccess()) {
    throw new Error('请在扩展详情中开启“允许访问文件网址”。下载目录：' + task.dir);
  }
  await chrome.tabs.create({ url: 'file:///' + (path && !path.endsWith('/') ? path + '/' : path) });
}

function showNotification(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message
  }, () => { void chrome.runtime.lastError; });
}

async function updateBadge(config) {
  const sequence = ++badgeRequest;
  let text = '';
  try {
    const stat = await requestAria2(config, 'aria2.getGlobalStat');
    const count = getPendingDownloadCount(stat);
    if (Number.isSafeInteger(count) && count > 0) text = String(count);
  } catch {
    // 连不上 RPC 时清除旧徽章。
  }
  if (sequence === badgeRequest) {
    void chrome.action.setBadgeText({ text });
    void chrome.action.setBadgeBackgroundColor({ color: '#E0E0E0' });
  }
}

async function refreshBadge() {
  const generation = badgeGeneration;
  try {
    const config = await readAria2Config();
    if (generation === badgeGeneration) await updateBadge(config);
  } catch {
    // 配置读取失败时等待下一次刷新。
  }
}

let badgeGeneration = 0;

async function startBadgeUpdates() {
  const generation = ++badgeGeneration;
  ++badgeRequest;
  clearTimeout(badgeRetry);
  clearTimeout(badgeEventRefresh);
  badgeSocket?.close();
  badgeSocket = undefined;
  try {
    const config = await readAria2Config();
    if (generation !== badgeGeneration) return;
    void updateBadge(config);
    connectBadgeSocket(config, generation, 2000);
  } catch {
    // 无效的连接配置由弹窗显示。
  }
}

function connectBadgeSocket(config, generation, retryDelay) {
  if (generation !== badgeGeneration) return;
  const url = parseAria2Url(config.rpcUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url);
  badgeSocket = socket;

  socket.onopen = () => {
    retryDelay = 2000;
    if (generation === badgeGeneration) void updateBadge(config);
  };
  socket.onmessage = event => {
    try {
      if (generation === badgeGeneration && JSON.parse(event.data)?.method?.startsWith('aria2.on')) {
        clearTimeout(badgeEventRefresh);
        // 给 Aria2 一点时间更新任务统计，并合并连续的状态通知。
        badgeEventRefresh = setTimeout(() => void updateBadge(config), 300);
      }
    } catch {
      // 忽略无效或与任务状态无关的通知。
    }
  };
  socket.onclose = () => {
    if (generation === badgeGeneration) {
      badgeRetry = setTimeout(() => connectBadgeSocket(config, generation, Math.min(retryDelay * 2, 30000)), retryDelay);
    }
  };
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (affectsAria2Config(changes, area)) void startBadgeUpdates();
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === badgeRefreshAlarm) void refreshBadge();
});
// WebSocket 通知可能丢失，Chrome 的闹钟也能在后台休眠后触发。
void chrome.alarms.get(badgeRefreshAlarm).then(alarm => {
  if (!alarm) return chrome.alarms.create(badgeRefreshAlarm, { periodInMinutes: 0.5 });
}).catch(error => console.warn('无法安排徽章刷新', error));
chrome.runtime.onStartup.addListener(startBadgeUpdates);
void startBadgeUpdates();
