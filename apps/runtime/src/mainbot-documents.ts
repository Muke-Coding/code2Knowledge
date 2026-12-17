/** Mainbot资料只读工具；仅接受设备已经许可的目录快照，正文只进入当前设备模型。 */
import type { AnalysisSource } from '@c2k/contracts';
import { constants } from 'node:fs';
import { lstat, open, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  documentBinding,
  type DocumentBinding,
  type DocumentFilePermit,
} from './document-bindings.js';
import { windowsOwned } from './windows-security.js';
import { localTool } from './analysis-materials.js';
import { materialExclusion } from './material-policy.js';
import { sourceLines } from './knowledge-lines.js';
import { mainbotRepositoryTools } from './mainbot-repositories.js';
import type { MainbotToolDefinition } from './mainbot-connection.js';
/** 本地资料与仓库使用一致的分页窗口；资料读取另行校验显式目录许可。 */
export const mainbotDocumentTools: MainbotToolDefinition[] = mainbotRepositoryTools.map(
  (tool, index) => ({
    ...tool,
    name: ['inspect_documents', 'read_document', 'search_documents'][index]!,
    description: [
      '分页列出当前设备已明确选择资料目录中的文件；缺少有效目录选择时不能读取。',
      '读取已明确选择资料的文本行窗口，PDF及Office格式需要设备MarkItDown。',
      '按字面文本分页搜索已明确选择资料，正文仅提供给设备模型。',
    ][index]!,
  }),
);
/** @param value 模型路径 @param empty 是否接受空前缀 @returns 受限相对路径 @throws {Error} 绝对路径、控制字符或父目录越界拒绝 */
function relativePath(value: unknown, empty = false): string {
  if (empty && (value === undefined || value === '')) return '';
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 4096 ||
    /[\\:\r\n\0]/.test(value) ||
    value.startsWith('/') ||
    value.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('资料路径不合法');
  return value;
}
/** @param value 模型提供整数 @param fallback 缺省值 @param minimum 最小值 @param maximum 传输窗口最大值 @returns 有效整数 @throws {Error} 非安全整数或越界拒绝 */
function integer(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (value === undefined) return fallback;
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  )
    throw new Error('资料分页或行窗口不合法');
  return value;
}
/** 当前Mainbot轮次的本机资料访问器，不缓存授权文件内容或继承主机目录权限。 */
export class MainbotDocuments {
  /** @param home 配对设备私有根 @param sources 本轮固定来源 @param directory 本轮私有工作根 @param signal 本轮取消 @param converter 设备专用资料转换器 */
  constructor(
    private readonly home: string,
    private readonly sources: AnalysisSource[],
    private readonly directory: string,
    private readonly signal: AbortSignal,
    private readonly converter?: string,
  ) {}
  /** @param id 当前资料来源ID @returns 当前有效许可和范围内文件 @throws {Error} 无显式选择、版本变化或目录越界拒绝 */
  private selection(id: unknown): {
    /** 绑定到当前设备的显式目录许可。 */
    binding: DocumentBinding;
    /** 当前来源范围内的已许可文件。 */
    files: DocumentFilePermit[];
    /** 本轮平台固定的资料版本。 */
    source: AnalysisSource;
  } {
    this.signal.throwIfAborted();
    const source = this.sources.find((value) => value.sourceId === id && value.kind === 'DOCUMENT');
    if (!source?.directorySelectionId) throw new Error('当前资料尚未在设备上选择目录，不能读取');
    const binding = documentBinding(this.home, source.directorySelectionId);
    if (!binding || binding.revision !== source.revision)
      throw new Error('资料目录选择已失效，请重新选择');
    const locator = relativePath(source.locator || '', true);
    const files = binding.files.filter(
      (file) =>
        !materialExclusion(file.path) &&
        (!locator || file.path === locator || file.path.startsWith(locator + '/')) &&
        (!source.paths.length ||
          source.paths.some(
            (prefix) =>
              file.path === prefix || file.path.startsWith(prefix.replace(/\/$/, '') + '/'),
          )),
    );
    return { binding, files, source };
  }
  /** @param binding 当前资料许可 @param file 清单内文件 @returns 完整解码行；不将宿主路径交给模型 @throws {Error} 节点身份、文件链接或读取期间变化时拒绝 */
  private async lines(binding: DocumentBinding, file: DocumentFilePermit): Promise<string[]> {
    relativePath(file.path);
    let parent = binding.root;
    for (const part of ['', ...file.path.split('/').slice(0, -1)]) {
      if (part) parent = join(parent, part);
      const node = await lstat(parent);
      if (node.isSymbolicLink() || !node.isDirectory() || (await realpath(parent)) !== parent)
        throw new Error('资料目录身份已变化');
    }
    const path = join(binding.root, file.path);
    if (process.platform === 'win32') windowsOwned([binding.root, path]);
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let bytes: Buffer;
    try {
      const before = await handle.stat();
      if (
        !before.isFile() ||
        before.dev !== file.device ||
        before.ino !== file.inode ||
        (process.platform !== 'win32' && before.uid !== process.getuid?.()) ||
        before.size > 16 * 1024 * 1024
      )
        throw new Error('资料身份已变化，请重新选择');
      bytes = await handle.readFile();
      const after = await handle.stat();
      if (
        bytes.length !== before.size ||
        before.mtimeMs !== after.mtimeMs ||
        before.ctimeMs !== after.ctimeMs
      )
        throw new Error('资料读取期间变化');
    } finally {
      await handle.close();
    }
    this.signal.throwIfAborted();
    if (!/\.(?:md|txt|csv|json|ya?ml|xml|sql)$/i.test(file.path)) {
      if (!this.converter || !/\.(?:pdf|docx|xlsx|pptx)$/i.test(file.path))
        throw new Error('资料格式需要设备MarkItDown转换器');
      const input = join(
        this.directory,
        'mainbot-document-' + randomUUID() + file.path.slice(file.path.lastIndexOf('.')),
      );
      await writeFile(input, bytes, { mode: 0o600, flag: 'wx' });
      bytes = await localTool(
        this.converter,
        [input],
        this.directory,
        16 * 1024 * 1024,
        this.signal,
      );
    }
    if (bytes.includes(0)) throw new Error('资料不是文本格式');
    return sourceLines(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  }
  /** @param name 固定资料工具 @param args 当前MCP工具参数 @returns 文件清单、行窗口或可翻页搜索结果 @throws {Error} 许可、路径或格式不合法 */
  async call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { binding, files, source } = this.selection(args.sourceId);
    if (name === 'read_document') {
      const path = relativePath(args.path),
        file = files.find((value) => value.path === path);
      if (!file) throw new Error('资料文件不在所选目录许可范围');
      const start = integer(args.startLine, 1, 1),
        count = integer(args.lineCount, 100, 1, 200);
      const lines = await this.lines(binding, file);
      return {
        sourceId: source.sourceId,
        revision: source.revision,
        path,
        lines: lines
          .slice(start - 1, start - 1 + count)
          .map((content, index) => ({ line: start + index, content })),
        nextLine: start - 1 + count < lines.length ? start + count : null,
      };
    }
    const prefix = relativePath(args.prefix, true),
      offset = integer(args.offset, 0, 0);
    const selected = files.filter(
      (file) => !prefix || file.path === prefix || file.path.startsWith(prefix + '/'),
    );
    if (name === 'inspect_documents')
      return {
        sourceId: source.sourceId,
        revision: source.revision,
        files: selected.slice(offset, offset + 100).map((file) => file.path),
        total: selected.length,
        nextOffset: offset + 100 < selected.length ? offset + 100 : null,
      };
    if (
      name !== 'search_documents' ||
      typeof args.query !== 'string' ||
      !args.query ||
      args.query.length > 1000
    )
      throw new Error('请提供资料搜索词');
    const matches: Record<string, unknown>[] = [];
    let seen = 0;
    for (const file of selected) {
      const lines = await this.lines(binding, file);
      for (let index = 0; index < lines.length; index++) {
        const content = lines[index]!;
        if (!content.includes(args.query) || seen++ < offset) continue;
        if (matches.length === 100)
          return {
            sourceId: source.sourceId,
            revision: source.revision,
            matches,
            nextOffset: offset + matches.length,
          };
        matches.push({
          path: file.path,
          line: index + 1,
          content,
          evidenceId: createHash('sha256')
            .update(source.sourceId + ':' + source.revision + ':' + file.path + ':' + index)
            .digest('hex'),
        });
      }
    }
    return { sourceId: source.sourceId, revision: source.revision, matches, nextOffset: null };
  }
}
