/** daemon任务协调器；设备凭证仅保留父进程，独立子进程只获本次本机许可和分支，无任意平台命令。 */
import { parsePlatform, type PreflightManifest, type TaskLease } from '@c2k/contracts';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reportTask } from './connection.js';
import { platformEnvironment, terminateProcess } from './platform-process.js';
import { SourceFetchFailure } from './source-fetch-failure.js';
import { failedManifest } from './preflight.js';
import { fetchSource } from './remote-sources.js';
import { isUuid, sourceBinding } from './source-bindings.js';
import { privateDirectory, type StoredDevice } from './store.js';
/** @param lease 平台契约已解析租约 @returns 是否可作为本地执行标识，不能使用任意路径或空租约 */
export function validLease(lease: Omit<TaskLease, 'locator'>): boolean {
  return (
    lease.available &&
    [lease.taskId, lease.attemptId, lease.leaseId, lease.sourceId].every(isUuid) &&
    Number.isSafeInteger(lease.fence) &&
    lease.fence > 0 &&
    Number.isSafeInteger(lease.sourceRevision) &&
    lease.sourceRevision >= 0
  );
}
/**
 * 运行一次隔离预检，10秒续租，失联/取消立即停止本次进程组；最多120秒，不阻塞daemon事件循环。
 * @param home 私有设备目录。
 * @param device 当前设备凭证，仅用于父进程网络请求。
 * @param lease 当前有效租约，不为空。
 * @param signal daemon停止信号，无信号不得传undefined。
 * @returns 工作完成；租约失效不提交，不自动迁移或重试。
 * @throws {Error} 本地安全检查或网络失败时拒绝，外层仅输出固定提示。
 */
export async function executeTask(
  home: string,
  device: StoredDevice,
  lease: TaskLease,
  signal: AbortSignal,
): Promise<void> {
  if (!validLease(lease)) throw new Error('执行租约不合法');
  const identity = { attemptId: lease.attemptId, leaseId: lease.leaseId, fence: lease.fence };
  const jobs = privateDirectory(join(home, 'jobs'));
  const directory = join(jobs, lease.attemptId);
  mkdirSync(directory, { mode: 0o700 });
  let repository: string;
  const preparation = new AbortController();
  const preparationSignal = AbortSignal.any([signal, preparation.signal]);
  let preparationRenewing = false;
  /** @returns 准备期续租并重查当前授权；拒绝或失联立即取消Git，不提交过期结果 */
  async function renewPreparation(): Promise<void> {
    if (preparationRenewing || preparationSignal.aborted) return;
    preparationRenewing = true;
    try {
      if (!(await reportTask(device.server, device.token, lease.taskId, identity, false)).valid)
        preparation.abort();
    } catch {
      preparation.abort();
    } finally {
      preparationRenewing = false;
    }
  }
  const preparationInterval = setInterval(() => {
    void renewPreparation();
  }, 10000);
  try {
    await renewPreparation();
    preparationSignal.throwIfAborted();
    // 正式任务优先按平台地址自动拉取；旧协议和显式测试兼容仅在受限环境使用本机绑定。
    const legacy = process.env.C2K_LEGACY_SOURCE_BINDING === '1' || !lease.locator;
    if (legacy) {
      const local = sourceBinding(home, lease.sourceId);
      if (!local || local.revision !== lease.sourceRevision) throw new Error('来源许可缺失');
      repository = local.repository;
    } else
      repository = await fetchSource(
        lease.sourceId,
        lease.locator,
        lease.branch,
        directory,
        preparationSignal,
      );
    await renewPreparation();
    preparationSignal.throwIfAborted();
  } catch (reason) {
    rmSync(directory, { recursive: true, force: true });
    if (!preparationSignal.aborted)
      await reportTask(
        device.server,
        device.token,
        lease.taskId,
        {
          ...identity,
          ...failedManifest(
            lease.locator
              ? reason instanceof SourceFetchFailure
                ? reason.code
                : 'SOURCE_FETCH_FAILED'
              : 'BINDING_REQUIRED',
          ),
        },
        true,
      );
    return;
  } finally {
    clearInterval(preparationInterval);
  }
  const input = join(directory, 'input.json');
  writeFileSync(
    input,
    JSON.stringify({ repository, locator: lease.locator, branch: lease.branch, directory }),
    { mode: 0o600, flag: 'wx' },
  );
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./preflight-worker.js', import.meta.url)), input],
    {
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: {
        ...platformEnvironment(directory),
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: directory,
        TMPDIR: directory,
        LANG: 'C',
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  let killed = false;
  let output = '';
  let oversized = false;
  let refreshing = false;
  let accepted = !signal.aborted;
  /** @returns 终止本次独立POSIX进程组，不向外部PID发信号；Node本身不构成文件系统沙箱。 */
  function terminate(): void {
    killed = true;
    accepted = false;
    terminateProcess(child, true);
  }
  signal.addEventListener('abort', terminate, { once: true });
  if (signal.aborted) terminate();
  // 任意进度正文不回传；子进程输出仅8KiB清单，防止无界内存，stderr不进入日志。
  child.stdout.on('data', (chunk: Buffer) => {
    if (Buffer.byteLength(output) + chunk.length > 8192) {
      oversized = true;
      terminate();
    } else output += chunk.toString('utf8');
  });
  /** @returns 当前进程未取消；来源授权由平台续租每次重查，本机仓库已在任务私有目录固定。 */
  function permitted(): boolean {
    return !signal.aborted;
  }
  /** @returns 当前续租完成；失败关闭执行许可，不能离线继续计算或上传。 */
  async function renew(): Promise<void> {
    if (refreshing || killed) return;
    refreshing = true;
    try {
      if (!permitted()) {
        terminate();
        return;
      }
      if (!(await reportTask(device.server, device.token, lease.taskId, identity, false)).valid)
        terminate();
    } catch {
      terminate();
    } finally {
      refreshing = false;
    }
  }
  const interval = setInterval(() => {
    void renew();
  }, 10000);
  const deadline = setTimeout(terminate, 120000);
  try {
    const code = await new Promise<number | null>((done, reject) => {
      child.once('error', reject);
      child.once('close', done);
    });
    clearInterval(interval);
    // 快速任务也需在结果提交前重新续租检查；提交端还将再次检查当前策略与fencing。
    if (!accepted || signal.aborted || killed || !permitted()) return;
    let result: PreflightManifest = failedManifest();
    if (code === 0 && !oversized) {
      try {
        result = parsePlatform('PreflightManifest', JSON.parse(output));
      } catch {
        /* 只提交固定失败码，不接受不可信输出。 */
      }
    }
    const renewed = await reportTask(device.server, device.token, lease.taskId, identity, false);
    if (!renewed.valid || signal.aborted || !accepted) return;
    // 提交失败仅有限重试同一清单，不创建新attempt；平台终态与清单比对保持幂等。
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
      try {
        await reportTask(
          device.server,
          device.token,
          lease.taskId,
          { ...identity, ...result },
          true,
        );
        return;
      } catch (error) {
        if (attempt === 1) throw error;
      }
    }
  } finally {
    clearInterval(interval);
    clearTimeout(deadline);
    signal.removeEventListener('abort', terminate);
    if (child.exitCode === null) terminate();
    // 源码隔离归档不持久堆积；结果只存无正文摘要，未来原料缓存另设显式保留策略。
    rmSync(directory, { recursive: true, force: true });
  }
}
