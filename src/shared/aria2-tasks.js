import { requestAria2 } from './aria2.js';
import { parseDownloadUrl } from './download-source.js';

const gidMissingPattern = /^GID .+ is not found$/;

export function createAria2Tasks(config, request = requestAria2) {
  const rpc = (method, params, signal) => request(config, method, params, signal);

  async function currentStatus(gid) {
    try {
      return (await rpc('aria2.tellStatus', [gid, ['status']])).status;
    } catch (error) {
      if (gidMissingPattern.test(error?.message || '')) return undefined;
      throw error;
    }
  }

  async function add(uris, options, position) {
    const params = [uris, options];
    if (position !== undefined) params.push(position);
    const gid = await rpc('aria2.addUri', params);
    if (typeof gid !== 'string' || !/^[a-f\d]{16}$/i.test(gid)) {
      throw new Error('Aria2 未返回有效的下载任务编号');
    }
    return gid;
  }

  async function forceRemove(gid) {
    try {
      await rpc('aria2.forceRemove', [gid]);
    } catch (error) {
      if (!gidMissingPattern.test(error?.message || '')) throw error;
    }
  }

  async function stopActive(gid) {
    await forceRemove(gid);
    for (let attempt = 0; attempt < 12; attempt++) {
      const status = await currentStatus(gid);
      if (status === undefined || ['complete', 'error', 'removed'].includes(status)) return;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('任务仍在停止，请稍后刷新');
  }

  async function removeResult(gid) {
    try {
      await rpc('aria2.removeDownloadResult', [gid]);
    } catch (error) {
      if (!gidMissingPattern.test(error?.message || '')) throw error;
    }
  }

  async function remove(gid) {
    const status = await currentStatus(gid);
    if (status === undefined) return;
    if (status === 'active') {
      await stopActive(gid);
      await removeResult(gid);
      return;
    }
    if (status === 'waiting' || status === 'paused') {
      await forceRemove(gid);
      return;
    }
    await removeResult(gid);
  }

  async function clear() {
    const active = await rpc('aria2.tellActive', [['gid']]);
    const waiting = [];
    const pageSize = 1000;

    // 先收集队列，避免删除任务时分页偏移改变。
    for (let offset = 0; ; offset += pageSize) {
      const page = await rpc('aria2.tellWaiting', [offset, pageSize, ['gid']]);
      for (const { gid } of page) waiting.push(gid);
      if (page.length < pageSize) break;
    }

    const failedGids = [];
    for (const { gid } of active) {
      try {
        await stopActive(gid);
      } catch {
        failedGids.push(gid);
      }
    }
    for (const gid of waiting) {
      try {
        await forceRemove(gid);
      } catch {
        failedGids.push(gid);
      }
    }

    try {
      await rpc('aria2.purgeDownloadResult');
      return { failedGids, historyCleared: true };
    } catch {
      return { failedGids, historyCleared: false };
    }
  }

  async function retry(gid) {
    const [task, options] = await Promise.all([
      rpc('aria2.tellStatus', [gid, ['status', 'files']]),
      rpc('aria2.getOption', [gid])
    ]);
    if (task.status !== 'error') throw new Error('只有出错的任务可以重试');
    if (task.files?.length !== 1 || !task.files[0].uris?.length) {
      throw new Error('无法恢复原始下载链接，请使用原磁力链接或种子重新添加');
    }

    const uris = [...new Set(task.files[0].uris.map(({ uri }) => parseDownloadUrl(uri).href))];
    const retryOptions = { ...options };
    delete retryOptions.gid;
    if (retryOptions.pause) retryOptions.pause = 'false';
    if (retryOptions.header) {
      const headers = Array.isArray(retryOptions.header) ? retryOptions.header : retryOptions.header.split(/\r?\n/);
      retryOptions.header = headers.filter(header => header && !/^\s*cookie\s*:/i.test(header));
    }

    const replacement = await add(uris, retryOptions);
    try {
      await removeResult(gid);
      return { gid: replacement, oldResultRemoved: true };
    } catch {
      return { gid: replacement, oldResultRemoved: false };
    }
  }

  async function completedDirectory(gid) {
    const task = await rpc('aria2.tellStatus', [gid, ['status', 'dir']]);
    if (task.status !== 'complete' || !task.dir) throw new Error('找不到已完成任务的下载目录');
    return task.dir;
  }

  async function verifyTransfer(gid, expectedSize) {
    const signal = AbortSignal.timeout(15000);
    const fields = ['status', 'totalLength', 'completedLength'];
    while (!signal.aborted) {
      const task = await rpc('aria2.tellStatus', [gid, fields], signal);
      const size = Number(task.totalLength);
      if (size > 0 && size !== expectedSize) break;
      if (['active', 'complete'].includes(task.status) && size === expectedSize && Number(task.completedLength) > 0) return;
      if (['error', 'removed', 'complete'].includes(task.status)) break;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    throw new Error('Aria2 未确认正在下载原文件');
  }

  return {
    add,
    pause: gid => rpc('aria2.pause', [gid]),
    resume: gid => rpc('aria2.unpause', [gid]),
    remove,
    clear,
    retry,
    completedDirectory,
    verifyTransfer
  };
}
