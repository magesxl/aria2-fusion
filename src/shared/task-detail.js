import { requestAria2 } from './aria2.js';
import { downloadStatus, formatBytes, formatTask } from './download-view.js';

const detailFields = [
  'gid', 'status', 'files', 'totalLength', 'completedLength', 'downloadSpeed', 'uploadSpeed',
  'eta', 'connections', 'numSeeders', 'seeder', 'infoHash', 'dir'
];

export async function readTaskDetail(config, gid, signal, request = requestAria2) {
  const task = await request(config, 'aria2.tellStatus', [gid, detailFields], signal);
  let peers;
  if (task.infoHash) {
    // aria2 不返回 tracker 上的做种/下载者总数，只能用已连接对端估算下载者数。
    try {
      peers = await request(config, 'aria2.getPeers', [gid, ['seeder']], signal);
    } catch {
      peers = undefined;
    }
  }
  return { task, peers };
}

export function formatDuration(seconds) {
  const total = Math.floor(Number(seconds));
  if (!Number.isFinite(total) || total < 0) return '未知';
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours) return hours + ' 小时 ' + minutes + ' 分';
  if (minutes) return minutes + ' 分 ' + secs + ' 秒';
  return secs + ' 秒';
}

export function formatTaskDetail({ task, peers }) {
  const total = Number(task.totalLength) || 0;
  const completed = Number(task.completedLength) || 0;
  const progress = total > 0 ? Math.round((completed / total) * 100) : 0;
  const { filename, url } = formatTask(task);
  const eta = Number(task.eta);
  const leechers = Array.isArray(peers) ? peers.filter(peer => peer.seeder !== 'true').length : undefined;

  return {
    gid: task.gid,
    filename,
    url,
    statusText: downloadStatus[task.status]?.label || '未知',
    progress,
    progressText: formatBytes(completed) + ' / ' + (total > 0 ? formatBytes(total) : '未知') + ' (' + progress + '%)',
    downloadSpeedText: formatBytes(Number(task.downloadSpeed) || 0) + '/s',
    uploadSpeedText: formatBytes(Number(task.uploadSpeed) || 0) + '/s',
    etaText: task.status === 'complete' ? '已完成' : eta > 0 ? formatDuration(eta) : '未知',
    connections: Number(task.connections) || 0,
    isTorrent: Boolean(task.infoHash),
    seedersText: task.numSeeders === undefined ? '—' : String(Number(task.numSeeders) || 0),
    leechersText: leechers === undefined ? '—' : String(leechers),
    localSeeder: task.seeder === 'true'
  };
}
