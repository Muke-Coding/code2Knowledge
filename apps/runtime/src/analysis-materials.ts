/** 多仓库/资料本机材料构建；固定提交blob、显式资料inode许可，Repomix离线安全检查，不运行仓库脚本或Git网络。 */
import type { AnalysisSource } from '@c2k/contracts';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { mergeConfigs, pack, setLogLevel } from 'repomix';
import type { DocumentBinding } from './document-bindings.js';
import { documentBinding } from './document-bindings.js';
import {
  MATERIAL_BATCH_BYTES,
  MATERIAL_TOTAL_BYTES,
  MaterialFailure,
  materialExclusion,
  materialSegments,
  type MaterialExclusion,
  type MaterialSegment,
} from './material-policy.js';
import {
  nullDevice,
  platformEnvironment,
  processBudget,
  programInvocation,
  terminateProcess,
} from './platform-process.js';
import type { SourceBinding } from './source-bindings.js';
import { repositoryRoot, sourceBinding } from './source-bindings.js';
import { windowsOwned } from './windows-security.js';
export { MaterialFailure } from './material-policy.js';
/** 父进程解析的单来源许可；子进程只得到明确目录与文件身份，不得到平台Bearer或全设备根。 */
export interface AnalysisPermit {
  /** 平台来源UUID。 */
  sourceId: string;
  /** 代码许可，资料时不存在。 */
  code?: SourceBinding;
  /** 资料许可，代码时不存在。 */
  documents?: DocumentBinding;
}
/** 传给纯Skill模板的来源记录；全部基于本次锁定材料，不取模型自行声明。 */
export interface MaterialSource {
  /** code或document；与Skill2.0一致。 */
  kind: 'code' | 'document';
  /** 仓库名；资料为空。 */
  repository: string;
  /** 代码完整commit或资料原文SHA256。 */
  commit: string;
  /** 资料稳定ID；代码为空。 */
  documentId: string;
  /** 资料根内路径；代码为空。 */
  path: string;
  /** 平台授权来源UUID。 */
  sourceId: string;
  /** 本次来源配置版本。 */
  revision: number;
}
/** 自动选材的完整覆盖统计；仅记录数量，不包含被排除正文。 */
export interface MaterialCoverage {
  /** 扫描的Git树及已选资料文件总数。 */
  scannedFiles: number;
  /** 实际纳入分析的原始文本文件数量，分段不重复计数。 */
  includedFiles: number;
  /** 工程排除原因及数量；未出现的分类不存在。 */
  excluded: Partial<Record<MaterialExclusion, number>>;
  /** 需要全部执行的安全材料批数量。 */
  batchCount: number;
}
/** 仅在本机私有任务目录存活的材料，不上传完整源码或原始资料。 */
export interface AnalysisMaterials {
  /** 增量任务在设备内对比的变更清单，不回传路径。 */
  changes?: import('./incremental.js').FileChange[];
  /** 锁定来源与资料指纹，不证明业务结论。 */
  sources: MaterialSource[];
  /** Repomix与资料文本；只向本机专用模型路由发送。 */
  context: string;
  /** 实际纳入代码及资料的文件数。 */
  fileCount: number;
  /** 完整且有界的顺序材料批；多批时context仅为清单摘要，调用者必须消费全部批次。 */
  batches?: string[];
  /** 设备静态选材覆盖范围；最终产物须披露排除计数，不代表所有仓库文件均已阅读。 */
  coverage?: MaterialCoverage;
}
/** @param bytes 原始内容 @returns 小写SHA256用于版本追溯，不用于身份授权 */
function hash(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}
/**
 * 运行固定本机工具，无shell，不继承Git/SSH/模型/代理凭证；返回值有界，不记录stderr。
 * @param executable 固定工具路径或系统git
 * @param args 固定参数数组，动态值须已通过业务校验
 * @param directory 私有任务根
 * @param limit stdout字节上限
 * @param signal 任务取消/失联信号
 * @returns 有界原始输出，退出非0失败
 * @throws {Error} 超时/超限/取消/工具失败，不含原始输出
 */
