import { sameAria2Connection } from './aria2.js';

export const taskCommandAction = 'taskCommand';

export function taskCommandMessage(config, command, payload = {}) {
  return {
    action: taskCommandAction,
    command,
    connection: { rpcUrl: config.rpcUrl, secret: config.secret },
    ...payload
  };
}

export async function requestTaskCommand(sendMessage, config, command, payload) {
  const response = await sendMessage(taskCommandMessage(config, command, payload));
  if (!response?.success) throw new Error(response?.error || '后台未返回操作结果');
  return response.result;
}

export function createTaskCommandHandler({ readConfig, tasksFor, submit, openFolder }) {
  const commands = {
    add: (tasks, message, config) => submit(config, message.url, message.options),
    pause: (tasks, message) => tasks.pause(message.gid),
    resume: (tasks, message) => tasks.resume(message.gid),
    remove: (tasks, message) => tasks.remove(message.gid),
    retry: (tasks, message) => tasks.retry(message.gid),
    clear: tasks => tasks.clear(),
    open: async (tasks, message, config) => openFolder(config, await tasks.completedDirectory(message.gid))
  };

  async function run(message) {
    if (!Object.hasOwn(commands, message.command)) throw new Error('未知任务操作');
    const config = await readConfig();
    if (!sameAria2Connection(config, message.connection)) {
      throw new Error('Aria2 连接已切换，请在当前列表重新操作');
    }
    return commands[message.command](tasksFor(config), message, config);
  }

  async function handle(message) {
    try {
      return { success: true, result: await run(message) };
    } catch (error) {
      return { success: false, error: error.message || '操作失败' };
    }
  }

  return { run, handle };
}
