const downloadStatus = {
  active: { label: '下载中', progress: 'bg-blue-600', badge: 'bg-blue-100 text-blue-700 border-blue-200', highlight: '#e6f7ff' },
  waiting: { label: '等待中', progress: 'bg-gray-600', badge: 'bg-gray-100 text-gray-700 border-gray-200', highlight: '#f9f0ff' },
  paused: { label: '已暂停', progress: 'bg-amber-400', badge: 'bg-amber-100 text-amber-700 border-amber-200', highlight: '#fff7e6' },
  complete: { label: '已完成', badge: 'bg-emerald-100 text-emerald-700 border-emerald-200', highlight: '#e6ffed' },
  error: { label: '错误', badge: 'bg-red-100 text-red-700 border-red-200', highlight: '#fff1f0' },
  removed: { label: '已移除' }
};

// 将Aria2任务数据转换为前端显示格式
function formatTask(task) {
  // 提取文件名
  let filename = '未知文件';
  let url = '';

  if (task.files && task.files.length > 0) {
    if (task.files[0].path) {
      const path = task.files[0].path;
      const parts = path.split(/[\\/]/);
      filename = parts[parts.length - 1];
    }

    if (task.files[0].uris && task.files[0].uris.length > 0) {
      url = task.files[0].uris[0].uri;
      if (!filename || filename === '未知文件') {
        const urlParts = url.split('/');
        filename = urlParts[urlParts.length - 1] || '未知文件';
      }
    }
  }

  // 计算进度
  let progress = 0;
  let downloaded = '0 B';
  let total = '未知';
  let speed = '0 B';
  if (task.completedLength && task.totalLength) {
    const completedLength = parseInt(task.completedLength);
    const totalLength = parseInt(task.totalLength);

    if (totalLength > 0) {
      progress = Math.round((completedLength / totalLength) * 100);
    }

    downloaded = formatBytes(completedLength);
    total = formatBytes(totalLength);
  }

  if (task.downloadSpeed) {
    speed = formatBytes(parseInt(task.downloadSpeed));
  }

  // 错误信息
  let errorMessage = '';
  if (task.errorCode && task.errorCode !== '0') {
    errorMessage = `错误代码: ${task.errorCode}`;
    if (task.errorMessage) {
      errorMessage += ` - ${task.errorMessage}`;
    }
  }

  return {
    filename,
    url,
    progress,
    progressText: downloaded + ' / ' + total + ' (' + progress + '%)',
    speed: speed + '/s',
    statusText: downloadStatus[task.status]?.label || '未知',
    errorMessage: errorMessage.slice(0, 40),
    filesize: total
  };
}

// 格式化字节数为可读大小
function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes === 0) return '0 B';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// 未完成任务数：popup 列表与后台徽章共用同一份定义
function pendingCount(tasks) {
  return tasks.filter(({ status }) => ['active', 'waiting', 'paused'].includes(status)).length;
}

function pendingCountFromStats(stats) {
  return Number(stats.numActive) + Number(stats.numWaiting);
}

function totalSpeed(tasks) {
  return tasks.reduce((sum, task) => sum + (Number(task.downloadSpeed) || 0), 0);
}
