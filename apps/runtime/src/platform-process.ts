/** 设备跨平台进程边界；Windows只解析受控npm shim的JS入口，不用shell执行用户参数。 */
import { execFileSync, type ChildProcess } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
/** @param directory 本次隔离工作目录 @returns Windows工具所需的最小OS环境；POSIX为空，不携带模型秘密 */
export function platformEnvironment(directory: string): Record<string, string> {
  if (process.platform !== 'win32') return {};
  return {
    SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    WINDIR: process.env.WINDIR ?? 'C:\\Windows',
    USERPROFILE: directory,
    APPDATA: join(directory, 'AppData/Roaming'),
    LOCALAPPDATA: join(directory, 'AppData/Local'),
    TEMP: directory,
    TMP: directory,
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    COMSPEC: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/cmd.exe'),
  };
}
/** 原生程序或包内Node的安全启动契约，不含shell源码。 */
export interface ProgramInvocation {
  /** 实际可执行文件绝对路径或固定工具名。 */
  executable: string;
  /** npm shim对应的JS路径；原生程序为空。 */
  prefix: string[];
}
/**
 * 解析npm生成的固定.cmd包装；只提取%dp0%之下同一npm包内唯一JS或原生EXE文件，所有参数仍作为execFile/spawn数组。
 * @param executable 发现或许可的CLI文件路径。
 * @param platform 默认为当前系统；测试可模拟Windows的shim内容。
 * @returns 原生程序或当前包内Node加JS入口；不执行.cmd原文。
 * @throws {Error} 自定义CMD、动态路径、越界或入口不存在时拒绝。
 */
export function programInvocation(
  executable: string,
  platform: string = process.platform,
): ProgramInvocation {
  if (platform !== 'win32' || !/\.cmd$/i.test(executable)) return { executable, prefix: [] };
  if (statSync(executable).size > 8192) throw new Error('CLI包装不受支持');
  const text = readFileSync(executable, 'utf8');
  const matches = [
    ...text.matchAll(/"%dp0%[\\/]((?:node_modules[\\/])[^"\r\n]+\.(?:js|cjs|mjs|exe))"/gi),
  ];
  const paths = [...new Set(matches.map((match) => match[1]!.replaceAll('\\', '/')))];
  if (paths.length !== 1) throw new Error('仅支持标准npm CLI包装或原生exe');
  const segments = paths[0]!.split('/');
  // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
  if (segments.some((part) => !part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part)))
    throw new Error('CLI入口越界');
  const prefix = dirname(executable);
  const scoped = segments[1]?.startsWith('@') ? 3 : 2;
  const root = realpathSync(join(prefix, ...segments.slice(0, scoped)));
  const file = realpathSync(resolve(prefix, paths[0]!));
  const inside = relative(root, file);
  if (!inside || inside.startsWith('..') || isAbsolute(inside) || !statSync(file).isFile())
    throw new Error('CLI入口越界');
  return /\.exe$/i.test(file)
    ? { executable: file, prefix: [] }
    : { executable: process.execPath, prefix: [file] };
}
/**
 * 回收本次持有的活进程；Windows使用固定系统taskkill的树操作，POSIX任务组只用于以detached启动的worker。
 * @param child 本进程实际spawn得到的子句柄，禁止从磁盘PID重建。
 * @param group POSIX是否终止整个独立进程组，默认仅直接子进程。
 * @returns 终止请求已发出；进程已退出时不操作复用PID。
 */
export function terminateProcess(child: ChildProcess, group = false): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32')
      execFileSync(
        join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'],
        { stdio: 'ignore', windowsHide: true, timeout: 5000 },
      );
    else if (group) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    /* 已退出或OS拒绝时不尝试其他PID。 */
  }
}
/** Git禁用全局配置及钩子用的空设备名；不是业务文件路径。 */
export const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null';

/**
 * 在直接子进程仍活着时先回收进程树，避免Node原生signal/timeout先杀父进程后丢失Windows子树。
 * @param child 本次spawn的真实句柄。
 * @param milliseconds 正整数超时毫秒数；0表示仅响应显式取消。
 * @param signal 可选任务取消信号，调用前后均检查以覆盖注册竞态。
 * @returns 清理监听器和计时器的函数；子进程close后自动调用。
 */
export function processBudget(
  child: ChildProcess,
  milliseconds: number,
  signal?: AbortSignal,
): () => void {
  /** @returns 终止当前活进程及其Windows子树，不操作磁盘PID */
  function cancel(): void {
    terminateProcess(child);
  }
  const timer = milliseconds > 0 ? setTimeout(cancel, milliseconds) : null;
  /** @returns 移除本次预算及信号监听；重复调用安全 */
  function cleanup(): void {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
  signal?.addEventListener('abort', cancel, { once: true });
  child.once('close', cleanup);
  if (signal?.aborted) cancel();
  return cleanup;
}
