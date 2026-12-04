/** Codex ACP固定入口；上游负责App Server协议，私有POSIX进程组或Windows Job负责父任务失联时回收后代。 */
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const parent = process.ppid;
/** @returns 仅终止本次独立组；Windows由外层Job Object处理，不从磁盘PID恢复进程身份 */
function close(): void {
  if (process.platform !== 'win32') {
    try {
      process.kill(-process.pid, 'SIGKILL');
    } catch {
      /* 已回收的私有组无需再次处理。 */
    }
  }
  process.exit(1);
}
const watchdog = setInterval(() => {
  if (process.platform !== 'win32' && process.ppid !== parent) close();
}, 250);
watchdog.unref();
process.once('SIGTERM', close);
const originalSpawn = childProcess.spawn;
// 锁定上游仅消费ACP结果而未透传App Server退出码；在本私有入口拦截真实子句柄，异常退出使适配器失败。
// 不变更程序、参数、环境或管道，不检查/输出模型身份；只观察已选CODEX_PATH的App Server。
childProcess.spawn = ((...args: Parameters<typeof childProcess.spawn>) => {
  const child = originalSpawn(...args);
  if (args[0] === process.env.CODEX_PATH) {
    child.once('exit', (code, signal) => {
      if (code !== 0 || signal !== null) process.exitCode = 1;
    });
    child.once('error', () => {
      process.exitCode = 1;
    });
  }
  return child;
}) as typeof childProcess.spawn;
syncBuiltinESMExports();
// 使用发布包唯一固定入口，不执行平台给定模块或命令。
await import('@agentclientprotocol/codex-acp');
