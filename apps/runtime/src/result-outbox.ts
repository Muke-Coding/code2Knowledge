/** 候选回传持久队列；只保存知识包与来源映射，不保存源码、模型账号和设备Bearer。 */
import {
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parsePlatform } from '@c2k/contracts';
import { serverOrigin } from './connection.js';
import { privateDirectory, type StoredDevice } from './store.js';
/** 固定提交归属；旧尝试不能借重启改变fence或身份。 */
export interface ResultIdentity {
  /** 平台任务UUID。 */ taskId: string;
  /** 唯一执行尝试UUID，兼作幂等键。 */ attemptId: string;
  /** 原租约UUID。 */ leaseId: string;
  /** 平台尝试版本号。 */ fence: number;
  /** 配对设备UUID。 */ deviceId: string;
  /** 原平台origin。 */ server: string;
}
/** @param home 设备私有根 @param identity 原始执行身份 @param job 含固定产物的任务目录 @returns 原子登记的待回传目录 @throws {Error} 磁盘写入失败时禁止丢弃原始产物 */
export function persistResult(home: string, identity: ResultIdentity, job: string): string {
  const root = privateDirectory(join(home, 'result-outbox'));
  const directory = join(root, identity.attemptId);
  if (existsSync(directory)) return directory;
  const staging = privateDirectory(join(root, identity.attemptId + '.tmp'));
  copyFileSync(join(job, 'result.zip'), join(staging, 'result.zip'));
  copyFileSync(join(job, 'bindings.json'), join(staging, 'bindings.json'));
  writeFileSync(join(staging, 'identity.json'), JSON.stringify(identity), { mode: 0o600 });
  renameSync(staging, directory);
  return directory;
}
/** @param directory 本机私有待回传目录 @param device 当前设备，凭证仅进HTTP头 @param signal 可选停止信号 @returns 接收为accepted，明确拒绝为rejected，暂态故障为pending；未知ACK绝不声明成功 */
export async function submitResult(
  directory: string,
  device: StoredDevice,
  signal?: AbortSignal,
): Promise<'accepted' | 'rejected' | 'pending'> {
  try {
    const identity = JSON.parse(
      readFileSync(join(directory, 'identity.json'), 'utf8'),
    ) as ResultIdentity;
    if (identity.deviceId !== device.id || identity.server !== device.server) return 'pending';
    const form = new FormData();
    form.set(
      'receipt',
      JSON.stringify({
        taskId: identity.taskId,
        attemptId: identity.attemptId,
        leaseId: identity.leaseId,
        fence: identity.fence,
      }),
    );
    form.set('bindings', readFileSync(join(directory, 'bindings.json'), 'utf8'));
    form.set('archive', new Blob([readFileSync(join(directory, 'result.zip'))]), 'knowledge.zip');
    const response = await fetch(serverOrigin(device.server) + '/runtime/v1/analyses/complete', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${device.token}` },
      body: form,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(45000)])
        : AbortSignal.timeout(45000),
    });
    if (response.status !== 201) {
      await response.body?.cancel();
      // 认证失败可恢复；取消、撤权、旧租约或无效产物由服务端拒绝，不改写平台终态。
      return [400, 403, 404, 409, 413, 422].includes(response.status) ? 'rejected' : 'pending';
    }
    const result = parsePlatform('Candidate', await response.json());
    return result.mode === 'EXECUTED' ? 'accepted' : 'pending';
  } catch {
    return 'pending';
  }
}
/** @param home 私有设备根 @param device 当前设备 @returns 重启后以原身份重放，同包ACK丢失依靠平台幂等；网络故障留盘 */
export async function replayResults(home: string, device: StoredDevice): Promise<void> {
  try {
    const root = privateDirectory(join(home, 'result-outbox'));
    for (const name of readdirSync(root)) {
      if (!/^[a-f0-9-]{36}$/i.test(name)) continue;
      const directory = privateDirectory(join(root, name));
      const outcome = await submitResult(directory, device);
      if (outcome === 'accepted') rmSync(directory, { recursive: true, force: true });
      else if (outcome === 'rejected') {
        // 保留被拒绝的知识包供所有者诊断，不再循环提交，也不混入新的执行尝试。
        renameSync(directory, directory + '.rejected');
      }
    }
  } catch {
    console.error('候选补传暂不可用；原包保留，设备继续运行。');
  }
}
