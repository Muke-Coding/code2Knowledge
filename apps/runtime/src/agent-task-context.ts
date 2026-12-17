/** 单个逆向任务的ACP资源域；只在当前异步链共享连接与私有目录，不跨任务或身份缓存。 */
import { createHash } from 'node:crypto';
import { readLocalSecretFile } from './agent-profile.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
/** 可在任务结束时有界回收的资源，不包含业务材料或凭证输出。 */
export interface TaskResource {
  /** @returns 关闭连接并释放当前资源；失败向任务传播，不默默忽略 */
  close(): Promise<void>;
}
/** 批次笔记缓存的设备本地边界，不提供平台查询接口。 */
export interface TaskCheckpoint {
  /** 当前任务专属私有目录，不存储模型身份。 */
  directory: string;
  /** 来源、材料、范围及模型设置的不可逆摘要。 */
  fingerprint: string;
}
/** 任务私有资源与当前会话阶段，不暴露给平台。 */
interface TaskContext {
  /** 当前Mainbot专属MCP桥接；仅随机短期回环能力，不含设备或平台租约令牌。 */
  mainbot?: {
    /** 执行器写入的私有桥接清单。 */
    manifest: string;
    /** 本轮固定平台及设备工具名称。 */
    tools: string[];
  };
  /** 本次任务受控文件工具契约；缺省为独立协议探针，不开放工具。 */
  workspace?: string;
  /** 当前阶段用于隔离范围规划、阅读、合并与最终产物。 */
  phase: string;
  /** 本次任务冻结的最小模型环境，不重新加载或混用身份。 */
  environments: Map<string, Record<string, string>>;
  /** 实际投影身份的摘要，缓存不得基于未经执行的宿主配置猜测身份。 */
  identityFingerprint?: string;
  /** 可选本机检查点目录与锁定输入指纹，均不得上传。 */
  checkpoint?: TaskCheckpoint;
  /** 当前任务持有的连接，按适配器私有目录标识。 */
  resources: Map<string, TaskResource>;
  /** 固定供应商对应的任务隔离目录。 */
  directories: Map<string, string>;
}
const storage = new AsyncLocalStorage<TaskContext>();
/** @returns 当前异步任务资源域；普通单次调用为undefined，禁止以全局缓存代替 */
export function currentAgentTask(): TaskContext | undefined {
  return storage.getStore();
}
/** @param phase 实际执行阶段 @returns 更新当前任务的会话分界，普通单次调用无副作用 */
export function setAgentPhase(phase: string): void {
  const context = storage.getStore();
  if (context) context.phase = phase;
}
/**
 * 在单个任务内复用隔离目录，独立调用保持一次一目录。
 * @param directory 本次已授权任务根
 * @param provider 固定适配器名称，不接收平台路径
 * @returns 任务私有目录，含身份文件且不得上传
 */
export async function agentTaskDirectory(directory: string, provider: string): Promise<string> {
  const context = storage.getStore();
  const key = join(directory, provider);
  const existing = context?.directories.get(key);
  if (existing) return existing;
  const root = await mkdtemp(join(directory, provider + '-acp-'));
  context?.directories.set(key, root);
  return root;
}
/** @param root 当前适配器私有目录 @returns 独立调用立即清理；任务域延迟至所有连接关闭后统一清理 */
export async function releaseAgentDirectory(root: string): Promise<void> {
  if (!storage.getStore()) await rm(root, { recursive: true, force: true });
}
/**
 * 建立任务级生命周期，结束或取消时先释放连接，再清理含最小身份的私有目录。
 * @param operation 当前任务的全部模型编排，不能包含其他任务
 * @returns 编排结果，任何连接正常关闭校验失败均阻断成功
 * @throws {Error} 编排、协议关闭或清理失败；原始编排错误优先保留
 */
export async function withAgentTask<T>(operation: () => Promise<T>): Promise<T> {
  if (storage.getStore()) return operation();
  const context: TaskContext = {
    phase: 'INITIAL',
    environments: new Map(),
    resources: new Map(),
    directories: new Map(),
  };
  return storage.run(context, async () => {
    let result: T | undefined;
    let failure:
      | {
          /** 原始任务异常，优先于清理异常传播。 */
          error: unknown;
        }
      | undefined;
    try {
      result = await operation();
    } catch (error) {
      failure = { error };
    }
    const closed = await Promise.allSettled(
      [...context.resources.values()].map((resource) => resource.close()),
    );
    const removed = await Promise.allSettled(
      [...context.directories.values()].map((root) => rm(root, { recursive: true, force: true })),
    );
    if (failure) throw failure.error;
    for (const item of [...closed, ...removed]) if (item.status === 'rejected') throw item.reason;
    return result as T;
  });
}

/** @param env 仅任务内使用的最小模型环境 @param auth 可选已投影Codex身份文件 @returns 在首次准备时固定身份摘要，不输出或持久化凭证 */
export function freezeAgentIdentity(env: Record<string, string>, auth?: string): void {
  const task = currentAgentTask();
  if (!task || task.identityFingerprint) return;
  const identity = Object.entries(env)
    .filter(
      ([key]) =>
        key.startsWith('ANTHROPIC_') ||
        ['CODEX_CONFIG', 'C2K_MODEL_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'].includes(key),
    )
    .sort(([a], [b]) => a.localeCompare(b));
  const digest = createHash('sha256').update(JSON.stringify(identity));
  if (auth) digest.update(readLocalSecretFile(auth, 131072));
  task.identityFingerprint = digest.digest('hex');
}
