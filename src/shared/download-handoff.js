import { sameAria2Connection } from './aria2.js';
import { filenameFromPath, isHttpUrl } from './download-source.js';

export function createDownloadHandoff({ readConfig, downloads, submission, takeover, report }) {
  const pending = new Set();
  const changed = new Set();

  async function snapshot(id) {
    const [download] = await downloads.search({ id });
    return download;
  }

  function findContext(url, download) {
    return takeover.contextFor(url) ||
      (download?.url && download.url !== url ? takeover.contextFor(download.url) : undefined);
  }

  // 请求阶段已拿到响应头时直接复用大小、文件名和 UA，省掉整轮探测。
  async function contextSource(context, url) {
    const target = context?.url || url;
    if (!context || !(context.length > 0) || !isHttpUrl(target)) return undefined;
    let supportsRanges = false;
    if (context.acceptRanges && submission.verifyRanges) {
      try {
        supportsRanges = await submission.verifyRanges(target, context.length);
      } catch {
        supportsRanges = false;
      }
    }
    return {
      url: target,
      filename: context.filename,
      length: context.length,
      supportsRanges,
      anonymousGetVerified: true,
      probeUnavailable: false
    };
  }

  async function isStillEligible(id, original, url, source, context) {
    const current = await readConfig();
    const download = await snapshot(id);
    const currentUrl = download?.finalUrl || download?.url;
    return sameAria2Connection(original, current) &&
      takeover.isEligible(download, current, currentUrl, context) &&
      (currentUrl === url || currentUrl === source.url) &&
      (!(download.totalBytes > 0) || download.totalBytes === source.length);
  }

  async function discard(config, gid) {
    try {
      await submission.discard(config, gid);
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
    let config;
    let gid;
    let canceledBrowserDownload = false;
    let context;

    try {
      config = await readConfig();
      if (!config.enabled) return;
      const download = await snapshot(id);
      const url = download?.finalUrl || download?.url;
      context = findContext(url, download);
      if (!takeover.isEligible(download, config, url, context)) return;

      let source = await contextSource(context, url);
      if (!source) source = await submission.inspect(url);
      // 探测不可用或匿名探测被登录页挡住时，沿用已知总大小交给 aria2 验证，失败就回滚。
      const verifyInAria2 = !source.anonymousGetVerified && download.totalBytes > 0 && isHttpUrl(url);
      if (verifyInAria2) {
        source = { ...source, url, length: download.totalBytes, filename: undefined };
      }
      if (!source.anonymousGetVerified && !verifyInAria2) return;
      if (!verifyInAria2 && download.totalBytes > 0 && source.length !== download.totalBytes) return;
      if (!await isStillEligible(id, config, url, source, context)) return;

      gid = await submission.add(config, source, {
        filename: filenameFromPath(download.filename),
        referrer: context?.referer || download.referrer,
        userAgent: context?.userAgent
      });
      if (verifyInAria2) await submission.verifyPending(config, gid, source.length);
      if (!await isStillEligible(id, config, url, source, context)) {
        if (await discard(config, gid)) gid = undefined;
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
        await discard(config, gid);
        return;
      }

      if (finalDownload) await downloads.erase({ id, state: 'interrupted' }).catch(() => {});
      report('completed');
    } catch {
      if (gid && !canceledBrowserDownload && await discard(config, gid)) gid = undefined;
      report('failed');
    } finally {
      pending.delete(id);
      const needsRecheck = changed.delete(id);
      if (needsRecheck && !gid && !canceledBrowserDownload) void handle(id);
    }
  }

  return handle;
}
