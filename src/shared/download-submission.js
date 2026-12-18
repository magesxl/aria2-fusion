import { createAria2Tasks } from './aria2-tasks.js';
import { downloadOptions, inspectDownloadUrl, parseConnectionLimit, parseDownloadUrl, readCookieHeader, verifyRangeSupport } from './download-source.js';

// 下载入口共用的流程：探测链接 → 读取 Cookie → 生成 aria2 参数 → 提交任务。
export function createDownloadSubmission({ cookies, inspect = inspectDownloadUrl, tasksFor = createAria2Tasks }) {
  function position(priority) {
    return priority === '2' ? 0 : priority === '1' ? 1 : undefined;
  }

  async function add(config, source, { filename, referrer, connectionLimit, priority, userAgent } = {}) {
    const options = downloadOptions(source, {
      filename: filename || source.filename,
      referrer,
      cookieHeader: await readCookieHeader(cookies, source.url),
      connectionLimit: parseConnectionLimit(connectionLimit),
      userAgent
    });
    return tasksFor(config).add([source.url], options, position(priority));
  }

  // 弹窗添加与右键菜单：从原始链接开始走完整流程。
  async function submit(config, url, input = {}, referrer) {
    const source = await inspect(parseDownloadUrl(url).href);
    return add(config, source, {
      filename: source.filename,
      referrer,
      connectionLimit: input.maxConnectionPerServer,
      priority: input.priority
    });
  }

  function inspectUrl(url) {
    return inspect(parseDownloadUrl(url).href);
  }

  function verifyPending(config, gid, expectedSize) {
    return tasksFor(config).verifyTransfer(gid, expectedSize);
  }

  function discard(config, gid) {
    return tasksFor(config).remove(gid);
  }

  return { inspect: inspectUrl, submit, add, verifyPending, discard, verifyRanges: verifyRangeSupport };
}
