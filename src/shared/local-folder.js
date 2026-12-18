import { parseAria2Url } from './aria2.js';

function folderFileUrl(config, directory) {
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
  return 'file:///' + (path && !path.endsWith('/') ? path + '/' : path);
}

// 只有本机 aria2 的下载目录能在浏览器里用 file:// 打开。
export function createLocalFolderOpener({ isAllowedFileSchemeAccess, createTab }) {
  return async function openFolder(config, directory) {
    const url = folderFileUrl(config, directory);
    if (!await isAllowedFileSchemeAccess()) {
      throw new Error('请在扩展详情中开启“允许访问文件网址”。下载目录：' + directory);
    }
    await createTab({ url });
  };
}
