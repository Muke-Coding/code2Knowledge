/** Mainbot本机只读仓库工具；按领取快照懒拉取固定提交，禁止Shell、符号链接与授权范围外路径。 */
import type { AnalysisSource } from '@c2k/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MainbotToolFailure } from './mainbot-tool-failure.js';
import { localTool } from './analysis-materials.js';
import { fetchSource } from './remote-sources.js';
import { materialExclusion } from './material-policy.js';
import { sourceLines } from './knowledge-lines.js';
import type { MainbotToolDefinition } from './mainbot-connection.js';
/** Git树中的原始blob；不含宿主绝对路径。 */
interface RepositoryFile {
  /** 固定提交内相对路径。 */
  path: string;
  /** Git对象ID，不能由模型提供。 */
  blob: string;
}
/** 当前轮次懒加载的固定版本，不跨会话缓存本机权限。 */
interface RepositorySnapshot {
  /** 独立任务私有Git目录。 */
  directory: string;
  /** 完整固定commit。 */
  commit: string;
  /** 授权且通过工程安全过滤的文件表。 */
  files: RepositoryFile[];
}
/** 本机只读工具声明，页面大小只是窗口，可继续翻页。 */
export const mainbotRepositoryTools: MainbotToolDefinition[] = [
  {
    name: 'inspect_repository',
    description:
      '在设备拉取当前授权仓库的指定分支并分页列出文件。仓库正文不上传平台；返回commit和nextOffset，继续翻页可覆盖完整范围。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sourceId'],
      properties: {
        sourceId: { type: 'string' },
        prefix: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'read_repository_file',
    description:
      '读取设备授权仓库原文件的指定行窗口；只能读取inspect_repository返回的路径，返回commit及原始行号。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sourceId', 'path'],
      properties: {
        sourceId: { type: 'string' },
        path: { type: 'string' },
        startLine: { type: 'integer', minimum: 1 },
        lineCount: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: 'search_repository',
    description: '按字面文本分页搜索设备上的授权仓库，返回路径与行号；nextOffset不为空继续读取。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sourceId', 'query'],
      properties: {
        sourceId: { type: 'string' },
        query: { type: 'string', minLength: 1 },
        prefix: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
      },
    },
  },
];
/** @param value 模型提供的相对路径或前缀 @param empty 是否允许空前缀 @returns 规范路径，不做猜测或隐式修正 @throws {Error} 越界、控制字符或Git元数据路径拒绝 */
function repositoryPath(value: unknown, empty = false): string {
  if (empty && (value === undefined || value === '' || value === '.')) return '';
  if (empty && typeof value === 'string') value = value.replace(/\/$/, '');
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 4096 ||
    value.startsWith('/') ||
    value.includes('\\') ||
    value.includes(':') ||
    value.split('/').some((part) => !part || part === '.' || part === '..' || part === '.git') ||
    /[\r\n\0]/.test(value)
  )
    throw new MainbotToolFailure('REPOSITORY_PATH');
  return value;
}
/** @param value 可信工具输入的可选窗口偏移 @returns 非负整数，缺省0 @throws {Error} 非整数、负数或安全整数外拒绝 */
function offsetValue(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new MainbotToolFailure('REPOSITORY_OFFSET');
  return value;
}
/** @param path Git树路径 @param source 领取时固定的系统仓库范围 @returns 路径处于明确授权范围且非工程或敏感文件 */
function included(path: string, source: Pick<AnalysisSource, 'paths'>): boolean {
  try {
    repositoryPath(path);
  } catch {
    return false;
  }
  return (
    !materialExclusion(path) &&
    (!source.paths.length ||
      source.paths.some(
        (prefix) => path === prefix || path.startsWith(prefix.replace(/\/$/, '') + '/'),
      ))
  );
}
/** @param directory 已拉取的私有仓库 @param source 本轮授权来源 @param signal 当前取消信号 @returns Main Bot实际使用的提交及授权文件树；本地自检复用同一路径 @throws {MainbotToolFailure} 提交或文件树读取失败，禁止错误冒充拉取失败 */
export async function inspectRepositorySnapshot(
  directory: string,
  source: Pick<AnalysisSource, 'branch' | 'paths'>,
  signal: AbortSignal,
): Promise<RepositorySnapshot> {
  let commit: string;
  try {
    commit = (
      await localTool(
        'git',
        ['-C', directory, 'rev-parse', '--verify', 'refs/heads/' + source.branch],
        directory,
        1024,
        signal,
      )
    )
      .toString('utf8')
      .trim();
  } catch {
    signal.throwIfAborted();
    throw new MainbotToolFailure('REPOSITORY_VERSION');
  }
  if (!/^[a-f0-9]{40,64}$/.test(commit)) throw new MainbotToolFailure('REPOSITORY_VERSION');
  let tree: Buffer;
  try {
    tree = await localTool(
      'git',
      ['-C', directory, 'ls-tree', '-r', '-z', '--full-tree', commit],
      directory,
      64 * 1024 * 1024,
      signal,
    );
  } catch {
    signal.throwIfAborted();
    throw new MainbotToolFailure('REPOSITORY_INDEX');
  }
  const files: RepositoryFile[] = [];
  for (const entry of tree.toString('utf8').split('\0')) {
    const match = /^(100644|100755) blob ([a-f0-9]{40,64})\t([\s\S]+)$/.exec(entry);
    if (match && included(match[3]!, source)) files.push({ path: match[3]!, blob: match[2]! });
  }
  return { directory, commit, files };
}
/** 单个Mainbot轮次的只读仓库访问器；Git拉取仅用设备权限，不运行仓库内容。 */
export class MainbotRepositories {
  /** 当前轮次已冻结的仓库快照Promise，防止并发拉取相同目录。 */
  private readonly snapshots = new Map<string, Promise<RepositorySnapshot>>();
  /** @param sources 领取时固定的来源快照 @param directory 本轮私有任务根 @param signal 当前设备、租约与取消信号 @param environment 设备Git环境，测试可提供隔离凭证助手 */
  constructor(
    private readonly sources: AnalysisSource[],
    private readonly directory: string,
    private readonly signal: AbortSignal,
    private readonly environment: NodeJS.ProcessEnv = process.env,
  ) {}
  /** @param source 本轮固定仓库 @returns 固定提交和文件清单，不含宿主或凭证 @throws {Error} Git拉取、文件类型或对象读取失败 */
  private async load(source: AnalysisSource): Promise<RepositorySnapshot> {
    const attempt = join(this.directory, 'repository-' + randomUUID());
    await mkdir(attempt, { mode: 0o700 });
    try {
      const directory = await fetchSource(
        source.sourceId,
        source.locator,
        source.branch,
        attempt,
        this.signal,
        this.environment,
      );
      return await inspectRepositorySnapshot(directory, source, this.signal);
    } catch (error) {
      await rm(attempt, { recursive: true, force: true });
      throw error;
    }
  }
  /** @param id 平台来源UUID，仅允许本轮来源 @returns 固定快照；同轮次重复访问复用 @throws {Error} 未授权、资料来源或当前取消时拒绝 */
  private async snapshot(id: unknown): Promise<RepositorySnapshot> {
    this.signal.throwIfAborted();
    const source = this.sources.find(
      (value) => value.sourceId === id && value.kind === 'REPOSITORY',
    );
    if (!source) throw new MainbotToolFailure('REPOSITORY_SCOPE');
    let snapshot = this.snapshots.get(source.sourceId);
    if (!snapshot) {
      snapshot = this.load(source).catch((error: unknown) => {
        this.snapshots.delete(source.sourceId);
        throw error;
      });
      this.snapshots.set(source.sourceId, snapshot);
    }
    return snapshot;
  }
  /** @param snapshot 固定提交 @param file 已从白名单选择的blob @returns 原文行数组，二进制拒绝 @throws {Error} 工具读取失败或非文本文件 */
  private async lines(snapshot: RepositorySnapshot, file: RepositoryFile): Promise<string[]> {
    const bytes = await localTool(
      'git',
      ['-C', snapshot.directory, 'cat-file', 'blob', file.blob],
      snapshot.directory,
      16 * 1024 * 1024,
      this.signal,
    );
    if (bytes.includes(0)) throw new MainbotToolFailure('REPOSITORY_TEXT');
    return sourceLines(bytes.toString('utf8'));
  }
  /** @param name 固定本机工具名 @param args 经过MCP校验但仍需业务校验的参数 @returns 相对路径、版本与原文窗口；仅进入所选模型，不直接上传平台 @throws {Error} 授权、路径或输入不合法 */
  async call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (name === 'read_repository_file') {
      const path = repositoryPath(args.path);
      const start = args.startLine === undefined ? 1 : args.startLine;
      const count = args.lineCount === undefined ? 100 : args.lineCount;
      if (
        typeof start !== 'number' ||
        !Number.isSafeInteger(start) ||
        start < 1 ||
        typeof count !== 'number' ||
        !Number.isSafeInteger(count) ||
        count < 1 ||
        count > 200
      )
        throw new MainbotToolFailure('REPOSITORY_LINES');
      const snapshot = await this.snapshot(args.sourceId);
      const file = snapshot.files.find((value) => value.path === path);
      if (!file) throw new MainbotToolFailure('REPOSITORY_FILE');
      const lines = await this.lines(snapshot, file);
      return {
        sourceId: args.sourceId,
        path,
        commit: snapshot.commit,
        lines: lines
          .slice(start - 1, start - 1 + count)
          .map((content, index) => ({ line: start + index, content })),
        nextLine: start - 1 + count < lines.length ? start + count : null,
      };
    }
    const prefix = repositoryPath(args.prefix, true),
      offset = offsetValue(args.offset);
    if (
      name !== 'inspect_repository' &&
      (name !== 'search_repository' ||
        typeof args.query !== 'string' ||
        !args.query ||
        args.query.length > 1000)
    )
      throw new MainbotToolFailure('REPOSITORY_QUERY');
    const snapshot = await this.snapshot(args.sourceId);
    const selected = snapshot.files.filter(
      (file) =>
        !prefix ||
        file.path === prefix ||
        file.path.startsWith(prefix.endsWith('/') ? prefix : prefix + '/'),
    );
    if (name === 'inspect_repository')
      return {
        sourceId: args.sourceId,
        commit: snapshot.commit,
        files: selected.slice(offset, offset + 100).map((file) => file.path),
        total: selected.length,
        nextOffset: offset + 100 < selected.length ? offset + 100 : null,
      };
    const hits: Record<string, unknown>[] = [];
    let seen = 0,
      more = false;
    for (const file of selected) {
      this.signal.throwIfAborted();
      let lines: string[];
      try {
        lines = await this.lines(snapshot, file);
      } catch {
        this.signal.throwIfAborted();
        continue;
      }
      for (let index = 0; index < lines.length; index++) {
        const content = lines[index]!;
        if (!content.includes(args.query as string)) continue;
        if (seen++ < offset) continue;
        if (hits.length === 100) {
          more = true;
          break;
        }
        hits.push({
          path: file.path,
          line: index + 1,
          content,
          evidenceId: createHash('sha256')
            .update(snapshot.commit + ':' + file.path + ':' + index)
            .digest('hex'),
        });
      }
      if (more) break;
    }
    return {
      sourceId: args.sourceId,
      commit: snapshot.commit,
      matches: hits,
      nextOffset: more ? offset + hits.length : null,
    };
  }
}