export async function localTool(
  executable: string,
  args: string[],
  directory: string,
  limit: number,
  signal: AbortSignal,
): Promise<Buffer> {
  signal.throwIfAborted();
  const program = programInvocation(executable);
  const child = spawn(program.executable, [...program.prefix, ...args], {
    env: {
      ...platformEnvironment(directory),
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: directory,
      TMPDIR: directory,
      LANG: 'C.UTF-8',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: nullDevice,
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: '',
      GIT_NO_LAZY_FETCH: '1',
      GIT_SSH_COMMAND: '/usr/bin/false',
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const releaseBudget = processBudget(child, 30000, signal);
  const ended = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error('本机工具失败'))));
  });
  void ended.catch(() => undefined);
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for await (const part of child.stdout) {
      length += part.length;
      if (length > limit) throw new Error('本机工具输出超限');
      chunks.push(Buffer.from(part));
    }
    await ended;
    return Buffer.concat(chunks);
  } finally {
    releaseBudget();
    terminateProcess(child);
  }
}
/** @param repository 明确本机许可仓库 @param directory 私有任务根 @param args 固定只读Git命令 @param limit 输出字节预算 @param signal 取消信号 @returns 禁止所有传输及helper的Git输出 */
export async function git(
  repository: string,
  directory: string,
  args: string[],
  limit: number,
  signal: AbortSignal,
): Promise<Buffer> {
  return localTool(
    'git',
    [
      '--no-optional-locks',
      '-c',
      `core.hooksPath=${nullDevice}`,
      '-c',
      'core.fsmonitor=false',
      '-c',
      'protocol.allow=never',
      '-c',
      'credential.helper=',
      '-C',
      repository,
      ...args,
    ],
    directory,
    limit,
    signal,
  );
}
/**
 * 逐来源锁定材料；完整枚举最多10万项，自动排除工程产物及敏感文件，全部原文128MiB，单文本16MiB，分成至多512KiB的安全材料批，超限拒绝而非截断。
 * @param home 本人已配对私有运行时根
 * @param references 平台已校验全部来源，仍须匹配本机许可
 * @param directory 本次新建700任务根
 * @param signal 取消/租约失效信号
 * @param converter 可选固定MarkItDown可执行文件绝对路径；不支持格式或缺失即失败
 * @param permits 可选父进程已解析的最小许可；子执行器必须提供，禁止将真实设备目录传入子进程
 * @param onGenerate 可选本机固定阶段通知；不提供材料正文，开始生成聚合原料时调用一次
 * @param agentTools true仅准备授权文件供Agent按需读取，不生成模型串行材料批
 * @param changes 仅增量任务传入实际Git差异；允许已证实删除的路径消失，不扩大原读取范围
 * @returns 完整版本清单与显式材料；二进制代码只记录文件名，不伪称已阅读
 * @throws {Error} 许可/目录/提交/编码/转换/安全扫描/预算失败，不回显原文
 */
