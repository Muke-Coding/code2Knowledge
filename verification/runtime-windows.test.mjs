/** Windows ZIP和junction清单验收；验证分发结构与恶意路径拒绝，不执行Windows二进制。 */
import ts from 'typescript';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const { bootstrap } = createRequire(import.meta.url)('../scripts/runtime-windows-bootstrap.cjs');
/** 验证ZIP无软链、内置对应官方Node和许可证，摘要匹配且清单只引用包内目录。 */
test('Windows双架构ZIP结构、摘要与全部junction依赖可独立恢复', () => {
  const release = JSON.parse(readFileSync('scripts/runtime-node-release.json', 'utf8'));
  for (const target of Object.keys(release.windowsAssets)) {
    const archive = resolve(`apps/web/public/downloads/c2k-runtime-${target}.zip`);
    const root = mkdtempSync(join(tmpdir(), 'c2k-windows-zip-'));
    try {
      const checksum = readFileSync(
        `apps/web/public/downloads/c2k-runtime-${target}.sha256`,
        'utf8',
      ).split(' ')[0];
      assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'), checksum);
      const entries = execFileSync('unzip', ['-Z1', archive], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
      assert(!/@openai\/codex[^\n]*\/vendor\//.test(entries));
      assert(!/claude-agent-sdk-(darwin|linux|win32)-[^\n]*\/claude(?:\.exe)?\n/.test(entries));
      assert(entries.includes('runtime/dist/codex-acp-entry.js'));
      assert(entries.includes('runtime/dist/claude-acp-entry.js'));
      execFileSync('unzip', ['-q', archive, '-d', root]);
      const runtime = join(root, 'runtime');
      const node = JSON.parse(readFileSync(join(runtime, 'node/release.json'), 'utf8'));
      assert.equal(node.target, target);
      assert.equal(node.upstreamSha256, release.windowsAssets[target]);
      assert.equal(readFileSync(join(runtime, 'node/node.exe')).subarray(0, 2).toString(), 'MZ');
      assert(readFileSync(join(runtime, 'node/LICENSE')).length > 100);
      bootstrap(runtime);
      bootstrap(runtime);
      const result = execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "await import('@code2knowledge/kernel'); await import('@c2k/contracts'); await import('repomix'); console.log('ok')",
        ],
        { cwd: runtime, encoding: 'utf8' },
      );
      assert.equal(result.trim(), 'ok');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
/** 验证清单不能在包外创建连接，也不能覆盖现有目录或跟随被替换的父目录。 */
test('junction清单拒绝路径穿越、文件目标和外部父链接', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-junction-'));
  try {
    mkdirSync(join(root, 'node_modules'));
    mkdirSync(join(root, 'actual'));
    for (const record of [
      { link: '../escape', target: 'actual' },
      { link: 'node_modules/pkg', target: '../outside' },
      { link: 'node_modules/pkg', target: 'C:/outside' },
    ]) {
      writeFileSync(join(root, 'runtime-links.json'), JSON.stringify([record]));
      assert.throws(() => bootstrap(root));
    }
    const outside = mkdtempSync(join(tmpdir(), 'c2k-junction-outside-'));
    try {
      symlinkSync(outside, join(root, 'node_modules/replaced'));
      writeFileSync(
        join(root, 'runtime-links.json'),
        JSON.stringify([{ link: 'node_modules/replaced/pkg', target: 'actual' }]),
      );
      assert.throws(() => bootstrap(root));
      assert.equal(realpathSync(join(root, 'node_modules/replaced')), realpathSync(outside));
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 页面在脚本下载前拒绝内网明文HTTP与伪装origin，避免安装器内部校验过晚。 */
test('安装命令仅允许HTTPS和数字回环HTTP', async () => {
  const source = readFileSync('apps/web/src/runtime-install.ts', 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext },
  }).outputText;
  const { runtimeInstallAllowed } = await import(
    'data:text/javascript;base64,' + Buffer.from(javascript).toString('base64')
  );
  for (const origin of [
    'https://enterprise.example.test',
    'http://127.0.0.1:15173',
    'http://[::1]:15173',
  ])
    assert.equal(runtimeInstallAllowed(origin), true);
  for (const origin of [
    'http://192.168.1.2',
    'http://localhost:15173',
    'https://user:password@example.test',
    'https://example.test/path',
    'https://example.test?x=1',
    'file:///tmp',
  ])
    assert.equal(runtimeInstallAllowed(origin), false);
});
