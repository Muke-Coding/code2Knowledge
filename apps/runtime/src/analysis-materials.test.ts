/** 多仓库与资料材料实测；只用合成Git/PRD/ERD，真实Repomix内核，不连接模型或远端。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { saveDevice } from './store.js';
import { bindSource } from './source-bindings.js';
import { bindDocuments, documentBinding, unbindDocuments } from './document-bindings.js';
import { buildMaterials, validateMaterialScan } from './analysis-materials.js';
import { materialSegments, type MaterialSegment } from './material-policy.js';
import type { AnalysisSource } from '@c2k/contracts';
/** @param run 合成场景 @returns 测试后清理全部代码和设备目录；失败也回收 */
async function fixture(
  run: (home: string, sources: AnalysisSource[], root: string) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'c2k-analysis-material-'));
  const home = join(root, 'device');
  try {
    saveDevice(home, {
      id: '11111111-1111-1111-1111-111111111111',
      server: 'http://127.0.0.1:18080',
      token: 'T'.repeat(43),
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const sources: AnalysisSource[] = [];
    for (const index of [2, 3]) {
      const repo = join(root, 'repo' + index);
      mkdirSync(repo);
      execFileSync('git', ['init', '-q', '-b', 'main', repo]);
      writeFileSync(
        join(repo, 'service.ts'),
        `/** 合成业务服务${index}，不含客户规则。 */\nexport const sample = ${index};`,
      );
      execFileSync('git', ['-C', repo, 'add', '.']);
      execFileSync('git', [
        '-C',
        repo,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        '合成初始提交',
      ]);
      const sourceId =
        String(index).repeat(8) +
        '-' +
        String(index).repeat(4) +
        '-' +
        String(index).repeat(4) +
        '-' +
        String(index).repeat(4) +
        '-' +
        String(index).repeat(12);
      bindSource(home, sourceId, 1, repo);
      sources.push({
        sourceId,
        revision: 1,
        alias: 'service-' + index,
        kind: 'REPOSITORY',
        branch: 'main',
        locator: '',
        directorySelectionId: '',
        paths: [],
      });
    }
    const docs = join(root, 'docs');
    mkdirSync(docs);
    mkdirSync(join(docs, 'spec'));
    writeFileSync(join(docs, 'spec/PRD.md'), '# 合成需求\n只用于能力验收。');
    writeFileSync(join(docs, 'spec/ERD.md'), '# 合成ERD\n引用两个合成系统，不代表真实业务。');
    const sourceId = '44444444-4444-4444-4444-444444444444';
    bindDocuments(home, sourceId, 1, docs);
    sources.push({
      sourceId,
      revision: 1,
      alias: 'design',
      kind: 'DOCUMENT',
      branch: '',
      locator: 'spec',
      directorySelectionId: '',
      paths: [],
    });
    await run(home, sources, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await test('两个仓库锁定commit并纳入PRD/ERD原文，工作区未提交内容不进入Repomix', async () => {
  await fixture(async (home, sources, root) => {
    writeFileSync(join(root, 'repo2/service.ts'), '未提交秘密标记不得出现');
    const directory = join(root, 'job');
    mkdirSync(directory, { mode: 0o700 });
    const value = await buildMaterials(home, sources, directory, new AbortController().signal);
    assert.equal(value.sources.filter((source) => source.kind === 'code').length, 2);
    assert.equal(value.sources.filter((source) => source.kind === 'document').length, 2);
    assert.match(value.context, /合成需求/);
    assert.match(value.context, /合成ERD/);
    assert.match(value.context, /code\/service-2\/service.ts/);
    assert.equal(value.context.includes('未提交秘密标记'), false);
    assert.equal(value.context.includes(root), false);
  });
});
await test('资料目录选择UUID自动绑定后纳入整个所选目录，不要求命令行资料绑定', async () => {
  await fixture(async (home, sources, root) => {
    const selected = '66666666-6666-6666-6666-666666666666';
    bindDocuments(home, selected, 1, join(root, 'docs'));
    const document = sources.find((source) => source.kind === 'DOCUMENT')!;
    document.directorySelectionId = selected;
    document.locator = '';
    const directory = join(root, 'selection-job');
    mkdirSync(directory, { mode: 0o700 });
    const value = await buildMaterials(home, sources, directory, new AbortController().signal);
    assert.match(value.context, /合成需求/);
    assert.match(value.context, /合成ERD/);
    assert.equal(JSON.stringify(value.sources).includes(root), false);
  });
});
await test('资料文件替换/链接或来源版本变化不能扩大已许可材料读取范围', async () => {
  await fixture(async (home, sources, root) => {
    const original = join(root, 'docs/spec/PRD.md');
    renameSync(original, original + '.old');
    writeFileSync(original, '替换后的未获许可文件');
    const directory = join(root, 'job');
    mkdirSync(directory, { mode: 0o700 });
    await assert.rejects(buildMaterials(home, sources, directory, new AbortController().signal));
  });
  await fixture(async (home, sources, root) => {
    sources[0]!.revision = 2;
    const directory = join(root, 'job');
    mkdirSync(directory, { mode: 0o700 });
    await assert.rejects(buildMaterials(home, sources, directory, new AbortController().signal));
  });
  await fixture(async (_home, _sources, root) => {
    symlinkSync(join(root, 'repo2/service.ts'), join(root, 'docs/spec/link.md'));
    assert.throws(() =>
      bindDocuments(
        join(root, 'device'),
        '44444444-4444-4444-4444-444444444444',
        1,
        join(root, 'docs'),
      ),
    );
  });
});

await test('超过8KiB的合法资料许可清单可重复读取和撤销，不放宽设备凭证文件预算', async () => {
  await fixture(async (home, _sources, root) => {
    const docs = join(root, 'many-docs');
    mkdirSync(docs);
    for (let index = 0; index < 100; index++)
      writeFileSync(
        join(docs, 'long-document-name-' + String(index).padStart(3, '0') + '.md'),
        '合成资料',
      );
    const sourceId = '55555555-5555-5555-5555-555555555555';
    bindDocuments(home, sourceId, 0, docs);
    assert.equal(documentBinding(home, sourceId)?.files.length, 100);
    bindDocuments(home, sourceId, 1, docs);
    assert.equal(documentBinding(home, sourceId)?.revision, 1);
    unbindDocuments(home, sourceId);
    assert.equal(documentBinding(home, sourceId), null);
  });
});

await test('大仓库完整枚举后按明确路径选材，未选的大目录不静默截断，错误路径拒绝', async () => {
  await fixture(async (home, sources, root) => {
    const repo = join(root, 'repo2');
    mkdirSync(join(repo, 'unrelated'));
    for (let index = 0; index < 520; index++)
      writeFileSync(join(repo, 'unrelated', `${index}.txt`), '未选择业务范围');
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      '合成大目录',
    ]);
    sources[0]!.paths = ['service.ts'];
    const directory = join(root, 'scoped-job');
    mkdirSync(directory, { mode: 0o700 });
    const value = await buildMaterials(home, sources, directory, new AbortController().signal);
    assert.equal(value.context.includes('未选择业务范围'), false);
    assert.match(value.context, /service\.ts/);
    const update = join(root, 'update-job');
    mkdirSync(update, { mode: 0o700 });
    sources[0]!.paths = ['service.ts', 'retired.ts'];
    const updated = await buildMaterials(
      home,
      [sources[0]!],
      update,
      new AbortController().signal,
      undefined,
      undefined,
      undefined,
      true,
      [{ kind: 'D', path: 'service-2/retired.ts' }],
    );
    assert.equal(updated.fileCount, 1);
    sources[0]!.paths = ['missing/path'];
    const invalid = join(root, 'invalid-job');
    mkdirSync(invalid, { mode: 0o700 });
    await assert.rejects(buildMaterials(home, sources, invalid, new AbortController().signal));
  });
});

await test('整仓超过512项且原文超过4MiB时自动分批，过滤工程产物并完整保留业务文本', async () => {
  await fixture(async (home, sources, root) => {
    const repo = join(root, 'repo2');
    mkdirSync(join(repo, 'business'));
    mkdirSync(join(repo, 'dist'));
    mkdirSync(join(repo, 'node_modules'));
    mkdirSync(join(repo, 'assets'));
    const body =
      '// 合成业务材料用于批次验收\n' + 'export const syntheticValue = "无客户数据";\n'.repeat(260);
    for (let index = 0; index < 530; index++)
      writeFileSync(
        join(repo, 'business', 'flow-' + index + '.ts'),
        '// FILE_' + index + '\n' + body,
      );
    writeFileSync(join(repo, 'dist', 'bundle.js'), 'BUILD_SHOULD_NOT_ENTER');
    writeFileSync(join(repo, 'node_modules', 'module.js'), 'DEPENDENCY_SHOULD_NOT_ENTER');
    writeFileSync(join(repo, 'pnpm-lock.yaml'), 'LOCK_SHOULD_NOT_ENTER');
    writeFileSync(join(repo, '.env'), 'SENSITIVE_SHOULD_NOT_ENTER');
    writeFileSync(join(repo, 'assets', 'icon.png'), Buffer.from([0, 1, 2]));
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      '合成整仓批次',
    ]);
    const directory = join(root, 'batch-job');
    mkdirSync(directory, { mode: 0o700 });
    const value = await buildMaterials(home, sources, directory, new AbortController().signal);
    assert.ok(value.batches && value.batches.length > 1);
    assert.ok(value.batches.every((batch) => Buffer.byteLength(batch) <= 524288));
    assert.equal(value.fileCount, 534);
    const combined = value.batches.join('\n');
    for (let index = 0; index < 530; index++)
      assert.ok(combined.includes('FILE_' + index + '\\n'), '未遗漏文件' + index);
    for (const marker of [
      'BUILD_SHOULD_NOT_ENTER',
      'DEPENDENCY_SHOULD_NOT_ENTER',
      'LOCK_SHOULD_NOT_ENTER',
      'SENSITIVE_SHOULD_NOT_ENTER',
    ])
      assert.equal(combined.includes(marker), false);
    assert.equal(value.coverage?.excluded.build, 1);
    assert.equal(value.coverage?.excluded.dependency, 1);
    assert.equal(value.coverage?.excluded.lockfile, 1);
    assert.equal(value.coverage?.excluded.sensitive, 1);
    assert.equal(value.coverage?.excluded.media, 1);
    assert.equal(value.context.includes('FILE_0'), false);
    assert.match(value.context, /必须逐批分析全部材料/);
    assert.ok(
      value.batches.every(
        (batch) =>
          batch.includes('service-2') &&
          batch.includes('service-3') &&
          batch.includes('document_id'),
      ),
    );
  });
});