export async function buildMaterials(
  home: string,
  references: AnalysisSource[],
  directory: string,
  signal: AbortSignal,
  converter?: string,
  permits?: AnalysisPermit[],
  onGenerate?: () => void,
  agentTools = false,
  changes: import('./incremental.js').FileChange[] = [],
): Promise<AnalysisMaterials> {
  if (!references.length || references.length > 16) throw new Error('来源数量不合法');
  const sources: MaterialSource[] = [];
  const texts: string[] = [];
  const segments: MaterialSegment[] = [];
  let total = 0;
  let fileCount = 0;
  let scannedFiles = 0;
  const excluded: Partial<Record<MaterialExclusion, number>> = {};
  /** @param reason 固定排除原因 @returns 累加可审计排除计数，不记录被排除正文 */
  function exclude(reason: MaterialExclusion): void {
    excluded[reason] = (excluded[reason] ?? 0) + 1;
  }
  for (const reference of references) {
    signal.throwIfAborted();
    if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(reference.alias)) throw new Error('材料别名不合法');
    if (reference.kind === 'REPOSITORY') {
      const binding = permits
        ? permits.find((value) => value.sourceId === reference.sourceId)?.code
        : sourceBinding(home, reference.sourceId);
      if (
        !binding ||
        binding.revision !== reference.revision ||
        repositoryRoot(binding.repository) !== binding.repository
      )
        throw new Error('缺少当前代码许可');
      const branch = reference.branch;
      if (
        !branch ||
        branch.startsWith('-') ||
        // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
        /[\x00-\x20~^:?*[\\]/.test(branch) ||
        branch.includes('..') ||
        branch.includes('@{')
      )
        throw new Error('分支不合法');
      const commit = (
        await git(
          binding.repository,
          directory,
          ['rev-parse', '--verify', `refs/heads/${branch}^{commit}`],
          128,
          signal,
        )
      )
        .toString()
        .trim();
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw new Error('提交不合法');
      const tree = (
        await git(
          binding.repository,
          directory,
          ['ls-tree', '-r', '-z', '--long', commit],
          33554432,
          signal,
        )
      )
        .toString('utf8')
        .split('\0')
        .filter(Boolean);
      scannedFiles += tree.length;
      if (scannedFiles > 100000) throw new MaterialFailure('MATERIALS_LIMIT', '提交目录超过10万项');
      const paths = reference.paths ?? [];
      if (
        paths.length > 32 ||
        paths.some(
          (path) =>
            !path ||
            path.startsWith('/') ||
            // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
            /[\\\x00-\x1f*?[\]]/.test(path) ||
            path.split('/').some((part) => !part || part === '.' || part === '..'),
        )
      )
        throw new Error('仓库路径范围不合法');
      const entries = tree.filter((entry) => {
        const name = entry.slice(entry.indexOf('\t') + 1);
        return !paths.length || paths.some((path) => name === path || name.startsWith(path + '/'));
      });
      if (
        (!entries.length &&
          !paths.length &&
          !changes.some((c) => c.kind === 'D' && c.path.startsWith(reference.alias + '/'))) ||
        paths.some(
          (path) =>
            !changes.some((c) => {
              const old = c.kind === 'D' ? c.path : c.previous;
              const prefix = reference.alias + '/' + path;
              return old === prefix || old?.startsWith(prefix + '/');
            }) &&
            !entries.some((entry) => {
              const name = entry.slice(entry.indexOf('\t') + 1);
              return name === path || name.startsWith(path + '/');
            }),
        )
      )
        throw new MaterialFailure('MATERIALS_FAILED', '选材范围为空或指定路径不存在');
      const root = join(directory, 'materials', 'code', reference.alias);
      await mkdir(root, { recursive: true, mode: 0o700 });
      const skipped: string[] = [];
      for (const entry of entries) {
        const match = /^(\d+) blob ([a-f0-9]+) +([0-9]+)\t([\s\S]+)$/.exec(entry);
        if (!match || !['100644', '100755'].includes(match[1] ?? '')) {
          exclude('link');
          continue;
        }
        const name = match[4]!;
        const size = Number(match[3]);
        if (
          (process.platform === 'win32' &&
            /[:<>"|?*]|(?:^|\/)(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|\/|$)|[ .](?:\/|$)/i.test(
              name,
            )) ||
          name.length > 512 ||
          name.split('/').some((part) => !part || part === '.' || part === '..') ||
          // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
          /[\\\x00-\x1f]/.test(name)
        )
          throw new MaterialFailure('MATERIALS_UNSAFE', '代码路径不安全');
        const reason = materialExclusion(name);
        if (reason) {
          exclude(reason);
          continue;
        }
        if (size > 16777216) throw new MaterialFailure('MATERIALS_LIMIT', '单个代码文本超过16MiB');
        if (total + size > MATERIAL_TOTAL_BYTES)
          throw new MaterialFailure('MATERIALS_LIMIT', '材料总量超过128MiB');
        const bytes = await git(
          binding.repository,
          directory,
          ['cat-file', 'blob', match[2]!],
          16777216,
          signal,
        );
        if (bytes.length !== size) throw new Error('代码对象长度不符');
        let content: string;
        try {
          if (bytes.includes(0)) throw new Error('binary');
          content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          skipped.push(name);
          exclude('binary');
          continue;
        }
        if (!content.trim()) {
          exclude('empty');
          continue;
        }
        total += size;
        segments.push(...materialSegments('code/' + reference.alias + '/' + name, content));
        const target = join(root, name);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, content, { flag: 'wx', mode: 0o600 });
        fileCount++;
      }
      sources.push({
        kind: 'code',
        repository: reference.alias,
        commit,
        documentId: '',
        path: '',
        sourceId: reference.sourceId,
        revision: reference.revision,
      });
      texts.push(
        JSON.stringify({
          repository: reference.alias,
          commit,
          binaryFilesNotRead: skipped.length,
          selectedPaths: paths,
          totalTreeEntries: tree.length,
        }),
      );
    } else {
      const binding = permits
        ? permits.find((value) => value.sourceId === reference.sourceId)?.documents
        : documentBinding(home, reference.directorySelectionId || reference.sourceId);
      if (!binding || binding.revision !== reference.revision)
        throw new Error('缺少当前资料根许可');
      const locator = reference.locator;
      if (
        locator &&
        (locator.startsWith('/') ||
          // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
          /[\\\x00-\x1f]/.test(locator) ||
          locator.split('/').some((part) => !part || part === '.' || part === '..'))
      )
        throw new Error('资料定位不合法');
      const selected = locator
        ? binding.files.filter(
            (file) => file.path === locator || file.path.startsWith(locator + '/'),
          )
        : binding.files;
      if (!selected.length) throw new Error('资料不在显式许可清单');
      if (process.platform === 'win32')
        windowsOwned(selected.map((file) => join(binding.root, file.path)));
      for (const file of selected) {
        const handle = await open(
          join(binding.root, file.path),
          constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
        );
        let bytes: Buffer;
        try {
          const before = await handle.stat();
          if (
            !before.isFile() ||
            before.dev !== file.device ||
            before.ino !== file.inode ||
            (process.platform !== 'win32' && before.uid !== process.getuid?.()) ||
            before.size > 8388608
          )
            throw new Error('资料身份变化，需重新绑定');
          const input = Buffer.alloc(before.size + 1);
          let offset = 0;
          while (offset < input.length) {
            const part = await handle.read(input, offset, input.length - offset, offset);
            if (!part.bytesRead) break;
            offset += part.bytesRead;
          }
          const after = await handle.stat();
          if (
            offset !== before.size ||
            before.mtimeMs !== after.mtimeMs ||
            before.ctimeMs !== after.ctimeMs
          )
            throw new Error('资料读取期间变化');
          bytes = input.subarray(0, offset);
        } finally {
          await handle.close();
        }
        scannedFiles++;
        fileCount++;
        let content: string;
        if (/\.(?:md|txt|csv|json|ya?ml|xml|sql)$/i.test(file.path))
          content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        else {
          if (!converter || !/\.(?:pdf|docx|xlsx|pptx)$/i.test(file.path))
            throw new MaterialFailure(
              'DOCUMENT_CONVERTER_REQUIRED',
              '资料格式需本机MarkItDown转换器',
            );
          const input = join(
            directory,
            'document-' +
              reference.alias +
              '-' +
              hash(file.path) +
              file.path.slice(file.path.lastIndexOf('.')),
          );
          await writeFile(input, bytes, { mode: 0o600, flag: 'wx' });
          content = new TextDecoder('utf-8', { fatal: true }).decode(
            await localTool(converter, [input], directory, 16777216, signal),
          );
        }
        if (total + Buffer.byteLength(content) > MATERIAL_TOTAL_BYTES)
          throw new MaterialFailure('MATERIALS_LIMIT', '转换后材料总量超过128MiB');
        total += Buffer.byteLength(content);
        if (!content.trim() || Buffer.byteLength(content) > 16777216)
          throw new MaterialFailure('MATERIALS_LIMIT', '资料为空或转换后超过16MiB');
        const documentId = reference.alias + '-' + hash(file.path).slice(0, 16);
        sources.push({
          kind: 'document',
          repository: '',
          commit: hash(bytes),
          documentId,
          path: file.path,
          sourceId: reference.sourceId,
          revision: reference.revision,
        });
        const documentTarget = join(
          directory,
          'materials',
          'documents',
          reference.alias,
          documentId + '.md',
        );
        await mkdir(dirname(documentTarget), { recursive: true, mode: 0o700 });
        await writeFile(documentTarget, content, { mode: 0o600, flag: 'wx' });
        segments.push(
          ...materialSegments('documents/' + reference.alias + '/' + documentId + '.md', content),
        );
        texts.push(
          JSON.stringify({
            document_id: documentId,
            path: file.path,
            sha256: hash(bytes),
            conversion: /\.(?:pdf|docx|xlsx|pptx)$/i.test(file.path)
              ? 'MarkItDown：不保证扫描图、复杂表格或ERD图片完整保真'
              : 'UTF-8原文',
          }),
        );
      }
    }
  }
  if (sources.length > 128)
    throw new MaterialFailure('MATERIALS_LIMIT', '来源文件指纹数量超过128项');
  if (!segments.length)
    throw new MaterialFailure(
      excluded.sensitive ? 'MATERIALS_UNSAFE' : 'MATERIALS_FAILED',
      '自动过滤后没有可分析文本',
    );
  onGenerate?.();
  const suspiciousPaths = await scanOriginalMaterials(
    directory,
    [...new Set(segments.map((part) => part.path))],
    signal,
  );
  if (suspiciousPaths.length) {
    const suspicious = new Set(suspiciousPaths);
    for (let index = segments.length - 1; index >= 0; index--)
      if (suspicious.has(segments[index]!.path)) segments.splice(index, 1);
    for (const path of suspiciousPaths) {
      exclude('sensitive');
      await rm(join(directory, 'materials', path), { force: true });
    }
    fileCount -= suspiciousPaths.length;
  }
  if (!segments.length) throw new MaterialFailure('MATERIALS_UNSAFE', '安全扫描后没有可分析文本');
  const coverage = { scannedFiles, includedFiles: fileCount, excluded, batchCount: 0 };
  const metadata = JSON.stringify({
    sources,
    selection: texts.map((text) => JSON.parse(text) as unknown),
    coverage,
  });
  if (Buffer.byteLength(metadata) > 131072)
    throw new MaterialFailure('MATERIALS_LIMIT', '来源清单超过128KiB');
  const batches = agentTools ? [] : await materialBatches(segments, metadata, directory, signal);
  coverage.batchCount = batches.length;
  await writeFile(
    join(directory, 'material-manifest.json'),
    JSON.stringify({
      sources,
      fileCount,
      coverage,
      excludedSensitiveFiles: suspiciousPaths,
      repomixVersion: '1.19.0',
      codeBinaryEvidenceNotRead: true,
    }),
    { mode: 0o600, flag: 'wx' },
  );
  return {
    sources,
    context: agentTools
      ? metadata
      : batches.length === 1
        ? batches[0]!
        : JSON.stringify({
            sources,
            coverage,
            materialBatches: batches.length,
            instruction: '必须逐批分析全部材料；本清单不包含源码正文。',
          }),
    batches,
    fileCount,
    coverage,
  };
}
/**
 * 将片段分组，逐批通过Repomix安全检查后生成完整原料；分组过大时二分，不遗漏任何片段。
 * @param segments 已固定提交或资料指纹的完整顺序片段
 * @param metadata 全部来源及过滤计数，仅含相对路径
 * @param directory 私有任务目录，不上传平台
 * @param signal 取消或租约失效信号
 * @returns 每批不超过512KiB，包含片段到原始行号的映射
 * @throws {MaterialFailure} 安全扫描失败、空材料或单片段连同元数据超限
 */
