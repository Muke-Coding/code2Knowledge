/** 设备端未完成知识草稿恢复；键由任务范围、冻结材料和实际模型身份决定，恢复后仍需完整校验和当前授权。 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { kernelCompatibility } from '@code2knowledge/kernel';
import type { GeneratedAsset } from './agent-execution.js';
import { evidenceForRead } from './knowledge-evidence.js';
import { sourceLines } from './knowledge-lines.js';
import { readFile, writeFile } from 'node:fs/promises';
import { checkpointPath, readCheckpoint, writeCheckpoint } from './analysis-checkpoints.js';
import { authorizedPath, type KnowledgeWorkspace } from './knowledge-workspace.js';
import { saveAsset } from './knowledge-objects.js';
/** 本机检查点封套，不向模型或平台提供缓存文件入口。 */
interface DraftSnapshot {
  /** 未完成业务文件；不是已发布资产。 */
  files: GeneratedAsset[];
  /** 受控工具实际阅读的追加记录。 */
  reads: string;
  /** 固定版本证据登记。 */
  evidence: string;
}
/** @param path 任务内部记录文件 @returns 原始登记内容；首次缺失为空，不把损坏伪装为空 @throws {Error} 非ENOENT读失败 */
async function optionalText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}
/** @param workspace 已冻结任务 @returns 保存全部当前业务草稿和真实阅读登记；缓存不可用仅停用恢复，不影响分析 */
export async function saveDraft(workspace: KnowledgeWorkspace): Promise<void> {
  if (!workspace.resumePath) return;
  try {
    const files = await Promise.all(
      workspace.outputs.map(async (path) => ({
        path,
        content: await readFile(
          await authorizedPath(workspace.output, path, workspace.outputs),
          'utf8',
        ),
      })),
    );
    const content = JSON.stringify({
      files,
      reads: await optionalText(workspace.reads),
      evidence: await optionalText(workspace.reads + '.evidence'),
    });
    writeCheckpoint(workspace.resumePath, [{ path: 'draft-v1', content }]);
  } catch {
    /* 缓存不可靠时不得伪造已保存，也不得覆盖任务成果。 */
  }
}
/** @param workspace 新尝试的授权工作区 @param fingerprint 包含版本、来源及业务范围的固定输入摘要材料 @returns 同源同身份草稿是否恢复；损坏或过期时重新执行，不恢复旧ACP会话 */
export async function restoreDraft(
  workspace: KnowledgeWorkspace,
  fingerprint: string,
): Promise<boolean> {
  const hash = createHash('sha256').update(
    JSON.stringify({
      fingerprint,
      protocol: 'structured-2',
      kernel: kernelCompatibility.kernelVersion,
      sources: workspace.sources,
      outputs: workspace.outputs,
    }),
  );
  for (const path of [...workspace.paths].sort()) {
    const bytes = await readFile(await authorizedPath(workspace.materials, path, workspace.paths));
    hash.update(JSON.stringify([path, bytes.length])).update(bytes);
  }
  workspace.resumePath = checkpointPath('structured-draft-v2:' + hash.digest('hex'));
  if (!workspace.resumePath) return false;
  const records = readCheckpoint(workspace.resumePath, 16777216);
  if (!records || records.length !== 1 || records[0]?.path !== 'draft-v1') return false;
  try {
    const value = JSON.parse(records[0].content) as DraftSnapshot;
    if (
      !Array.isArray(value.files) ||
      value.files.length !== workspace.outputs.length ||
      new Set(value.files.map((file) => file.path)).size !== workspace.outputs.length ||
      value.files.some(
        (file) => !workspace.outputs.includes(file.path) || typeof file.content !== 'string',
      ) ||
      typeof value.reads !== 'string' ||
      typeof value.evidence !== 'string'
    )
      return false;
    const expected = new Map<string, unknown>();
    for (const line of value.reads.split('\n').filter(Boolean)) {
      const record = JSON.parse(line) as Record<string, unknown>;
      if (
        typeof record.path !== 'string' ||
        !workspace.paths.includes(record.path) ||
        !Number.isSafeInteger(record.start) ||
        !Number.isSafeInteger(record.end) ||
        Number(record.start) < 1 ||
        Number(record.end) < Number(record.start)
      )
        return false;
      const lines = sourceLines(
        await readFile(
          await authorizedPath(workspace.materials, record.path, workspace.paths),
          'utf8',
        ),
      );
      if (Number(record.end) > lines.length) return false;
      const evidence = evidenceForRead(
        workspace,
        record.path,
        Number(record.start),
        Number(record.end),
      );
      if (evidence) expected.set(evidence.id, evidence);
    }
    for (const line of value.evidence.split('\n').filter(Boolean)) {
      const record = JSON.parse(line) as Record<string, unknown>;
      if (typeof record.id !== 'string' || !isDeepStrictEqual(expected.get(record.id), record))
        return false;
    }
    for (const file of value.files)
      await saveAsset(
        await authorizedPath(workspace.output, file.path, workspace.outputs),
        file.content,
      );
    await writeFile(workspace.reads, value.reads, { mode: 0o600 });
    await writeFile(workspace.reads + '.evidence', value.evidence, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}
