import { isHttpUrl } from './download-source.js';
import { classifyResponse, headerMap, siteAllows } from './download-rules.js';

// 浏览器侧请求阶段上下文：命中接管规则的响应按 URL 暂存请求头与响应信息，供接管直接复用。
// shortcut: SW 重启时内存缓存丢失，此时退回原有的探测流程
export function createRequestContexts({ getConfig, maxEntries = 200, ttl = 60000, now = Date.now }) {
  const requests = new Map();
  const responses = new Map();

  function remember(key, map, entry) {
    map.delete(key);
    map.set(key, entry);
    while (map.size > maxEntries) map.delete(map.keys().next().value);
  }

  function rememberRequest(details) {
    if (!isHttpUrl(details.url)) return;
    const headers = headerMap(details.requestHeaders);
    remember(details.url, requests, {
      method: details.method,
      referer: headers.referer,
      userAgent: headers['user-agent']
    });
  }

  function rememberResponse(details) {
    if (!isHttpUrl(details.url) || ![200, 206].includes(details.statusCode)) return;
    const config = getConfig();
    if (!config?.enabled) return;
    const response = classifyResponse({
      url: details.url,
      headers: details.responseHeaders,
      extensions: config.extensions
    });
    if (!response.matched || !siteAllows(details.url, config)) return;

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

  function lookup(url) {
    const entry = responses.get(url);
    if (!entry) return undefined;
    if (now() - entry.observedAt > ttl) {
      responses.delete(url);
      return undefined;
    }
    return entry;
  }

  return { rememberRequest, rememberResponse, lookup };
}
