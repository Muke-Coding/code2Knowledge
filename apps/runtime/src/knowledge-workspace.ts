/** 设备任务文件工具；只暴露已筛选材料和固定产物目录，不提供Shell、网络或宿主目录访问。 */
import { KnowledgeToolError } from './knowledge-tool-error.js';
import { appendFile, lstat, readFile, realpath } from 'node:fs/promises';
import { sourceLines } from './knowledge-lines.js';
import { registerEvidence, referenceEvidence, evidenceRegistry } from './knowledge-evidence.js';
import { writeObject, checkObjects, saveAsset, assertExecutionFacts } from './knowledge-objects.js';
import { isDeepStrictEqual } from 'node:util';
import { parseAsset } from '@code2knowledge/kernel';
import { isAbsolute, join, relative, resolve } from 'node:path';
/** 当前任务授权文件契约；由执行器创建，模型不能改变。 */
export interface KnowledgeWorkspace {
  /** 增量分析的授权路径变化和受保护对象，普通任务不提供。 */
  delta?: {
    /** Git变更按仓库别名区分。 */ changes: import('./incremental.js').FileChange[];
    /** 未受影响的业务对象，禁止替换或删除。 */ protectedIds: string[];
    /** 允许根据变化更新或明确删除的旧对象。 */ impacted: string[];
  };
  /** 已过安全扫描的材料目录。 */
  materials: string;
  /** 相对材料路径白名单，不包含宿主绝对路径。 */
  paths: string[];
  /** 允许写入的业务产物目录。 */
  output: string;
  /** 固定业务模板路径，禁止创建额外可执行文件。 */
  outputs: string[];
  /** 本机追加式阅读记录，用于核验证据确实被读取。 */
  reads: string;
  /** 固定版本来源；正式任务提供，隔离工具探针可省略。 */
  sources?: {
    /** 代码或资料类型。 */ kind: 'code' | 'document';
    /** 仓库别名，资料为空。 */ repository: string;
    /** commit或资料摘要。 */ commit: string;
    /** 资料ID，代码为空。 */ documentId: string;
    /** 原始资料路径。 */ path: string;
    /** 转换后的材料定位，代码省略。 */ materialPath?: string | undefined;
  }[];
  /** 精确输入和模型身份绑定的草稿检查点；缺省不跨执行恢复。 */
  resumePath?: string | undefined;
}
/** 搜索命中的原文证据，不将未命中的文件标为已阅读。 */
interface SearchMatch {
  /** 材料相对路径。 */
  path: string;
  /** 原文件一基行号。 */
  line: number;
  /** 本行实际正文。 */
  text: string;
  /** 命中行对应的冻结证据；探针无来源时省略。 */
  evidence?: import('./knowledge-evidence.js').RegisteredEvidence | undefined;
}
/**
 * 校验白名单文件的每级节点，拒绝路径穿越、链接和非普通文件。
 * @param root 执行器创建的私有根
 * @param path 模型提供的相对路径
 * @param allowed 固定白名单
 * @returns 已验证绝对路径，不接受空值
 * @throws {Error} 路径越界、链接或文件不存在
 */
