import { filenameFromDisposition, isHttpUrl } from './download-source.js';

// 接管判定规则：响应头、扩展名与站点列表，webRequest 观察与下载接管共用。
export const defaultDownloadExtensions = Object.freeze([
  'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso',
  'exe', 'msi', 'apk', 'dmg', 'pkg', 'deb', 'rpm', 'bin', 'img', 'torrent',
  'mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v',
  'mp3', 'flac', 'wav', 'aac', 'ogg', 'm4a'
]);

const renderableTypes = new Set([
  'text/html', 'application/xhtml+xml', 'application/json', 'application/xml',
  'text/xml', 'application/javascript', 'text/javascript', 'application/pdf'
]);

export function headerMap(headers = []) {
  const map = {};
  for (const { name, value } of headers || []) {
    if (name && typeof value === 'string') map[name.toLowerCase()] = value;
  }
  return map;
}

export function isDownloadContentType(value) {
  const type = (value || '').split(';')[0].trim().toLowerCase();
  if (!type) return false;
  if (type.startsWith('video/') || type.startsWith('audio/')) return true;
  if (renderableTypes.has(type)) return false;
  if (type.startsWith('text/') || type.startsWith('image/')) return false;
  return type.startsWith('application/');
}

export function extensionOf(url) {
  try {
    const match = new URL(url).pathname.match(/\.([a-z0-9]{1,10})$/i);
    return match ? match[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

// 与 IDM 一致的判定顺序：Content-Disposition attachment → Content-Type → 扩展名列表。
export function classifyResponse({ url, headers, extensions = defaultDownloadExtensions }) {
  const map = headerMap(headers);
  const disposition = map['content-disposition'] || '';
  const type = map['content-type'] || '';
  const matched = /\battachment\b/i.test(disposition) ||
    isDownloadContentType(type) ||
    (extensions || []).includes(extensionOf(url));
  if (!matched) return { matched: false };

  const rangeTotal = Number((map['content-range'] || '').match(/\/(\d+)\s*$/)?.[1]);
  const contentLength = Number(map['content-length']);
  const length = Number.isSafeInteger(rangeTotal) && rangeTotal > 0
    ? rangeTotal
    : Number.isSafeInteger(contentLength) && contentLength > 0 ? contentLength : 0;

  return {
    matched: true,
    filename: filenameFromDisposition(disposition),
    length,
    acceptRanges: /\bbytes\b/i.test(map['accept-ranges'] || '')
  };
}

export function normalizeSiteRule(rule) {
  return String(rule ?? '').trim().toLowerCase().replace(/^\*\./, '').replace(/^\.+/, '');
}

export function hostMatchesRule(hostname, rule) {
  const normalized = normalizeSiteRule(rule);
  if (!normalized || !hostname) return false;
  const host = hostname.toLowerCase();
  return host === normalized || host.endsWith('.' + normalized);
}

// 跳过站点优先；仅在填写了“仅接管站点”时才限制其他站点。
export function siteAllows(url, { onlySites = [], skipSites = [] } = {}) {
  let hostname;
  try {
    if (!isHttpUrl(url)) return false;
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }
  if (skipSites.some(rule => hostMatchesRule(hostname, rule))) return false;
  if (onlySites.length > 0 && !onlySites.some(rule => hostMatchesRule(hostname, rule))) return false;
  return true;
}

export function parseSiteList(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  return [...new Set(list.map(normalizeSiteRule).filter(Boolean))];
}

export function parseExtensionList(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  return [...new Set(list.map(item => String(item).trim().toLowerCase().replace(/^\.+/, '')).filter(Boolean))];
}
