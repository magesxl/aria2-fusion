import { affectsAria2Config, defaultAria2Config, readAria2Config } from './shared/aria2.js';
import { createAria2Tasks } from './shared/aria2-tasks.js';
import { createDownloadSubmission } from './shared/download-submission.js';
import { createLocalFolderOpener } from './shared/local-folder.js';
import { createDownloadHandoff } from './shared/download-handoff.js';
import { createBadgeUpdates } from './shared/badge-updates.js';
import { createTaskCommandHandler, taskCommandAction } from './shared/task-commands.js';
import { createTakeover } from './shared/takeover.js';
import { createConfigSync } from './shared/config-sync.js';

const badgeRefreshAlarm = 'refresh-download-badge';

// Service Worker：chrome 作为 adapter 注入，事件接线与消息路由都收在这个 module 里。
export function createBackground({ chrome, connect = url => new WebSocket(url) }) {
  const readConfig = () => readAria2Config(chrome.storage.sync);

  // webRequest 监听器只能同步判定，规则配置用内存缓存在存储变更时刷新。
  let runtimeConfig = defaultAria2Config;
  const configSync = createConfigSync({ readConfig });
  async function syncRuntimeConfig() {
    const config = await configSync.sync();
    if (config) runtimeConfig = config;
  }

  const takeover = createTakeover({ getConfig: () => runtimeConfig });

  const badge = createBadgeUpdates({
    connect,
    setText: text => { void chrome.action.setBadgeText({ text }); }
  });
  const configureBadge = reload => badge.syncConfig(readConfig, reload);

  const submission = createDownloadSubmission({ cookies: chrome.cookies, tasksFor: createAria2Tasks });

  const handOffBrowserDownload = createDownloadHandoff({
    readConfig,
    downloads: chrome.downloads,
    submission,
    takeover,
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

  const contextMenuSources = {
    'aria2-download-link': 'linkUrl',
    'aria2-download-image': 'srcUrl',
    'aria2-download-video': 'srcUrl',
    'aria2-download-audio': 'srcUrl'
  };

  const taskCommands = createTaskCommandHandler({
    readConfig,
    tasksFor: createAria2Tasks,
    submit: submission.submit,
    openFolder: createLocalFolderOpener({
      isAllowedFileSchemeAccess: () => chrome.extension.isAllowedFileSchemeAccess(),
      createTab: options => chrome.tabs.create(options)
    })
  });

  function showNotification(title, message) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title,
      message
    }, () => { void chrome.runtime.lastError; });
  }

  function install() {
    chrome.webRequest.onBeforeSendHeaders.addListener(
      details => takeover.observeRequest(details),
      { urls: ['http://*/*', 'https://*/*'] },
      ['requestHeaders', 'extraHeaders']
    );
    chrome.webRequest.onHeadersReceived.addListener(
      details => takeover.observeResponse(details),
      { urls: ['http://*/*', 'https://*/*'] },
      ['responseHeaders', 'extraHeaders']
    );

    chrome.downloads.onCreated.addListener(download => {
      void handOffBrowserDownload(download.id);
    });
    chrome.downloads.onChanged.addListener(change => {
      if (change.fileSize || change.totalBytes || change.finalUrl) {
        void handOffBrowserDownload(change.id);
      }
    });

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
      void syncRuntimeConfig();
    });

    chrome.contextMenus.onClicked.addListener(async (info, tab) => {
      const url = info[contextMenuSources[info.menuItemId]];
      if (!url) return;
      try {
        const config = await readConfig();
        await submission.submit(config, url, {}, info.frameUrl || info.pageUrl || tab?.url);
        void badge.refresh();
        showNotification('下载已添加', '下载已发送到 Aria2。');
      } catch {
        showNotification('添加下载失败', '请检查下载链接和 Aria2 连接。');
      }
    });

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.action === 'observeBadge') {
        badge.observe(message.connection, message.count, message.observedAt);
        return;
      }
      if (message.action !== taskCommandAction) return;

      taskCommands.handle(message).then(response => {
        if (message.command !== 'open') void badge.refresh();
        sendResponse(response);
      });
      return true;
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (!affectsAria2Config(changes, area)) return;
      void syncRuntimeConfig();
      void configureBadge();
    });
    chrome.alarms.onAlarm.addListener(alarm => {
      if (alarm.name === badgeRefreshAlarm) void configureBadge(true);
    });
    chrome.runtime.onStartup.addListener(() => {
      void syncRuntimeConfig();
      void configureBadge(true);
    });
    void chrome.alarms.get(badgeRefreshAlarm).then(alarm => {
      if (!alarm) return chrome.alarms.create(badgeRefreshAlarm, { periodInMinutes: 0.5 });
    }).catch(error => console.warn('无法安排徽章刷新', error));
    void chrome.action.setBadgeBackgroundColor({ color: '#E0E0E0' });
    void syncRuntimeConfig();
    void configureBadge();
  }

  return { install };
}