async function materialBatches(
  segments: MaterialSegment[],
  metadata: string,
  directory: string,
  signal: AbortSignal,
): Promise<string[]> {
  const batches: string[] = [];
  let serial = 0;
  /** @param group 一组有界文本片段 @returns 安全扫描并递归细分后写入批列表，最终删除临时打包副本 */
  async function append(group: MaterialSegment[]): Promise<void> {
    signal.throwIfAborted();
    const id = serial++;
    const root = join(directory, 'material-pack-' + id);
    const output = join(directory, 'repomix-' + id + '.xml');
    await mkdir(root, { mode: 0o700 });
    try {
      const expected: string[] = [];
      for (let index = 0; index < group.length; index++) {
        const path = 'segment-' + index + '.txt';
        expected.push(path);
        await writeFile(join(root, path), group[index]!.content, { mode: 0o600, flag: 'wx' });
      }
      // 安全检查只扫描受信清单中的中性文件名，不让仓库.ignore、.repomixignore改变分析范围。
      setLogLevel(-1);
      const config = mergeConfigs(
        directory,
        {},
        {
          output: {
            filePath: output,
            style: 'xml',
            git: { sortByChanges: false, includeDiffs: false, includeLogs: false },
          },
          input: { maxFileSize: 65536 },
          ignore: {
            useGitignore: false,
            useDotIgnore: false,
            useDefaultPatterns: false,
            customPatterns: [],
          },
          security: { enableSecurityCheck: true },
        },
      );
      const result = await pack(
        [root],
        config,
        undefined,
        { searchFiles: async () => ({ filePaths: expected, emptyDirPaths: [] }) },
        undefined,
        { signal },
      );
      signal.throwIfAborted();
      if (
        result.suspiciousFilesResults.length ||
        result.skippedFiles.length ||
        !samePaths(
          result.processedFiles.map((file) => file.path),
          expected,
        )
      )
        throw new MaterialFailure('MATERIALS_UNSAFE', 'Repomix材料安全扫描或完整性检查未通过');
      // Repomix会变换空行与缩进，因此模型接收JSON中的原始片段；行号始终映射到原文件而非聚合文本。
      const context =
        metadata +
        '\n原始材料片段（JSON字符串转义还原后保持原文；第N行映射startLine+N-1，跨段超长行仍为同一原始行）：\nC2K_SEGMENTS:' +
        JSON.stringify(group);
      if (Buffer.byteLength(context) > MATERIAL_BATCH_BYTES) {
        if (group.length === 1)
          throw new MaterialFailure('MATERIALS_LIMIT', '单个材料片段及来源清单超过批次预算');
        const middle = Math.ceil(group.length / 2);
        await append(group.slice(0, middle));
        await append(group.slice(middle));
      } else batches.push(context);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(output, { force: true });
    }
  }
  let group: MaterialSegment[] = [];
  let bytes = 0;
  for (const part of segments) {
    signal.throwIfAborted();
    const length = Buffer.byteLength(part.content);
    if (group.length && (group.length >= 128 || bytes + length > 262144)) {
      await append(group);
      group = [];
      bytes = 0;
    }
    group.push(part);
    bytes += length;
  }
  if (group.length) await append(group);
  return batches;
}

