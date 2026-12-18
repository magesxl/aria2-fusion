// 未完成任务数：popup 任务列表与后台全局统计各一个 adapter，状态集合共用。
const pendingStatuses = ['active', 'waiting', 'paused'];

export function pendingCount(tasks) {
  return tasks.filter(({ status }) => pendingStatuses.includes(status)).length;
}

export function pendingCountFromStats(stats) {
  return Number(stats.numActive) + Number(stats.numWaiting);
}
