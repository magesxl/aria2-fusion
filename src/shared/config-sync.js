import { readAria2Config } from './aria2.js';

/**
 * @param {object} [options]
 * @param {typeof readAria2Config} [options.readConfig]
 * @param {(error: unknown) => void} [options.onError]
 */
export function createConfigSync({ readConfig = readAria2Config, onError } = {}) {
  // 配置读取只有最后一次请求生效：过期结果与读取失败都返回 undefined。
  let generation = 0;

  async function sync() {
    const token = ++generation;
    try {
      const config = await readConfig();
      return token === generation ? config : undefined;
    } catch (error) {
      if (token === generation) onError?.(error);
      return undefined;
    }
  }

  return { sync };
}