/**
 * 在分段前扫描完整原文，避免跨片段边界的敏感值绕过检测；不向模型或平台发送扫描原文。
 * @param directory 已完成固定提交与资料身份检查的任务私有目录
 * @param expected 本次固定提交和资料身份产生的材料相对路径，不接受仓库提供的忽略配置
 * @param signal 取消或租约失效信号
 * @returns 安全扫描发现的敏感材料相对路径；调用者须整文件排除并记录，不接受原始命中正文
 * @throws {MaterialFailure} 原文含敏感值或有文件被打包器跳过
 */
async function scanOriginalMaterials(
  directory: string,
  expected: string[],
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted();
  const output = join(directory, 'material-security.xml');
  try {
    setLogLevel(-1);
    const config = mergeConfigs(
      directory,
      {},
      {
        output: {
          filePath: output,
          style: 'xml',
          git: { sortByChanges: false, includeDiffs: false, includeLogs: false },
        },
        input: { maxFileSize: 16777216 },
        ignore: {
          useGitignore: false,
          useDotIgnore: false,
          useDefaultPatterns: false,
          customPatterns: [],
        },
        security: { enableSecurityCheck: true },
      },
    );
    const result = await pack(
      [join(directory, 'materials')],
      config,
      undefined,
      { searchFiles: async () => ({ filePaths: expected, emptyDirPaths: [] }) },
      undefined,
      { signal },
    );
    signal.throwIfAborted();
    if (result.skippedFiles.length)
      throw new MaterialFailure('MATERIALS_UNSAFE', 'Repomix完整原文扫描存在跳过文件');
    const suspicious = result.suspiciousFilesResults.map((file) => file.filePath);
    validateMaterialScan(
      result.processedFiles.map((file) => file.path),
      expected,
      suspicious,
    );
    return suspicious;
  } finally {
    await rm(output, { force: true });
  }
}

