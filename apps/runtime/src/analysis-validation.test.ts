/** 模型校验修复与本机诊断隔离测试；只使用合成CLI，验证重试不绕过契约且诊断不包含正文。 */
import { claudeSdkFixture } from './claude-sdk-fixture.test.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  writeFileSync as originalWriteFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  statSync,
  mkdirSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { invokeValidatedAgent, ValidationProblem } from './analysis-validation.js';
import { retainValidationDiagnostics } from './analysis-diagnostics.js';
import type { AgentProfile } from './agent-profile.js';
/** @param file 合成测试文件路径 @param data 建数正文或CLI源码 @param options 本人权限等写入选项 @returns 仅包装合成可执行脚本，普通建数原样写入 */
function writeFileSync(
  file: Parameters<typeof originalWriteFileSync>[0],
  data: Parameters<typeof originalWriteFileSync>[1],
  options?: Parameters<typeof originalWriteFileSync>[2],
): void {
  originalWriteFileSync(file, typeof data === 'string' ? claudeSdkFixture(data) : data, options);
}
/** @param run 合成修复场景 @returns 独立私有目录和CLI身份，结束时清理全部材料与合成凭证 */
async function fixture(run: (root: string, profile: AgentProfile) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'c2k-validation-'));
  try {
    const executable = join(root, 'claude');
    const secretFile = join(root, 'key');
    writeFileSync(secretFile, 'synthetic-only', { mode: 0o600 });
    writeFileSync(
      executable,
      `#!${process.execPath}\nlet p='';process.stdin.on('data',x=>p+=x);process.stdin.on('end',()=>{require('node:fs').appendFileSync(${JSON.stringify(join(root, 'calls'))},JSON.stringify(p)+'\\n');console.log(JSON.stringify({subtype:'success',structured_output:{files:[{path:'answer',content:p.includes('C2K_VALIDATION_REPAIR')?'repaired':'private-model-output'}]}}))});`,
      { mode: 0o700 },
    );
    await run(root, {
      executable,
      version: '2.1.270',
      endpoint: 'http://127.0.0.1:1',
      model: 'synthetic-only',
      secretFile,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await test('具体问题反馈同一模型后成功，诊断仅固定阶段和问题码；结束后安全保留', async () => {
  await fixture(async (root, profile) => {
    const result = await invokeValidatedAgent(
      profile,
      'original-private-material',
      root,
      {},
      new AbortController().signal,
      'BATCH',
      (files) => {
        if (files[0]?.content !== 'repaired')
          throw new ValidationProblem('COVERAGE_ITEMS', '覆盖清单必须包含每个原始片段ID且无重复');
        return files[0].content;
      },
    );
    assert.equal(result, 'repaired');
    const calls = readFileSync(join(root, 'calls'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((prompt) => prompt.startsWith('original-private-material')));
    assert.match(calls[1]!, /覆盖清单必须包含每个原始片段ID且无重复/);
    const trace = readFileSync(join(root, 'analysis-validation.json'), 'utf8');
    assert.equal(trace.includes('private'), false);
    assert.deepEqual(JSON.parse(trace), [{ stage: 'BATCH', attempt: 1, issue: 'COVERAGE_ITEMS' }]);
    const home = join(root, 'device');
    mkdirSync(home, { mode: 0o700 });
    retainValidationDiagnostics(home, root, 'a'.repeat(36));
    const names = readdirSync(join(home, 'diagnostics'));
    assert.equal(names.length, 1);
    const record = readFileSync(join(home, 'diagnostics', names[0]!), 'utf8');
    assert.equal(record.includes('original-private-material'), false);
    if (process.platform !== 'win32')
      assert.equal(statSync(join(home, 'diagnostics', names[0]!)).mode & 0o777, 0o600);
  });
});
await test('连续问题且产物无进展时阻断，取消不会再调用模型；恶意诊断字段不进入保留目录', async () => {
  await fixture(async (root, profile) => {
    await assert.rejects(
      invokeValidatedAgent(
        profile,
        'original',
        root,
        {},
        new AbortController().signal,
        'FINAL',
        () => {
          throw new ValidationProblem('EVIDENCE_RANGE', '原文件仅10行');
        },
      ),
      /ASSET_VALIDATION_FAILED/,
    );
    assert.equal(readFileSync(join(root, 'calls'), 'utf8').trim().split('\n').length, 2);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      invokeValidatedAgent(profile, 'never', root, {}, controller.signal, 'FINAL', () => 'invalid'),
    );
    assert.equal(readFileSync(join(root, 'calls'), 'utf8').trim().split('\n').length, 2);
    writeFileSync(
      join(root, 'analysis-validation.json'),
      JSON.stringify([
        { stage: 'FINAL', attempt: 3, issue: 'CONTRACT', raw: 'secret-never-store' },
      ]),
      { mode: 0o600 },
    );
    const home = join(root, 'device');
    mkdirSync(home, { mode: 0o700 });
    retainValidationDiagnostics(home, root, 'b'.repeat(36));
    assert.equal(existsSync(join(home, 'diagnostics')), false);
  });
});

await test('成功CLI的非法封套可修复，诊断写失败不阻断；取消发生在校验中则不再重试', async () => {
  await fixture(async (root, profile) => {
    const executable = profile.executable;
    const script = readFileSync(executable, 'utf8').replace(
      "files:[{path:'answer',content:p.includes('C2K_VALIDATION_REPAIR')?'repaired':'private-model-output'}]",
      "files:p.includes('C2K_VALIDATION_REPAIR')?[{path:'answer',content:'repaired'}]:null",
    );
    writeFileSync(executable, script, { mode: 0o700 });
    mkdirSync(join(root, 'analysis-validation.json'), { mode: 0o700 });
    const result = await invokeValidatedAgent(
      profile,
      'original',
      root,
      {},
      new AbortController().signal,
      'SCOPE',
      (files) => files[0]!.content,
    );
    assert.equal(result, 'repaired');
    const controller = new AbortController();
    let count = 0;
    await assert.rejects(
      invokeValidatedAgent(
        profile,
        'C2K_VALIDATION_REPAIR',
        root,
        {},
        controller.signal,
        'FINAL',
        () => {
          count++;
          controller.abort();
          throw new ValidationProblem('CONTRACT', '取消不得继续');
        },
      ),
    );
    assert.equal(count, 1);
  });
});
await test('契约反馈剥离主机错误、绝对路径、凭证和YAML上下文', async () => {
  const { SkillContractFailure } = await import('./skill-adapter.js');
  const failure = new SkillContractFailure([
    "EMFILE: open '/private/var/tmp/secret-root/x.yaml'",
    'domains/claims.yaml：缺少来源 /Users/private/file token sk-abcdefghijklmnopqrstuv\nRAW_PRIVATE_CONTEXT',
  ]);
  assert.ok(
    failure.issues.every(
      (issue) =>
        !issue.includes('/private/') &&
        !issue.includes('/Users/') &&
        !issue.includes('sk-') &&
        !issue.includes('RAW_PRIVATE_CONTEXT'),
    ),
  );
  assert.match(failure.issues[1]!, /domains\/claims.yaml/);
});
await test('诊断只留最近20次，单任务最多30条固定问题', async () => {
  await fixture(async (root, profile) => {
    const home = join(root, 'device');
    mkdirSync(home, { mode: 0o700 });
    const record = { stage: 'FINAL', attempt: 1, issue: 'CONTRACT' };
    writeFileSync(
      join(root, 'analysis-validation.json'),
      JSON.stringify(Array.from({ length: 30 }, () => record)),
      { mode: 0o600 },
    );
    for (let index = 0; index < 25; index++)
      retainValidationDiagnostics(home, root, index.toString(16).padStart(36, '0'));
    assert.equal(readdirSync(join(home, 'diagnostics')).length, 20);
    await assert.rejects(
      invokeValidatedAgent(
        profile,
        'original',
        root,
        {},
        new AbortController().signal,
        'FINAL',
        () => {
          throw new ValidationProblem('CONTRACT', '固定问题');
        },
      ),
    );
    const entries = JSON.parse(
      readFileSync(join(root, 'analysis-validation.json'), 'utf8'),
    ) as unknown[];
    assert.equal(entries.length, 30);
  });
});

await test('旧累计16MiB边界不再阻断完整产物协议，仍运行确定性校验', async () => {
  await fixture(async (root, profile) => {
    writeFileSync(
      profile.executable,
      `#!${process.execPath}\nlet p='';process.stdin.on('data',x=>p+=x);process.stdin.on('end',()=>console.log(JSON.stringify({structured_output:{files:[{path:'answer',content:'x'.repeat(16777217)}]}})));`,
      { mode: 0o700 },
    );
    assert.equal(
      await invokeValidatedAgent(
        profile,
        '合成输入',
        root,
        {},
        new AbortController().signal,
        'FINAL',
        () => true,
      ),
      true,
    );
  });
});

await test('已通过批次在独立重试时复用且重新校验，缓存不可写不阻断任务', async () => {
  const { withAgentTask, currentAgentTask } = await import('./agent-task-context.js');
  await fixture(async (root, profile) => {
    const cache = join(root, 'cache');
    mkdirSync(cache, { mode: 0o700 });
    let validations = 0;
    for (let retry = 0; retry < 2; retry++) {
      await withAgentTask(async () => {
        const task = currentAgentTask()!;
        task.identityFingerprint = 'synthetic-minimum-identity';
        task.checkpoint = { directory: cache, fingerprint: 'identical-materials-and-scope' };
        const result = await invokeValidatedAgent(
          profile,
          'same-input',
          root,
          {},
          new AbortController().signal,
          'BATCH',
          (files) => {
            validations++;
            return files[0]!.content;
          },
        );
        assert.equal(result, 'private-model-output');
      });
    }
    assert.equal(validations, 2);
    assert.equal(readFileSync(join(root, 'calls'), 'utf8').trim().split('\n').length, 1);
    const blocked = join(root, 'not-a-directory');
    writeFileSync(blocked, 'synthetic', { mode: 0o600 });
    await withAgentTask(async () => {
      const task = currentAgentTask()!;
      task.identityFingerprint = 'synthetic-minimum-identity';
      task.checkpoint = { directory: blocked, fingerprint: 'same' };
      const result = await invokeValidatedAgent(
        profile,
        'uncached',
        root,
        {},
        new AbortController().signal,
        'BATCH',
        (files) => files[0]!.content,
      );
      assert.equal(result, 'private-model-output');
    });
  });
});

await test('大量重复映射错误不会遮住其他文件约束，公开定位仅含固定约束与计数', async () => {
  const { SkillContractFailure } = await import('./skill-adapter.js');
  const { isValidationLocations } = await import('./validation-locations.js');
  const failure = new SkillContractFailure([
    ...Array.from(
      { length: 160 },
      (_, index) => `mappings/refund.mapping.yaml：映射证据与代码节点没有对应路径：item${index}`,
    ),
    'graph/curated/refund.graph.yaml：entry_points 引用了不存在的节点或能力',
    'domains/overview.md：悬空 claim_refs：CAP:refund:missing',
    'domains/claims.yaml#CLAIM:refund:missing：UNVERIFIED 结论需明确已知限制或待核实原因',
  ]);
  assert.match(failure.issues.slice(0, 3).join('\n'), /entry_points/);
  assert.match(failure.issues.slice(0, 3).join('\n'), /claim_refs/);
  assert.ok(failure.issues.some((issue) => issue.includes('UNVERIFIED 结论需明确已知限制')));
  assert.deepEqual(failure.locations[0], {
    file: 'mappings/refund.mapping.yaml',
    constraint: '映射证据与代码节点没有对应路径',
    count: 160,
  });
  assert.equal(isValidationLocations(failure.locations), true);
  for (const file of [
    'graph/curated/3pl.graph.yaml',
    `mappings/${'a'.repeat(80)}.mapping.yaml`,
    'ontology/relation-types.yaml',
    'ontology/concept-types.yaml',
    'ontology/schema.md',
    'ontology/node-types.yaml',
    'rules/validation-rules.yaml',
    'rules/sync-rules.md',
  ])
    assert.equal(isValidationLocations([{ file, constraint: '悬空证据引用', count: 1 }]), true);
  assert.equal(
    isValidationLocations([
      { file: 'domains/claims.yaml', constraint: ['悬空证据引用'], count: 1 },
    ]),
    false,
  );
  assert.equal(JSON.stringify(failure.locations).includes('CAP:'), false);
  for (const file of ['/Users/private/a.yaml', 'domains/../secrets.yaml', 'domains//claims.yaml'])
    assert.equal(isValidationLocations([{ file, constraint: '悬空证据引用', count: 1 }]), false);
  assert.equal(
    isValidationLocations([{ file: 'domains/claims.yaml', constraint: 'secret', count: 1 }]),
    false,
  );
});

await test('最终校验失败保留文件及固定约束，诊断不保留模型字段或原始反馈', async () => {
  await fixture(async (root, profile) => {
    const { SkillContractFailure } = await import('./skill-adapter.js');
    const failure = new SkillContractFailure([
      'mappings/refund.mapping.yaml：映射证据与代码节点没有对应路径：CAP:private:claim',
    ]);
    await assert.rejects(
      invokeValidatedAgent(
        profile,
        'original',
        root,
        {},
        new AbortController().signal,
        'FINAL',
        () => {
          throw new ValidationProblem('CONTRACT', 'private-repair-context', failure.locations);
        },
      ),
      /ASSET_VALIDATION_FAILED/,
    );
    const home = join(root, 'device');
    mkdirSync(home, { mode: 0o700 });
    retainValidationDiagnostics(home, root, 'c'.repeat(36));
    const trace = readFileSync(
      join(home, 'diagnostics', readdirSync(join(home, 'diagnostics'))[0]!),
      'utf8',
    );
    assert.match(trace, /映射证据与代码节点没有对应路径/);
    assert.equal(trace.includes('private'), false);
    const retained = JSON.parse(trace) as Record<string, unknown>;
    assert.ok(Array.isArray(retained.records));
    assert.equal(retained.records.length, 2);
  });
});

await test('超过旧8KiB的合法多文件诊断仍安全保留，未知定位字段拒绝', async () => {
  await fixture(async (root) => {
    const locations = Array.from({ length: 100 }, (_, index) => ({
      file: `mappings/asset-${index}.mapping.yaml`,
      constraint: '悬空证据引用',
      count: 1,
    }));
    const records = [1, 2, 3].map((attempt) => ({
      stage: 'FINAL',
      attempt,
      issue: 'CONTRACT',
      locations,
    }));
    const trace = JSON.stringify(records);
    assert.ok(Buffer.byteLength(trace) > 8192);
    writeFileSync(join(root, 'analysis-validation.json'), trace, { mode: 0o600 });
    const home = join(root, 'device');
    mkdirSync(home, { mode: 0o700 });
    retainValidationDiagnostics(home, root, 'd'.repeat(36));
    assert.equal(readdirSync(join(home, 'diagnostics')).length, 1);
    records[0]!.locations[0]!.constraint = 'arbitrary-private-text';
    writeFileSync(join(root, 'analysis-validation.json'), JSON.stringify(records), { mode: 0o600 });
    retainValidationDiagnostics(home, root, 'e'.repeat(36));
    assert.equal(readdirSync(join(home, 'diagnostics')).length, 1);
  });
});

await test('超过两轮仍有具体约束进展时继续修复，不因旧回合上限失败', async () => {
  await fixture(async (root, profile) => {
    let round = 0;
    const result = await invokeValidatedAgent(
      profile,
      'original',
      root,
      {},
      new AbortController().signal,
      'FINAL',
      () => {
        round++;
        if (round < 6) throw new ValidationProblem('CONTRACT', '仍待修复的具体对象序号：' + round);
        return 'accepted';
      },
    );
    assert.equal(result, 'accepted');
    assert.equal(round, 6);
  });
});

await test('仅改变产物空白但校验约束相同时停止，不把格式变化当作修复进展', async () => {
  await fixture(async (root, profile) => {
    let calls = 0;
    await assert.rejects(
      invokeValidatedAgent(
        profile,
        'original',
        root,
        {},
        new AbortController().signal,
        'FINAL',
        (files) => {
          calls++;
          files[0]!.content = '正文' + ' '.repeat(calls);
          throw new ValidationProblem('CONTRACT', '同一个能力引用不存在的图节点');
        },
      ),
      /ASSET_VALIDATION_FAILED/,
    );
    assert.equal(calls, 2);
  });
});
