/** 运行时后台启动器；只脱离当前终端，不安装开机服务；通过私有IPC确认首次真实心跳。 */
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { privateDirectory, readDevice } from './store.js';

/**
 * 回收本次直接创建且尚未退出的子进程；不用磁盘PID或共享stop标记，避免误停并发赢家。
 * @param child 本次spawn返回的进程句柄；未成功创建或已退出则直接返回。
 * @returns 先允许SIGTERM清锁，8秒未退出才对本次子进程强制终止并等待exit。
 */
async function dispose(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 8000);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

/**
 * 启动独立会话进程，并等待后台实例确认平台身份；不向命令参数或IPC传递凭证。
 * @param home 已配对的私有设备目录，不为空，真实路径传给子进程避免相对路径漂移。
 * @returns 首次心跳及后台接管完成；返回后关闭终端不停止运行时。
 * @throws {Error} 未配对、重复实例、凭证失效、平台不可达或15秒内未完成握手时拒绝；未接管子进程会自行清理。
 */
export async function startBackground(home: string): Promise<void> {
  privateDirectory(home);
  readDevice(home);
  const directory = realpathSync(home);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./background-entry.js', import.meta.url))],
    {
      cwd: directory,
      env: { ...process.env, C2K_RUNTIME_HOME: directory },
      detached: true,
      // 后台不继承终端或调用者的管道，避免父CLI退出后EPIPE及意外输出秘密。
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    },
  );
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  try {
    await new Promise<void>((resolve, reject) => {
      /** @returns 启动失败只返回固定提示，不传播子进程异常、环境或凭证。 */
      function fail(): void {
        reject(new Error('后台启动未完成；请用start --once检查平台连接，使用status检查本机状态'));
      }
      timeout = setTimeout(fail, 15000);
      child.once('error', fail);
      child.once('exit', fail);
      // 就绪后显式接管，父进程在接管前消失则子进程取消；避免启动失败留下未知实例。
      child.on('message', (message: unknown) => {
        if (message === 'ready' && child.connected)
          child.send('accept', (error) => {
            if (error) fail();
          });
        else if (message === 'started') resolve();
        else if (message === 'failed') fail();
      });
      child.once('disconnect', fail);
    });
    started = true;
  } finally {
    clearTimeout(timeout);
    if (child.connected) child.disconnect();
    // 握手失败必须等待本次子进程退出，即便accept已发出；不能把CLI失败和仍运行的后台同时交给用户。
    if (!started) await dispose(child);
    child.unref();
  }
}