/** @param actual 打包器实际处理路径 @param expected 受信材料清单 @returns 两个集合完全相同且无重复；缺漏、增加或重复都拒绝 */
function samePaths(actual: string[], expected: string[]): boolean {
  const left = new Set(actual);
  const right = new Set(expected);
  return (
    left.size === actual.length &&
    right.size === expected.length &&
    left.size === right.size &&
    expected.every((path) => left.has(path))
  );
}

/**
 * 验证原文安全扫描覆盖集合；只有明确标为敏感的文件可以排除，其他漏读或增加均失败。
 * @param processed 安全扫描完成并处理的相对路径
 * @param expected 设备从固定Git提交和资料许可生成的受信路径
 * @param suspicious 安全扫描器报告的敏感文件路径，不含命中正文
 * @returns 清单完全匹配，否则拒绝构建任何模型材料
 * @throws {MaterialFailure} 重复、未知敏感路径、额外或无说明漏读
 */
export function validateMaterialScan(
  processed: string[],
  expected: string[],
  suspicious: string[],
): void {
  const known = new Set(expected);
  const rejected = new Set(suspicious);
  if (
    known.size !== expected.length ||
    rejected.size !== suspicious.length ||
    suspicious.some((path) => !known.has(path)) ||
    !samePaths(
      processed,
      expected.filter((path) => !rejected.has(path)),
    )
  )
    throw new MaterialFailure('MATERIALS_UNSAFE', 'Repomix完整原文扫描存在未解释的材料缺漏');
}
