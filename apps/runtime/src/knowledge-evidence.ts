/** 设备端证据登记与解析；证据标识绑定冻结来源及实际读取区间，模型不能自行指定路径或版本。 */
import { KnowledgeToolError } from './knowledge-tool-error.js';
import { createHash } from 'node:crypto';
import { readFile, appendFile } from 'node:fs/promises';
import type { KnowledgeWorkspace } from './knowledge-workspace.js';
/** 工具登记的代码或资料证据；只存本次任务原文定位，不表示语义已审核。 */
export interface RegisteredEvidence {
  /** 来源版本及读取区间的确定性摘要。 */
  id: string;
  /** 与Skill证据契约一致的不可变来源定位。 */
  evidence: Record<string, unknown>;
}
/** @param workspace 本次固定任务 @param path 授权材料路径 @param start 实际读取首行，包含 @param end 实际读取末行，包含 @returns 已登记证据；未配置来源的隔离工具测试返回undefined @throws {Error} 登记不可写或来源不匹配 */
export function evidenceForRead(
  workspace: KnowledgeWorkspace,
  path: string,
  start: number,
  end: number,
): RegisteredEvidence | undefined {
  if (!workspace.sources || end < start) return undefined;
  let evidence: Record<string, unknown> | undefined;
  for (const source of workspace.sources) {
    if (source.kind === 'code' && path.startsWith(`code/${source.repository}/`))
      evidence = {
        kind: 'code',
        repository: source.repository,
        commit: source.commit,
        path: path.slice(`code/${source.repository}/`.length),
        lines: [start, end],
      };
    if (source.kind === 'document' && path === source.materialPath)
      evidence = {
        kind: 'document',
        document_id: source.documentId,
        path: source.path,
        sha256: source.commit,
        locator: `转换文本第${start}-${end}行`,
      };
  }
  if (!evidence) throw new KnowledgeToolError('读取路径未匹配固定来源');
  const id = 'EV:' + createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
  return { id, evidence };
}
/** @param workspace 固定任务 @param path 授权材料相对路径 @param start 实际读取首行 @param end 实际读取末行 @returns 已落盘的冻结证据；无来源探针返回undefined @throws {Error} 登记文件无法写入 */
export async function registerEvidence(
  workspace: KnowledgeWorkspace,
  path: string,
  start: number,
  end: number,
): Promise<RegisteredEvidence | undefined> {
  const registered = evidenceForRead(workspace, path, start, end);
  if (registered)
    await appendFile(workspace.reads + '.evidence', JSON.stringify(registered) + '\n', {
      mode: 0o600,
    });
  return registered;
}
/** @param workspace 本次私有任务 @returns 去重的已阅读证据；首次没有记录返回空集合 @throws {Error} 登记文件损坏 */
export async function evidenceRegistry(
  workspace: KnowledgeWorkspace,
): Promise<Map<string, RegisteredEvidence>> {
  try {
    const lines = (await readFile(workspace.reads + '.evidence', 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean);
    return new Map(
      lines.map((line) => {
        const entry = JSON.parse(line) as RegisteredEvidence;
        return [entry.id, entry];
      }),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw error;
  }
}
/** @param value 模型对象，证据使用{evidence_id,supports,symbol?,node_id?} @param registry 工具实际阅读登记 @returns 以工具来源生成的Skill证据及原业务字段 @throws {Error} 未登记证据或模型试图覆盖来源、行号 */
export function resolveEvidence(
  value: unknown,
  registry: Map<string, RegisteredEvidence>,
): unknown {
  if (Array.isArray(value)) return value.map((item) => resolveEvidence(item, registry));
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (typeof record.evidence_id === 'string') {
    const registered = registry.get(record.evidence_id);
    if (!registered)
      throw new KnowledgeToolError('证据ID未登记；先读取原文，再使用返回的evidence_id');
    if (
      Object.keys(record).some(
        (key) => !['evidence_id', 'supports', 'symbol', 'node_id'].includes(key),
      )
    )
      throw new KnowledgeToolError('证据来源、版本及行号由工具维护，不可覆盖');
    if (
      registered.evidence.kind === 'code' &&
      (typeof record.symbol !== 'string' || !record.symbol.trim())
    )
      throw new KnowledgeToolError('代码证据须填写原文符号symbol');
    if (typeof record.supports !== 'string' || !record.supports.trim())
      throw new KnowledgeToolError('证据须说明支持的具体结论');
    const { evidence_id: _id, ...description } = record;
    return { ...registered.evidence, ...description };
  }
  if (record.kind === 'code' || record.kind === 'document')
    throw new KnowledgeToolError('证据必须使用读取工具返回的evidence_id，不接受手填来源或行号');
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, resolveEvidence(item, registry)]),
  );
}

/** @param value 当前落盘资产对象 @param registry 本次及已恢复的实际阅读登记 @returns 将精确匹配的证据投影回工具ID；不重新读取原文，也不给未登记证据授权 */
export function referenceEvidence(
  value: unknown,
  registry: Map<string, RegisteredEvidence>,
): unknown {
  if (Array.isArray(value)) return value.map((item) => referenceEvidence(item, registry));
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (record.kind === 'code' || record.kind === 'document') {
    const registered = [...registry.values()].find((entry) =>
      Object.entries(entry.evidence).every(
        ([key, item]) => JSON.stringify(record[key]) === JSON.stringify(item),
      ),
    );
    if (registered)
      return {
        evidence_id: registered.id,
        ...Object.fromEntries(
          Object.entries(record).filter(([key]) => !Object.hasOwn(registered.evidence, key)),
        ),
      };
  }
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, referenceEvidence(item, registry)]),
  );
}
