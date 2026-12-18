import { sameAria2Connection } from './aria2.js';
import { downloadOptions, filenameFromPath, isHttpUrl, readCookieHeader } from './download-source.js';

export function createDownloadHandoff({ readConfig, downloads, inspect, tasksFor, report, cookies }) {
  const pending = new Set();
  const changed = new Set();

  async function snapshot(id) {
    const [download] = await downloads.search({ id });
    return download;
  }

  function isEligible(download, config, url) {
    const size = download?.fileSize >= 0 ? download.fileSize : download?.totalBytes;
    return config.enabled && download?.state === 'in_progress' && !download.paused &&
      size > config.fileSize * 1024 * 1024 && isHttpUrl(url);
  }

  async function isStillEligible(id, original, url, source) {
    const current = await readConfig();
    const download = await snapshot(id);
    const currentUrl = download?.finalUrl || download?.url;
    return sameAria2Connection(original, current) &&
      isEligible(download, current, currentUrl) && (currentUrl === url || currentUrl === source.url) &&
      (!(download.totalBytes > 0) || download.totalBytes === source.length);
  }

  async function discard(tasks, gid) {
    try {
      await tasks.remove(gid);
      return true;
    } catch {
      report('cleanupFailed');
      return false;
    }
  }

  async function handle(id) {
    if (pending.has(id)) {
      changed.add(id);
      return;
    }
    pending.add(id);
    let tasks;
    let gid;
    let canceledBrowserDownload = false;

    try {
      const config = await readConfig();
      if (!config.enabled) return;
      const download = await snapshot(id);
      const url = download?.finalUrl || download?.url;
      if (!isEligible(download, config, url)) return;

      let source = await inspect(url);
      // 探测不可用或匿名探测被登录页挡住时，沿用已知总大小交给 aria2 验证，失败就回滚。
      const verifyInAria2 = !source.anonymousGetVerified && download.totalBytes > 0 && isHttpUrl(url);
      if (verifyInAria2) {
        source = { ...source, url, length: download.totalBytes, filename: undefined };
      }
      if (!source.anonymousGetVerified && !verifyInAria2) return;
      if (!verifyInAria2 && download.totalBytes > 0 && source.length !== download.totalBytes) return;
      if (!await isStillEligible(id, config, url, source)) return;

      tasks = tasksFor(config);
      const options = downloadOptions(source, {
        filename: filenameFromPath(download.filename) || source.filename,
        referrer: download.referrer,
        cookieHeader: await readCookieHeader(cookies, source.url)
      });
      gid = await tasks.add([source.url], options);
      if (verifyInAria2) await tasks.verifyTransfer(gid, source.length);
      if (!await isStillEligible(id, config, url, source)) {
        if (await discard(tasks, gid)) gid = undefined;
        return;
      }

      try {
        await downloads.cancel(id);
      } catch (error) {
        // 浏览器可能已取消下载，但回调报告错误。
        const latest = await snapshot(id).catch(() => undefined);
        if (latest?.state !== 'interrupted' || latest.error !== 'USER_CANCELED') throw error;
      }
      canceledBrowserDownload = true;
      const finalDownload = await snapshot(id).catch(() => undefined);
      if (finalDownload && (finalDownload.state !== 'interrupted' || finalDownload.error !== 'USER_CANCELED')) {
        await discard(tasks, gid);
        return;
      }

      if (finalDownload) await downloads.erase({ id, state: 'interrupted' }).catch(() => {});
      report('completed');
    } catch {
      if (gid && !canceledBrowserDownload && await discard(tasks, gid)) gid = undefined;
      report('failed');
    } finally {
      pending.delete(id);
      const needsRecheck = changed.delete(id);
      if (needsRecheck && !gid && !canceledBrowserDownload) void handle(id);
    }
  }

  return handle;
}