await test('取消任务立即停止材料扫描，明确路径不存在不能退回整仓分析', async () => {
  await fixture(async (home, sources, root) => {
    const directory = join(root, 'cancelled-job');
    mkdirSync(directory, { mode: 0o700 });
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(buildMaterials(home, sources, directory, controller.signal), {
      name: 'AbortError',
    });
    sources[0]!.paths = ['does-not-exist'];
    const missing = join(root, 'missing-job');
    mkdirSync(missing, { mode: 0o700 });
    await assert.rejects(
      buildMaterials(home, sources, missing, new AbortController().signal),
      /指定路径不存在/,
    );
  });
});

await test('大文本及超长Unicode行按UTF-8边界分段，连接后原文和原始行号均保持', () => {
  const content = '首行\n' + '合成字符'.repeat(30000) + '\n末行';
  const parts = materialSegments('code/sample/service.ts', content);
  assert.ok(parts.length > 1);
  assert.equal(parts.map((part) => part.content).join(''), content);
  assert.ok(parts.every((part) => Buffer.byteLength(part.content) <= 32768));
  assert.equal(parts[0]?.startLine, 1);
  assert.equal(parts[1]?.startLine, 2);
  assert.equal(parts.at(-1)?.endLine, 3);
});

await test('仓库忽略配置不能改变受信材料范围，原始空行缩进及片段ID保持', async () => {
  await fixture(async (home, sources, root) => {
    const repo = join(root, 'repo2');
    const original = '\n\n   // 验证原始第三行\n\texport const line = 3;\n';
    writeFileSync(join(repo, '.ignore'), '*\n');
    writeFileSync(join(repo, '.repomixignore'), '*\n');
    writeFileSync(join(repo, 'service.ts'), original);
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      '合成忽略文件边界',
    ]);
    const directory = join(root, 'ignore-job');
    mkdirSync(directory, { mode: 0o700 });
    const result = await buildMaterials(home, sources, directory, new AbortController().signal);
    const parts = result.batches!.flatMap(
      (batch) => JSON.parse(batch.split('\nC2K_SEGMENTS:')[1]!) as MaterialSegment[],
    );
    assert.equal(
      parts.find((part) => part.path === 'code/service-2/service.ts')?.content,
      original,
    );
    assert.ok(parts.some((part) => part.path.endsWith('/.ignore')));
    assert.ok(parts.some((part) => part.path.endsWith('/.repomixignore')));
    assert.equal(new Set(parts.map((part) => part.id)).size, parts.length);
  });
});

