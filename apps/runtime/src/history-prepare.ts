/** 历史Skill知识迁移工具；仅处理显式本地仓库的五类资产，保留原包，降级审核状态，不修造来源或业务证据。 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep, parse } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assetFiles, parseAsset } from '@code2knowledge/kernel';
import { stringify } from 'yaml';
import yazl from 'yazl';
import { readSkillBundle, SkillContractFailure } from './skill-adapter.js';
import type { ValidationLocation } from './validation-locations.js';
/** 一个知识根的迁移回执；不代表业务审核或发布通过。 */
export interface HistoryResult {
  /** 相对仓库的知识目录。 */
  directory: string;
  /** 独立输出子目录，使用序号避免业务名称冲突。 */
  output: string;
  /** 原始ZIP字节摘要，用于追溯，不用于鉴权。 */
  originalSha256: string;
  /** 迁移ZIP字节摘要；未完成迁移时为空。 */
  migratedSha256: string;
  /** 被恢复待审核的节点数，不含未改动节点。 */
  resetReviews: number;
  /** 是否通过平台完整包校验；通过也仍需平台来源映射与审核。 */
  importable: boolean;
  /** 固定脱敏的契约位置，其他错误为空，不保存正文或异常原文。 */
  diagnostics: ValidationLocation[];
  /** 未通过时的固定原因分类；通过时为空。 */
  failure: string;
}
/** @param bytes 原始文件字节 @returns SHA256十六进制摘要 */
function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
/** @param value 可解析的资产节点，允许空值 @param visited 本次递归已访问对象 @returns 恢复待审核的节点数量 @throws {Error} 循环别名拒绝，不改变代码核验状态 */
function resetReviews(value: unknown, visited = new WeakSet<object>()): number {
  if (!value || typeof value !== 'object') return 0;
  if (visited.has(value)) throw new Error('历史资产包含循环别名，需人工检查');
  visited.add(value);
  let count = 0;
  const record = value as Record<string, unknown>;
  if (record.review_status === 'confirmed' || record.review_status === 'rejected') {
    record.review_status = 'pending';
    delete record.review;
    count++;
  }
  for (const item of Object.values(value)) count += resetReviews(item, visited);
  visited.delete(value);
  return count;
}
/** 历史迁移归档条目，保留包内路径与原始字节，不保存本机路径。 */
interface HistoryArchiveEntry {
  /** 五类知识目录下的相对路径。 */
  path: string;
  /** 完整文件原始字节。 */
  bytes: Buffer;
}
/** @param entries 五类知识文件及不可变字节 @returns 固定排序与时间的ZIP字节 @throws {Error} ZIP编码失败 */
async function archive(entries: HistoryArchiveEntry[]): Promise<Buffer> {
  const zip = new yazl.ZipFile();
  const chunks: Buffer[] = [];
  const complete = new Promise<Buffer>((accept, reject) => {
    zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on('error', reject);
    zip.outputStream.on('end', () => accept(Buffer.concat(chunks)));
    zip.on('error', reject);
  });
  for (const entry of entries)
    zip.addBuffer(entry.bytes, entry.path, { mtime: new Date('2000-01-01T00:00:00Z') });
  zip.end();
  return complete;
}
/** @param input 用户授权的仓库绝对目录，不读取Git认证 @param output 新的仓库外绝对目录，不允许覆盖 @returns 每个知识根的回执，失败根不会阻断其余根 @throws {Error} 路径、链接或输出目录不安全；不自动提交或推送 */
export async function prepareHistory(input: string, output: string): Promise<HistoryResult[]> {
  if (!isAbsolute(input) || !isAbsolute(output)) throw new Error('输入和输出必须为绝对目录');
  const root = resolve(input);
  const target = resolve(output);
  if (target === root || target.startsWith(root + sep) || root.startsWith(target + sep))
    throw new Error('输出必须与原仓库目录隔离');
  // 逐级检查祖先，禁止通过目录链接读取或写出授权目录之外。
  for (const path of [root, target]) {
    let current: string = parse(path).root;
    for (const part of relative(current, path).split(sep).filter(Boolean)) {
      current = join(current, part);
      try {
        if ((await lstat(current)).isSymbolicLink()) throw new Error('目录链接不可迁移');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
  const roots: string[] = [];
  /** @param path 当前普通目录 @returns 收集知识根；Git元数据不读取，知识根内不再次发现子根 @throws {Error} 任意目录链接拒绝 */
  async function discover(path: string): Promise<void> {
    const entries = await readdir(path, { withFileTypes: true });
    if (entries.some((entry) => entry.name === 'ontology' && entry.isDirectory())) {
      roots.push(path);
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      if (entry.isSymbolicLink()) throw new Error('知识仓库包含链接，需人工检查');
      if (entry.isDirectory()) await discover(join(path, entry.name));
    }
  }
  await discover(root);
  await mkdir(target, { mode: 0o700 });
  const results: HistoryResult[] = [];
  for (const [index, directory] of roots.sort().entries()) {
    const folder = String(index + 1).padStart(3, '0');
    const destination = join(target, folder);
    await mkdir(destination, { mode: 0o700 });
    const result: HistoryResult = {
      directory: relative(root, directory),
      output: folder,
      originalSha256: '',
      migratedSha256: '',
      resetReviews: 0,
      importable: false,
      diagnostics: [],
      failure: '',
    };
    try {
      const original = [];
      let total = 0;
      const paths = await assetFiles(directory);
      if (paths.length > 256) throw new Error('资产数量超出接收契约');
      for (const path of paths) {
        if (!/\.(?:md|ya?ml)$/i.test(path)) throw new Error('存在不支持的资产类型');
        const file = join(directory, path);
        const info = await lstat(file);
        if (!info.isFile() || info.size > 4194304) throw new Error('资产超出接收契约');
        const bytes = await readFile(file);
        total += bytes.length;
        if (bytes.length > 4194304 || total > 8388608) throw new Error('资产超出接收契约');
        original.push({ path, bytes });
      }
      const originalZip = await archive(original);
      result.originalSha256 = digest(originalZip);
      await writeFile(join(destination, 'original.zip'), originalZip, { mode: 0o600, flag: 'wx' });
      const migrated = original.map((entry) => {
        const content = new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes);
        const asset = parseAsset(entry.path, content);
        const count = resetReviews(asset.value);
        result.resetReviews += count;
        if (!count) return entry;
        const next = /\.md$/i.test(entry.path)
          ? `---\n${stringify(asset.meta)}---\n${asset.body ?? ''}`
          : stringify(asset.value);
        return { path: entry.path, bytes: Buffer.from(next) };
      });
      const migratedZip = await archive(migrated);
      result.migratedSha256 = digest(migratedZip);
      const pending = join(destination, 'migration.zip');
      await writeFile(pending, migratedZip, { mode: 0o600, flag: 'wx' });
      await readSkillBundle(pending);
      result.importable = true;
      await writeFile(join(destination, 'import.zip'), migratedZip, { mode: 0o600, flag: 'wx' });
    } catch (error) {
      result.failure =
        error instanceof SkillContractFailure ? 'CONTRACT_INVALID' : 'ASSET_OR_BUDGET_INVALID';
      if (error instanceof SkillContractFailure) result.diagnostics = error.locations;
      // 校验错误可能包含业务正文；回执只保留失败状态，原始与迁移包供授权人员本地诊断。
      result.importable = false;
    }
    results.push(result);
  }
  await writeFile(
    join(target, 'report.json'),
    JSON.stringify(
      {
        version: 1,
        policy: 'RESET_HISTORICAL_REVIEWS_TO_PENDING',
        results,
      },
      null,
      2,
    ),
    { mode: 0o600, flag: 'wx' },
  );
  return results;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 4) throw new Error('参数错误');
    const results = await prepareHistory(process.argv[2]!, process.argv[3]!);
    process.stdout.write(
      JSON.stringify({
        roots: results.length,
        importable: results.filter((r) => r.importable).length,
      }) + '\n',
    );
  } catch {
    process.stderr.write('迁移未完成，请检查绝对路径、目录链接、权限及输出目录是否已存在。\n');
    process.exitCode = 1;
  }
}
