/**
 * @param {string} value
 * @returns {URL}
 */
export function parseDownloadUrl(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:', 'ftp:', 'sftp:', 'magnet:'].includes(url.protocol)) return url;
  } catch {
    // 无效 URL 与不支持的协议使用同一条提示。
  }
  throw new Error('请输入有效的 HTTP、HTTPS、FTP、SFTP 或磁力链接');
}

/**
 * @param {string} [value]
 * @returns {value is string}
 */
export function isHttpUrl(value) {
  return /^https?:\/\//i.test(value || '');
}

/**
 * @param {string | number | null | undefined} value
 * @returns {number | undefined}
 */
export function parseConnectionLimit(value) {
  const limit = Number(value);
  return Number.isInteger(limit) && limit >= 1 && limit <= 16 ? limit : undefined;
}

/**
 * @param {string} [value]
 * @returns {string | undefined}
 */
function percentDecode(value) {
  if (!value || !/%[0-9a-f]{2}/i.test(value)) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * @param {string} [path]
 * @returns {string | undefined}
 */
export function filenameFromPath(path) {
  return percentDecode(path?.split(/[\\/]/).pop());
}

/**
 * @param {string} [value]
 * @returns {string | undefined}
 */
export function safeFilename(value) {
  return value?.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '');
}

/**
 * @param {string | null} [disposition]
 * @returns {string | undefined}
 */
export function filenameFromDisposition(disposition) {
  if (!disposition) return undefined;
  const extended = disposition.match(/(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i);
  if (extended) {
    try {
      return safeFilename(decodeURIComponent(extended[1].trim()));
    } catch {
      // 畸形的扩展字段可以回退到普通 filename。
    }
  }
  // 部分服务端会在普通 filename 里做百分号编码，不解码会落成 %E4%B8%9C... 这种乱码文件名。
  const plain = disposition.match(/(?:^|;)\s*filename\s*=\s*(?:"((?:\\.|[^"])*)"|([^;]+))/i);
  return safeFilename(percentDecode(plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2]));
}

/**
 * @param {{ getAll: (details: { url: string }) => Promise<Array<{ name: string, value: string }>> } | undefined} cookies
 * @param {string} url
 * @returns {Promise<string | undefined>}
 */
export async function readCookieHeader(cookies, url) {
  try {
    const list = await cookies?.getAll({ url });
    return list?.length ? list.map(({ name, value }) => name + '=' + value).join('; ') : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @typedef {object} DownloadSource
 * @property {string} url
 * @property {string} [filename]
 * @property {number} length
 * @property {boolean} anonymousGetVerified
 * @property {boolean} supportsRanges
 * @property {boolean} probeUnavailable
 */

/**
 * @param {string} url
 * @returns {Promise<DownloadSource>}
 */
export async function inspectDownloadUrl(url) {
  /** @type {DownloadSource} */
  const source = { url, filename: undefined, length: 0, anonymousGetVerified: false, supportsRanges: false, probeUnavailable: false };
  if (!isHttpUrl(url)) return source;

  try {
    // 用短 Range GET 跟随下载重定向，并从 Content-Range 读取文件总大小。
    const first = await fetch(url, {
      headers: { Range: 'bytes=0-99' },
      credentials: 'include',
      signal: AbortSignal.timeout(12000)
    });
    void first.body?.cancel().catch(() => {});
    if (!first.ok) return source;

    const finalUrl = first.url || url;
    if (!isHttpUrl(finalUrl)) return source;
    source.url = finalUrl;
    const contentRange = first.headers.get('Content-Range')?.toLowerCase();
    const initialRange = contentRange?.match(/^bytes 0-(\d+)\/(\d+)$/);
    const length = Number(first.status === 206 ? initialRange?.[2] : first.headers.get('Content-Length'));
    if (!Number.isSafeInteger(length) || length < 1) return source;
    const matchingRange = first.status === 206 && Number(initialRange?.[1]) === Math.min(99, length - 1);
    if (!matchingRange && first.status !== 200) return source;
    source.length = length;
    source.anonymousGetVerified = true;
    source.filename = filenameFromDisposition(first.headers.get('Content-Disposition'));
    if (!source.filename) {
      const parsed = new URL(finalUrl);
      source.filename = filenameFromDisposition(parsed.searchParams.get('response-content-disposition'));
    }
    if (!matchingRange) return source;

    source.supportsRanges = await verifyRangeSupport(finalUrl, length);
  } catch {
    if (!source.anonymousGetVerified) source.probeUnavailable = true;
    // 保留首段探测的结果，后续分片验证失败时使用单连接。
  }
  return source;
}

// 分片抽检：部分站点宣称支持 Range 实际不可靠，验证失败就退回单连接。
/**
 * @param {string} url
 * @param {number} length
 * @returns {Promise<boolean>}
 */
export async function verifyRangeSupport(url, length) {
  const offsets = new Set([Math.floor(length / 2), Math.max(0, length - 100)]);
  offsets.delete(0);
  const signal = AbortSignal.timeout(2000);
  const ranges = await Promise.all([...offsets].map(async start => {
    const end = Math.min(start + 99, length - 1);
    const range = await fetch(url, {
      headers: { Range: 'bytes=' + start + '-' + end },
      credentials: 'include',
      redirect: 'error',
      signal
    });
    void range.body?.cancel().catch(() => {});
    const expected = 'bytes ' + start + '-' + end + '/' + length;
    return range.status === 206 && range.headers.get('Content-Range')?.toLowerCase() === expected;
  }));
  return ranges.every(Boolean);
}

/**
 * @typedef {object} DownloadOptionInput
 * @property {string} [filename]
 * @property {string} [referrer]
 * @property {string | number} [connectionLimit]
 * @property {string} [cookieHeader]
 * @property {string} [userAgent]
 */

/**
 * @param {DownloadSource} source
 * @param {DownloadOptionInput} [input]
 */
export function downloadOptions(source, { filename, referrer, connectionLimit, cookieHeader, userAgent } = {}) {
  const options = {};
  if (source.url.startsWith('magnet:')) return options;
  const output = safeFilename(filename);
  if (output) options.out = output;
  if (connectionLimit) options['max-connection-per-server'] = String(connectionLimit);
  if (!isHttpUrl(source.url)) return options;

  // 登录态站点需要 Cookie，aria2 不会读浏览器会话，显式用 header 传过去。
  if (cookieHeader) options.header = ['Cookie: ' + cookieHeader];
  if (userAgent) options['user-agent'] = userAgent;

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
