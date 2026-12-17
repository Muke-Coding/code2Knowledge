/** 固定服务入口始终保留原安装路径，独立工作进程使用当前版本自带的 Node。 */
import { fork } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, basename, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeHome, readDevice, privateDirectory } from './store.js';
import { binary, buildAt, stage } from './service-update.js';
const base = fileURLToPath(new URL('../', import.meta.url));
/** 在服务工作进程已连接后检查版本，旧进程正常释放独占锁才切换。
 * @param server 已配对平台地址
 * @param store 私有更新目录
 * @returns 服务监督结束后完成
 */
async function supervise(server: string, store: string): Promise<void> {
  const pointer = join(store, 'active.json');
  let active = base;
  try {
    const saved = JSON.parse(readFileSync(pointer, 'utf8'));
    if (saved.server === server && /^v-[a-zA-Z0-9]{6}$/.test(saved.dir)) {
      const path = join(store, saved.dir);
      const build = buildAt(path);
      if (build.id === saved.id && build.builtAt > buildAt(base).builtAt) active = path;
    }
  } catch {
    /* 首次启动或记录损坏时使用随安装包提供的版本。 */
  }
  let candidate = active;
  let retry = false;
  for (;;) {
    const root = candidate;
    const controller = new AbortController();
    let next: string | undefined;
    let ready = false;
    let stopping = false;
    let timer: NodeJS.Timeout | undefined;
    const child = fork(join(root, 'dist/service-worker.js'), [], {
      execPath: binary(root),
      env: { ...process.env, PATH: dirname(binary(root)) + delimiter + process.env.PATH },
    });
    /** 停止更新与工作进程。
     * @returns 无；等待子进程退出后收尾
     */
    const stop = () => {
      stopping = true;
      controller.abort();
      child.kill('SIGTERM');
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    /** 下载在独立进程进行，绝不向下载接口附带设备令牌。
     * @returns 检查完成或安排下次检查
     */
    async function check() {
      try {
        next = await stage(server, store, buildAt(root), controller.signal);
        if (next && child.connected) {
          child.send('upgrade', () => {});
          return;
        }
      } catch {
        if (!controller.signal.aborted)
          console.error('运行时更新检查失败，将保留当前版本并自动重试');
      }
      if (!controller.signal.aborted)
        timer = setTimeout(() => void check(), 300000 + Math.random() * 30000);
    }
    const startup =
      root !== active
        ? setTimeout(() => {
            if (!ready) child.kill('SIGKILL');
          }, 90000)
        : undefined;
    child.once('message', (message) => {
      if (message !== 'ready' || stopping) return;
      ready = true;
      clearTimeout(startup);
      child.send('continue', () => {});
      if (root !== active) {
        const previous = active;
        active = root;
        try {
          writeFileSync(
            pointer + '.tmp',
            JSON.stringify({ server, dir: basename(root), ...buildAt(root) }),
            { mode: 0o600 },
          );
          renameSync(pointer + '.tmp', pointer);
          if (previous !== base)
            void rm(previous, { recursive: true, force: true }).catch(() => {});
          console.log('运行时已自动更新', buildAt(root).id.slice(0, 12));
        } catch {
          console.error('无法保存更新版本，下次启动将重新检查');
        }
      }
      timer = setTimeout(() => void check(), retry ? 300000 : Math.random() * 15000);
    });
    const code = await new Promise<number>((resolve) => {
      child.once('error', () => resolve(1));
      child.once('exit', (status) => resolve(status ?? 1));
    });
    controller.abort();
    clearTimeout(startup);
    clearTimeout(timer);
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    if (stopping) return;
    if (!ready && root !== active) {
      console.error('新版未完成启动，恢复上一个运行时');

      candidate = active;
      retry = true;
      await rm(root, { recursive: true, force: true }).catch(() => {});
      continue;
    }
    if (code === 42 && next) {
      candidate = next;
      continue;
    }
    process.exitCode = code;
    return;
  }
}
if (!existsSync(join(base, 'build.json'))) await import('./service-worker.js');
else {
  const home = runtimeHome();
  try {
    const device = readDevice(home);
    await supervise(device.server, privateDirectory(join(home, 'updates')));
  } catch {
    console.error('设备更新目录或启动配置不可用，使用安装版本');
    await import('./service-worker.js');
  }
}
