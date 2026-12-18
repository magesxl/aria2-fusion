importScripts('aria2.js', 'download-source.js', 'aria2-tasks.js', 'download-handoff.js', 'badge-updates.js');

const badgeRefreshAlarm = 'refresh-download-badge';
const badge = createBadgeUpdates({
  connect: url => new WebSocket(url),
  setText: text => { void chrome.action.setBadgeText({ text }); }
});
let badgeSettingsRead = 0;

async function configureBadge(refresh = false) {
  const read = ++badgeSettingsRead;
  try {
    const config = await readAria2Config();
    if (read === badgeSettingsRead && !badge.setConnection(config) && refresh) void badge.refresh();
  } catch {
    // The next storage change or alarm can retry.
  }
}

const handOffBrowserDownload = createDownloadHandoff({
  readConfig: readAria2Config,
  downloads: chrome.downloads,
  inspect: inspectDownloadUrl,
  tasksFor: createAria2Tasks,
  cookies: chrome.cookies,
  report(outcome) {
    switch (outcome) {
      case 'completed':
        void badge.refresh();
        showNotification('下载已接管', '下载已交给 Aria2。');
        break;
      case 'failed':
        showNotification('自动接管失败', '请在 Chrome 下载列表查看原任务。');
        break;
      case 'cleanupFailed':
        showNotification('接管任务清理失败', '请检查 Aria2 和 Chrome 中的下载任务。');
        break;
    }
  }
});

chrome.downloads.onCreated.addListener(download => {
  void handOffBrowserDownload(download.id);
});
chrome.downloads.onChanged.addListener(change => {
  if (change.fileSize || change.totalBytes || change.finalUrl) {
    void handOffBrowserDownload(change.id);
  }
});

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
  void configureBadge();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const url = info[contextMenuSources[info.menuItemId]];
  if (!url) return;
  try {
    const config = await readAria2Config();
    await submitDownload(createAria2Tasks(config), url, {}, info.frameUrl || info.pageUrl || tab?.url);
    void badge.refresh();
    showNotification('下载已添加', '下载已发送到 Aria2。');
  } catch {
    showNotification('添加下载失败', '请检查下载链接和 Aria2 连接。');
  }
});

const taskCommands = {
  add: (tasks, message) => submitDownload(tasks, message.url, message.options),
  pause: (tasks, message) => tasks.pause(message.gid),
  resume: (tasks, message) => tasks.resume(message.gid),
  remove: (tasks, message) => tasks.remove(message.gid),
  retry: (tasks, message) => tasks.retry(message.gid),
  clear: tasks => tasks.clear(),
  open: async (tasks, message, config) => {
    const directory = await tasks.completedDirectory(message.gid);
    await openLocalDownloadFolder(config, directory);
  }
};

async function runTaskCommand(message) {
  if (!Object.hasOwn(taskCommands, message.command)) throw new Error('未知任务操作');
  const config = await readAria2Config();
  if (!sameAria2Connection(config, message.connection)) {
    throw new Error('Aria2 连接已切换，请在当前列表重新操作');
  }

  try {
    return await taskCommands[message.command](createAria2Tasks(config), message, config);
  } finally {
    if (message.command !== 'open') void badge.refresh();
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'observeBadge') {
    badge.observe(message.connection, message.count, message.observedAt);
    return;
  }
  if (message.action !== 'taskCommand') return;

  runTaskCommand(message).then(
    result => sendResponse({ success: true, result }),
    error => sendResponse({ success: false, error: error.message || '操作失败' })
  );
  return true;
});

async function submitDownload(tasks, url, input = {}, referrer) {
  const source = await inspectDownloadUrl(parseDownloadUrl(url).href);
  const connectionLimit = Number(input.maxConnectionPerServer);
  const options = downloadOptions(source, {
    filename: source.filename,
    referrer,
    cookieHeader: await readCookieHeader(chrome.cookies, source.url),
    connectionLimit: Number.isInteger(connectionLimit) && connectionLimit >= 1 && connectionLimit <= 16
      ? connectionLimit : undefined
  });
  const position = input.priority === '2' ? 0 : input.priority === '1' ? 1 : undefined;
  return tasks.add([source.url], options, position);
}

async function openLocalDownloadFolder(config, directory) {
  const { hostname } = parseAria2Url(config.rpcUrl);
  if (hostname !== 'localhost' && hostname !== '[::1]' && !/^127(?:\.\d{1,3}){3}$/.test(hostname)) {
    throw new Error('下载目录位于 Aria2 服务器：' + directory);
  }

  const normalized = directory.replace(/\\/g, '/');
  const drive = normalized.match(/^([a-z]:)\//i);
  if ((!drive && !normalized.startsWith('/')) || normalized.startsWith('//')) {
    throw new Error('无法打开下载目录：' + directory);
  }
  const segments = normalized.slice(drive ? drive[0].length : 1).split('/').filter(Boolean);
  const path = (drive ? drive[1] + '/' : '') + segments.map(encodeURIComponent).join('/');
  if (!await chrome.extension.isAllowedFileSchemeAccess()) {
    throw new Error('请在扩展详情中开启“允许访问文件网址”。下载目录：' + directory);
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

chrome.storage.onChanged.addListener((changes, area) => {
  if (affectsAria2Config(changes, area)) void configureBadge();
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === badgeRefreshAlarm) void configureBadge(true);
});
chrome.runtime.onStartup.addListener(() => { void configureBadge(true); });
void chrome.alarms.get(badgeRefreshAlarm).then(alarm => {
  if (!alarm) return chrome.alarms.create(badgeRefreshAlarm, { periodInMinutes: 0.5 });
}).catch(error => console.warn('无法安排徽章刷新', error));
void chrome.action.setBadgeBackgroundColor({ color: '#E0E0E0' });
void configureBadge();