export async function authorizedPath(
  root: string,
  path: string,
  allowed: string[],
): Promise<string> {
  if (
    !allowed.includes(path) ||
    isAbsolute(path) ||
    path.includes('\\') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new KnowledgeToolError('文件不在任务授权范围');
  const base = await realpath(root);
  let current = base;
  for (const part of path.split('/')) {
    current = join(current, part);
    const stat = await lstat(current);
    if (stat.isSymbolicLink()) throw new KnowledgeToolError('任务文件不允许链接');
  }
  if (!(await lstat(current)).isFile() || relative(base, resolve(current)).startsWith('..'))
    throw new KnowledgeToolError('不是任务普通文件');
  return current;
}
/**
 * 执行跨CLI共享的受控文件工具；搜索只返回匹配行，阅读记录用于证据核验。
 * @param workspace 固定任务目录和白名单
 * @param name 授权材料读取、结构化对象写入、资产检查或Markdown写入工具名
 * @param input 模型工具参数，未知值拒绝
 * @returns 可读工具结果；不包含密钥或设备身份
 * @throws {Error} 非法参数、越界或磁盘失败，不伪造成功
 */
export async function knowledgeTool(
  workspace: KnowledgeWorkspace,
  name: string,
  input: Record<string, unknown>,
): Promise<string> {
  if (name === 'write_object') return writeObject(workspace, input);
  if (name === 'check_assets') return JSON.stringify(await checkObjects(workspace));
  if (name === 'read_asset') {
    const target = await authorizedPath(
      workspace.output,
      String(input.path ?? ''),
      workspace.outputs,
    );
    const content = await readFile(target, 'utf8');
    return JSON.stringify({
      path: input.path,
      content:
        workspace.sources && String(input.path).endsWith('.yaml')
          ? JSON.stringify(
              referenceEvidence(
                parseAsset(String(input.path), content).value,
                await evidenceRegistry(workspace),
              ),
              null,
              2,
            )
          : content,
    });
  }
  if (name === 'list_files') {
    const prefix = typeof input.prefix === 'string' ? input.prefix : '';
    const offset =
      Number.isSafeInteger(input.offset) && Number(input.offset) >= 0 ? Number(input.offset) : 0;
    if (input.changesOnly === true && workspace.delta) {
      const changes = workspace.delta.changes;
      return JSON.stringify({
        changes: changes.slice(offset, offset + 100),
        total: changes.length,
        nextOffset: offset + 100 < changes.length ? offset + 100 : null,
      });
    }
    const files = workspace.paths.filter((path) => path.startsWith(prefix));
    return JSON.stringify({
      paths: files.slice(offset, offset + 200),
      nextOffset: offset + 200 < files.length ? offset + 200 : null,
      total: files.length,
    });
  }
  const path = typeof input.path === 'string' ? input.path : '';
  if (name === 'write_asset') {
    if (typeof input.content !== 'string') throw new KnowledgeToolError('产物正文必须为字符串');
    const target = await authorizedPath(workspace.output, path, workspace.outputs);
    if (workspace.sources) {
      if (!path.endsWith('.md'))
        throw new KnowledgeToolError('结构化文件请用write_object；映射由程序派生');
      const before = parseAsset(path, await readFile(target, 'utf8'));
      const after = parseAsset(path, input.content);
      const { claim_refs: _before, ...frozen } = before.meta as Record<string, unknown>;
      const { claim_refs: _after, ...provided } = after.meta as Record<string, unknown>;
      if (!isDeepStrictEqual(frozen, provided))
        throw new KnowledgeToolError('只能修改Markdown正文和claim_refs，来源及元数据由设备冻结');
      assertExecutionFacts(after.meta);
    }
    await saveAsset(target, input.content);
    return JSON.stringify({ path, saved: true });
  }
  if (name === 'read_file') {
    const target = await authorizedPath(workspace.materials, path, workspace.paths);
    const lines = sourceLines(await readFile(target, 'utf8'));
    const start = input.startLine === undefined ? 1 : Number(input.startLine);
    const count = input.lineCount === undefined ? 200 : Number(input.lineCount);
    if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(count) || count < 1)
      throw new KnowledgeToolError('行号须为正整数');
    if (start > lines.length)
      throw new KnowledgeToolError(`读取起始行超出文件范围；实际${lines.length}行`);
    const end = Math.min(lines.length, start + Math.min(count, 1000) - 1);
    await appendFile(workspace.reads, JSON.stringify({ path, start, end }) + '\n', { mode: 0o600 });
    return JSON.stringify({
      path,
      totalLines: lines.length,
      startLine: start,
      endLine: end,
      evidence: await registerEvidence(workspace, path, start, end),
      content: lines
        .slice(start - 1, end)
        .map((line, index) => `${start + index}: ${line}`)
        .join('\n'),
    });
  }
  if (name === 'search_files') {
    if (typeof input.query !== 'string' || !input.query)
      throw new KnowledgeToolError('搜索词不能为空');
    const prefix = typeof input.prefix === 'string' ? input.prefix : '';
    const offset =
      Number.isSafeInteger(input.offset) && Number(input.offset) >= 0 ? Number(input.offset) : 0;
    const matches: SearchMatch[] = [];
    let skipped = 0;
    for (const candidate of workspace.paths.filter((item) => item.startsWith(prefix))) {
      const target = await authorizedPath(workspace.materials, candidate, workspace.paths);
      const lines = sourceLines(await readFile(target, 'utf8'));
      for (let index = 0; index < lines.length; index++) {
        if (!lines[index]!.includes(input.query)) continue;
        if (skipped++ < offset) continue;
        if (matches.length === 100)
          return JSON.stringify({ matches, nextOffset: offset + matches.length });
        matches.push({
          path: candidate,
          line: index + 1,
          text: lines[index]!,
          evidence: await registerEvidence(workspace, candidate, index + 1, index + 1),
        });
        await appendFile(
          workspace.reads,
          JSON.stringify({ path: candidate, start: index + 1, end: index + 1 }) + '\n',
          { mode: 0o600 },
        );
      }
    }
    return JSON.stringify({ matches, nextOffset: null });
  }
  throw new KnowledgeToolError('任务工具不存在');
}
