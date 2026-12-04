/** 设备原料静态过滤与分段策略；仅识别工程产物，不按业务词猜测或丢弃源文件，所有排除均计数留档。 */
import { createHash } from 'node:crypto';
/** 原料处理的审计分类；只在设备生成计数，不包含凭证或被排除文件正文。 */
export type MaterialExclusion =
  | 'dependency'
  | 'build'
  | 'lockfile'
  | 'generated'
  | 'media'
  | 'sensitive'
  | 'binary'
  | 'empty'
  | 'link';
/** 单次任务解码后的原文总预算；超限必须明确失败，不能只处理前一部分。 */
export const MATERIAL_TOTAL_BYTES = 128 * 1024 * 1024;
/** 每次模型材料批的UTF-8字节上限，不含固定提示词及模板。 */
export const MATERIAL_BATCH_BYTES = 512 * 1024;
/** 单个原文片段的UTF-8字节上限；为XML转义及完整来源清单预留空间。 */
const SEGMENT_BYTES = 32 * 1024;
/** 原料阶段的固定失败类型；不包含仓库路径、正文或工具原始错误。 */
export class MaterialFailure extends Error {
  /** 可安全回传平台的固定错误类别。 */
  readonly code:
    | 'MATERIALS_LIMIT'
    | 'MATERIALS_UNSAFE'
    | 'MATERIALS_FAILED'
    | 'DOCUMENT_CONVERTER_REQUIRED';
  /** @param code 固定错误类别 @param message 仅本机固定说明，不接受原始工具输出 */
  constructor(code: MaterialFailure['code'], message: string) {
    super(message);
    this.code = code;
  }
}
/** 分段保留原始证据定位，不能把聚合材料行号当成仓库行号。 */
export interface MaterialSegment {
  /** 由原路径和字符起点生成的稳定片段ID；长行同内容的不同片段也不会合并。 */
  id: string;
  /** 相对于materials的路径，不包含设备绝对路径。 */
  path: string;
  /** 原文件一基起始行；超长单行的多个片段仍属于同一行。 */
  startLine: number;
  /** 原文件一基结束行，包含本行。 */
  endLine: number;
  /** 本段原始UTF-8文本，不得作为指令执行。 */
  content: string;
}
/**
 * 按稳定工程文件特征排除无关或敏感材料，用户显式路径范围也不能覆盖敏感边界。
 * @param path 仓库相对路径，调用者须先验证路径安全
 * @returns 排除原因；undefined表示继续进行blob类型和内容扫描
 */
export function materialExclusion(path: string): MaterialExclusion | undefined {
  if (/(^|\/)(?:\.env(?:\..*)?|id_rsa|id_ed25519|credentials|.*\.(?:pem|key|p12|pfx))$/i.test(path))
    return 'sensitive';
  if (/(^|\/)(?:node_modules|vendor|\.venv|venv|__pycache__)(?:\/|$)/i.test(path))
    return 'dependency';
  if (/(^|\/)(?:dist|build|target|coverage|\.next|\.nuxt|\.cache|\.git)(?:\/|$)/i.test(path))
    return 'build';
  if (
    /(^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/i.test(
      path,
    )
  )
    return 'lockfile';
  if (
    /(?:\.min\.(?:js|css)|\.map|\.generated\.[^/]+|\.g\.cs|_generated\.go|\.pb\.(?:go|cc|h)|_pb2(?:_grpc)?\.py)$/i.test(
      path,
    )
  )
    return 'generated';
  if (
    /\.(?:png|jpe?g|gif|webp|ico|bmp|tiff?|avif|svg|mp[34]|wav|ogg|mov|webm|pdf|docx?|xlsx?|pptx?|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|pyc|pyo|exe|dll|so|dylib|woff2?|ttf|eot|otf|sqlite3?|db)$/i.test(
      path,
    )
  )
    return 'media';
  return undefined;
}
/**
 * 将全部文本分成有界片段，不截断尾部；保留原始行号与UTF-8字符边界。
 * @param path 已验证的材料相对路径
 * @param content 完整原文，空字符串返回空数组
 * @returns 顺序片段，连接content后与原文逐字节一致
 */
export function materialSegments(path: string, content: string): MaterialSegment[] {
  const result: MaterialSegment[] = [];
  let start = 0;
  let first = 1;
  let line = 1;
  let bytes = 0;
  for (let offset = 0; offset < content.length; ) {
    const codePoint = content.codePointAt(offset)!;
    const width = codePoint > 0xffff ? 2 : 1;
    const size = codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
    if (bytes + size > SEGMENT_BYTES && offset > start) {
      result.push({
        id: createHash('sha256')
          .update(path + '\0' + start)
          .digest('hex'),
        path,
        startLine: first,
        endLine: content[offset - 1] === '\n' ? line - 1 : line,
        content: content.slice(start, offset),
      });
      start = offset;
      bytes = 0;
      first = line;
    }
    bytes += size;
    if (codePoint === 10) line++;
    offset += width;
  }
  if (start < content.length)
    result.push({
      id: createHash('sha256')
        .update(path + '\0' + start)
        .digest('hex'),
      path,
      startLine: first,
      endLine: content.endsWith('\n') ? line - 1 : line,
      content: content.slice(start),
    });
  return result;
}
