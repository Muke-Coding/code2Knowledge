/** Web生产包预算门禁；按Vite清单遍历实际静态依赖，分别度量单块、首次JS和全部JS，禁止用拆包掩盖加载量增长。 */
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, process.argv[2] ?? 'apps/web/dist');
const manifest = JSON.parse(readFileSync(join(output, '.vite/manifest.json'), 'utf8'));
const budget = JSON.parse(
  readFileSync(new URL('../verification/web-bundle-budget.json', import.meta.url), 'utf8'),
);
const initial = new Set();
/** @param chunk Vite输出条目，不含动态路由的隐式预加载 @returns 将静态依赖闭包计入一次，循环导入不会重复统计 @throws {Error} 引用缺失时阻断，不把损坏构建当成小包 */
function visit(chunk) {
  if (!chunk || typeof chunk.file !== 'string') throw new Error('构建清单依赖缺失');
  if (initial.has(chunk.file)) return;
  initial.add(chunk.file);
  for (const dependency of chunk.imports ?? []) visit(manifest[dependency]);
}
const entries = Object.values(manifest).filter((chunk) => chunk.isEntry);
if (entries.length !== 1) throw new Error('Web预算要求唯一应用入口');
visit(entries[0]);
/** @param file 清单或assets内相对JS路径，不接受越界路径 @returns UTF8原样字节及单文件gzip字节；不等价于网络时延或CWV */
function measure(file) {
  const path = resolve(output, file);
  if (relative(output, path).startsWith('..')) throw new Error('构建资产路径越界');
  const content = readFileSync(path);
  return { file, bytes: content.length, gzipBytes: gzipSync(content).length };
}
const files = readdirSync(join(output, 'assets'))
  .filter((file) => file.endsWith('.js'))
  .map((file) => measure('assets/' + file));
if (files.length === 0) throw new Error('构建缺少JS资产');
const first = [...initial].filter((file) => file.endsWith('.js')).map(measure);
const result = {
  largestChunkBytes: Math.max(...files.map((file) => file.bytes)),
  initialJsBytes: first.reduce((sum, file) => sum + file.bytes, 0),
  initialGzipBytes: first.reduce((sum, file) => sum + file.gzipBytes, 0),
  totalGzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
  initialFiles: first,
};
mkdirSync(join(root, '.local'), { recursive: true });
writeFileSync(join(root, '.local/web-bundle-size.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
for (const [metric, maximum] of Object.entries(budget)) {
  if (!Number.isFinite(result[metric]) || result[metric] > maximum)
    throw new Error(`Web包体超出预算：${metric}`);
}
