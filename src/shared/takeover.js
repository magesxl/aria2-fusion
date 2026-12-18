import { isHttpUrl } from './download-source.js';
import { classifyResponse, headerMap, siteAllows } from './download-rules.js';

// 接管判定与请求上下文缓存：“这个下载要不要接管”只在这里定义。
// shortcut: SW 重启时内存缓存丢失，此时退回原有的探测流程
export function createTakeover({ getConfig, maxEntries = 200, ttl = 60000, now = Date.now }) {
  const requests = new Map();
  const responses = new Map();

  function remember(key, map, entry) {
    map.delete(key);
    map.set(key, entry);
    while (map.size > maxEntries) map.delete(map.keys().next().value);
  }

  // 总开关与站点规则：webRequest 缓存与下载接管判定共用同一条规则。
  function allows(url, config) {
    return Boolean(config?.enabled) && isHttpUrl(url) && siteAllows(url, config);
  }

  function observeRequest(details) {
    if (!isHttpUrl(details.url)) return;
    const headers = headerMap(details.requestHeaders);
    remember(details.url, requests, {
      method: details.method,
      referer: headers.referer,
      userAgent: headers['user-agent']
    });
  }

  function observeResponse(details) {
    if (!isHttpUrl(details.url) || ![200, 206].includes(details.statusCode)) return;
    const config = getConfig();
    if (!allows(details.url, config)) return;
    const response = classifyResponse({
      url: details.url,
      headers: details.responseHeaders,
      extensions: config.extensions
    });
    if (!response.matched) return;

    const request = requests.get(details.url);
    requests.delete(details.url);
    // aria2 无法重放 POST 请求体，只有 GET/HEAD 才能安全交给它。
    if (!request || !['GET', 'HEAD'].includes(request.method)) return;
    remember(details.url, responses, {
      url: details.url,
      referer: request.referer,
      userAgent: request.userAgent,
      filename: response.filename,
      length: response.length,
      acceptRanges: response.acceptRanges,
      observedAt: now()
    });
  }

  function contextFor(url) {
    const entry = responses.get(url);
    if (!entry) return undefined;
    if (now() - entry.observedAt > ttl) {
      responses.delete(url);
      return undefined;
    }
    return entry;
  }

  function downloadSize(download, context) {
    const known = download?.fileSize >= 0 ? download.fileSize : download?.totalBytes;
    return known > 0 ? known : context?.length || 0;
  }

  function isEligible(download, config, url, context) {
    return allows(url, config) && download?.state === 'in_progress' && !download.paused &&
      downloadSize(download, context) > config.fileSize * 1024 * 1024;
  }

  return { observeRequest, observeResponse, contextFor, isEligible };
}
