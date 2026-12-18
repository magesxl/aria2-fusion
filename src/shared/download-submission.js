import { downloadOptions, inspectDownloadUrl, parseConnectionLimit, parseDownloadUrl, readCookieHeader, verifyRangeSupport } from './download-source.js';

// 下载入口共用的流程：探测链接 → 读取 Cookie → 生成 aria2 参数 → 提交任务。
export function createDownloadSubmission({ cookies, inspect = inspectDownloadUrl }) {
  function position(priority) {
    return priority === '2' ? 0 : priority === '1' ? 1 : undefined;
  }

  async function add(tasks, source, { filename, referrer, connectionLimit, priority, userAgent } = {}) {
    const options = downloadOptions(source, {
      filename: filename || source.filename,
      referrer,
      cookieHeader: await readCookieHeader(cookies, source.url),
      connectionLimit: parseConnectionLimit(connectionLimit),
      userAgent
    });
    return tasks.add([source.url], options, position(priority));
  }

  // 弹窗添加与右键菜单：从原始链接开始走完整流程。
  async function submit(tasks, url, input = {}, referrer) {
    const source = await inspect(parseDownloadUrl(url).href);
    return add(tasks, source, {
      filename: source.filename,
      referrer,
      connectionLimit: input.maxConnectionPerServer,
      priority: input.priority
    });
  }

  function inspectUrl(url) {
    return inspect(parseDownloadUrl(url).href);
  }

  return { inspect: inspectUrl, submit, add, verifyRanges: verifyRangeSupport };
}