await test('扫描敏感文件只整文件排除，安全业务材料保留且无安全文本时失败', async () => {
  await fixture(async (home, sources, root) => {
    const repo = join(root, 'repo2');
    const secretFixture = 'ghp_' + 'A1b2C3d4'.repeat(4) + 'XyZ0';
    writeFileSync(join(repo, 'unsafe.ts'), 'export const fixture = "' + secretFixture + '";');
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      '合成安全扫描排除',
    ]);
    const directory = join(root, 'sensitive-job');
    mkdirSync(directory, { mode: 0o700 });
    const result = await buildMaterials(home, sources, directory, new AbortController().signal);
    assert.equal(result.coverage?.excluded.sensitive, 1);
    assert.equal(result.batches!.join('').includes(secretFixture), false);
    assert.match(result.batches!.join(''), /service-2/);
    const empty = join(root, 'unsafe-only-job');
    mkdirSync(empty, { mode: 0o700 });
    await assert.rejects(
      buildMaterials(
        home,
        [{ ...sources[0]!, paths: ['unsafe.ts'] }],
        empty,
        new AbortController().signal,
      ),
      (error: unknown) =>
        error instanceof Error && 'code' in error && error.code === 'MATERIALS_UNSAFE',
    );
  });
});

await test('安全扫描只有声明为敏感的文件允许缺席，意外漏读或未知路径必须失败', () => {
  assert.doesNotThrow(() =>
    validateMaterialScan(['safe.ts'], ['safe.ts', 'unsafe.ts'], ['unsafe.ts']),
  );
  assert.throws(() => validateMaterialScan([], ['safe.ts'], []), /未解释/);
  assert.throws(() => validateMaterialScan(['safe.ts'], ['safe.ts'], ['unknown.ts']), /未解释/);
  assert.throws(() => validateMaterialScan(['safe.ts', 'extra.ts'], ['safe.ts'], []), /未解释/);
});
