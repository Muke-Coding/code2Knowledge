/** 平台整包审核纯变换；只使用已授权审核身份和固定资产，不读取模型、用户凭证或设备配置。 */
import { contentHash } from '@code2knowledge/kernel';
import { parseDocument, stringify } from 'yaml';
import type { KnowledgeFile } from './skill-adapter.js';
/** 服务端授权后传入的整包审核依据，不由候选内容或模型推导。 */
export interface ReviewAudit {
  /** 当前受派审核人的平台成员UUID，不接受空值。 */
  reviewer: string;
  /** 本次明确确认的ISO时间，不修改历史审核决定时间。 */
  reviewed_at: string;
  /** 本次人工整包确认意见，不接受空白。 */
  basis: string;
}
/**
 * @param file 固定原包中的完整资产，不修改传入对象
 * @param audit 当前审核人的真实确认依据，不能为空
 * @returns 保留Markdown正文、证据和代码核验状态的审核正文
 * @throws {Error} 审核依据不全、YAML重复键或结构异常时拒绝，不自动修复资产
 */
export function confirmAsset(file: KnowledgeFile, audit: ReviewAudit): string {
  if (
    !audit.reviewer?.trim() ||
    !audit.basis?.trim() ||
    !Number.isFinite(Date.parse(audit.reviewed_at))
  )
    throw new Error('审核依据不完整');
  const markdown = /\.md$/i.test(file.path);
  const fence = markdown ? file.content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/) : null;
  if (markdown && !fence) throw new Error('缺少审核元数据');
  const document = parseDocument(fence ? fence[1]! : file.content, { uniqueKeys: true });
  if (document.errors.length) throw new Error('审核资产结构非法');
  const value: unknown = document.toJS({ maxAliasCount: 100 });
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('审核资产必须为对象');
  const tree = value as Record<string, unknown>;
  const body = fence ? file.content.slice(fence[0].length) : undefined;
  const fingerprint = markdown ? { meta: tree, body } : tree;
  // 复用已发布内核的规范化和指纹规则，避免Java与JS的数字编码、键顺序产生不同摘要。
  confirmTree(tree, audit);
  const meta = markdown ? tree : tree.meta;
  if (meta && typeof meta === 'object' && !Array.isArray(meta) && 'review_status' in meta)
    Object.assign(meta, {
      review_status: 'confirmed',
      review: { ...audit, content_sha256: contentHash(fingerprint) },
    });
  if (!markdown) return stringify(tree);
  // 保留分隔符后的全部原始字节，包括CRLF；文件审核指纹与parseAsset实际读取的body相同。
  const closing = fence![0].lastIndexOf('---');
  return '---\n' + stringify(tree) + file.content.slice(closing);
}
/** 证据载荷不属于业务审核状态；完整原值仍参与上层内容指纹。 */
const evidenceKeys = new Set([
  'review',
  'evidence',
  'snippet',
  'snippets',
  'code',
  'source_code',
  'excerpt',
  'excerpts',
  'raw',
  'raw_content',
  'prompt',
]);
/**
 * @param value 当前结构节点，允许空值
 * @param audit 本次真实人工确认，不为空
 * @returns 原位确认业务审核字段；不更改代码status或证据载荷
 */
function confirmTree(value: unknown, audit: ReviewAudit): void {
  if (Array.isArray(value)) {
    for (const item of value) confirmTree(item, audit);
  } else if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>;
    if ('review_status' in item) {
      item.review_status = 'confirmed';
      item.review = {
        ...audit,
        content_sha256: contentHash(
          Object.fromEntries(
            Object.entries(item).filter(([key]) => !['file', 'meta', 'collection'].includes(key)),
          ),
        ),
      };
    }
    for (const [key, child] of Object.entries(item))
      if (!evidenceKeys.has(key)) confirmTree(child, audit);
  }
}
