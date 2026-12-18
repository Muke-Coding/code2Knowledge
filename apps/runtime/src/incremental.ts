/** 设备本机增量检查。比较冻结提交树，不检出工作区，路径和差异只在当前设备用于关联知识。 */
import type { AnalysisSource, IncrementalClaim } from '@c2k/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './analysis-materials.js';
import { materialExclusion } from './material-policy.js';
import { resolveSnapshot } from './remote-sources.js';
import { isUuid } from './source-bindings.js';
import { privateDirectory } from './store.js';

/** 严格限制变更检查的上行信息，不回传文件名、URL、差异正文或错误输出。 */
export interface ChangeResult {
  /** 固定的检查请求。 */ requestId: string;
  /** 单次认领租约。 */ leaseId: string;
  /** 未知基准不能判定为无变化。 */ state: 'CHANGED' | 'CURRENT' | 'CALIBRATE' | 'FAILED';
  /** 授权路径内变化的文件总数，重命名只计一次。 */ changedFiles: number;
  /** 分析时必须复用的目标提交。 */ targets: Record<string, string>;
}
/** 设备私有的作用域内文件变化，路径使用仓库别名作为首段。 */
export interface FileChange {
  /** A新增，M修改，R重命名，D删除，T类型变化。 */ kind: string;
  /** 目标路径；删除时为消失的旧路径。 */ path: string;
  /** 重命名前路径，跨越授权范围时绝不保留范围外名称。 */ previous?: string;
}
/** @param repository 私有Git对象库 @param directory 私有任务目录 @param source 已授权范围 @param base 发布基线 @param target 固定目标 @param signal 停止或撤权信号 @returns 两提交在范围内的最终文件变化 @throws {Error} 非法版本、Git读取失败或文件名编码不合法 */
export async function diffScope(
  repository: string,
  directory: string,
  source: AnalysisSource,
  base: string,
  target: string,
  signal: AbortSignal,
): Promise<FileChange[]> {
  if (![base, target].every((value) => /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value)))
    throw new Error('增量版本无效');
  if (base === target) return [];
  const bytes = await git(
    repository,
    directory,
    ['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '-M', base, target, '--'],
    33554432,
    signal,
  );
  const fields = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split('\0');
  const changes: FileChange[] = [];
  /** @param path 原仓库Git相对路径 @returns 范围内的仓库限定名，其余为空 */
  function scoped(path: string | undefined): string {
    if (!path) throw new Error('Git差异记录不完整');
    if (materialExclusion(path)) return '';
    return source.paths.length && !source.paths.some((p) => path === p || path.startsWith(p + '/'))
      ? ''
      : source.alias + '/' + path;
  }
  for (let i = 0; i < fields.length - 1; ) {
    const kind = fields[i++]![0];
    if (!kind || !'AMDRT'.includes(kind)) throw new Error('未知Git变化类型');
    const path = scoped(fields[i++]);
    if (kind === 'R') {
      const next = scoped(fields[i++]);
      if (path && next) changes.push({ kind, path: next, previous: path });
      else if (path) changes.push({ kind: 'D', path });
      else if (next) changes.push({ kind: 'A', path: next });
    } else if (path) changes.push({ kind, path });
  }
  return changes;
}
/** @param home 设备私有根 @param claim 该设备领取的只读请求 @param signal 退出或失联中断 @param environment 设备的Git环境，隔离验收可传入专用环境 @returns 只含统计的检查结果；多仓库任一失败均不回传部分成功 @throws {Error} 非法租约、取消或目录清理失败 */
export async function inspectChanges(
  home: string,
  claim: IncrementalClaim,
  signal: AbortSignal,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<ChangeResult> {
  const { requestId, leaseId, base, sources } = claim;
  if (!claim.available || !requestId || !leaseId || !isUuid(requestId) || !isUuid(leaseId))
    throw new Error('变更检查租约无效');
  const result: ChangeResult = {
    requestId,
    leaseId,
    state: 'CALIBRATE',
    targets: {},
    changedFiles: 0,
  };
  if (
    !sources?.length ||
    !base ||
    sources.some((source) => source.kind !== 'REPOSITORY' || !Object.hasOwn(base, source.alias)) ||
    new Set(sources.map((s) => s.alias)).size !== sources.length
  )
    return result;
  const root = await mkdtemp(join(privateDirectory(join(home, 'jobs')), 'check-'));
  try {
    const targets: Record<string, string> = Object.create(null);
    let changedFiles = 0;
    for (const source of sources) {
      signal.throwIfAborted();
      const start = base[source.alias]!;
      const repository = await resolveSnapshot(
        source.sourceId,
        source.locator,
        source.branch,
        root,
        signal,
        environment,
        { base: start },
        true,
      );
      if (!repository) {
        targets[source.alias] = start;
        continue;
      }
      const target = (
        await git(
          repository,
          root,
          ['rev-parse', '--verify', `refs/heads/${source.branch}^{commit}`],
          128,
          signal,
        )
      )
        .toString()
        .trim();
      targets[source.alias] = target;
      try {
        await git(repository, root, ['cat-file', '-e', `${start}^{commit}`], 128, signal);
      } catch {
        signal.throwIfAborted();
        return result;
      }
      changedFiles += (await diffScope(repository, root, source, start, target, signal)).length;
    }
    return { ...result, state: changedFiles ? 'CHANGED' : 'CURRENT', targets, changedFiles };
  } catch {
    signal.throwIfAborted();
    return { ...result, state: 'FAILED' };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
