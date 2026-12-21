/** ACP正式客户端隔离验收；真实stdio合成Agent，覆盖取消、能力拒绝、外来会话和失败，不声称模型质量通过。 */
import { withAgentTask, setAgentPhase, currentAgentTask } from './agent-task-context.js';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runAcpSession, type AgentSessionEvent, type AcpCommand } from './acp-session.js';
import { platformEnvironment } from './platform-process.js';
import { readClaudeOAuth } from './claude-acp.js';
import { validateAgentProfile } from './agent-profile.js';
/** @param scenario 固定合成场景 @param operation 临时目录和固定命令的测试断言 @returns 完成后清理目录，不读取宿主身份 */
async function fixture(
  scenario: string,
  operation: (root: string, command: AcpCommand) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'c2k-acp-session-'));
  try {
    await operation(root, {
      executable: process.execPath,
      args: [fileURLToPath(new URL('./acp-session-fixture.test.js', import.meta.url)), scenario],
      env: { ...platformEnvironment(root), PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: root },
      directory: root,
      prompt: '合成材料',
      meta: {},
      signal: new AbortController().signal,
      setupTimeoutMs: process.platform === 'win32' ? 15000 : 2000,
      timeoutMs: process.platform === 'win32' ? 20000 : 5000,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await test('ACP完整会话：增量顺序正确，产物与思考分离，不上传正文JSON或账号扩展', async () => {
  await fixture('success', async (_root, command) => {
    const events: AgentSessionEvent[] = [];
    const text = await runAcpSession({ ...command, onEvent: (event) => events.push(event) });
    assert.deepEqual(JSON.parse(text), { files: [{ path: 'fixture.md', content: '合成产物' }] });
    assert.equal(
      events
        .filter((event) => event.kind === 'thinking')
        .map((event) => event.text)
        .join(''),
      '核对中文资料',
    );
    assert.equal(events.at(-1)?.state, 'done');
    assert.equal(JSON.stringify(events).includes('fixture.md'), false);
  });
});
for (const scenario of [
  'auth',
  'version',
  'crash',
  'foreign',
  'permission',
  'fs',
  'terminal',
  'tool',
  'max-tokens',
]) {
  await test('ACP失败阻断：' + scenario + '，不回退且底层响应不外传', async () => {
    await fixture(scenario, async (_root, command) => {
      await assert.rejects(
        runAcpSession(command),
        (error: unknown) => error instanceof Error && error.message === 'MODEL_FAILED',
      );
    });
  });
}
await test('ACP累计输出超过旧16MiB额度仍正常完成', async () => {
  await fixture('limit', async (_root, command) => {
    assert.ok((await runAcpSession(command)).length > 16 * 1024 * 1024);
  });
});
await test('ACP运行中取消：发送协议通知并回收真实子进程，不返回迟到结果', async () => {
  await fixture('cancel', async (root, command) => {
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (existsSync(join(root, 'started'))) controller.abort();
    }, 10);
    try {
      await assert.rejects(runAcpSession({ ...command, signal: controller.signal }));
      assert.equal(existsSync(join(root, 'cancelled')), true);
      const pid = Number(readFileSync(join(root, 'started'), 'utf8'));
      assert.throws(() => process.kill(pid, 0));
    } finally {
      clearInterval(timer);
    }
  });
});
await test('ACP总预算到期有明确超时分类，并取消Agent', async () => {
  await fixture('hang', async (root, command) => {
    await assert.rejects(runAcpSession({ ...command, timeoutMs: 700 }), /ANALYSIS_TIMEOUT/);
    assert.equal(existsSync(join(root, 'cancelled')), true);
  });
});
await test('设备诊断建立 ACP 会话但不发送提示词', async () => {
  await fixture('success', async (root, command) => {
    const events: AgentSessionEvent[] = [];
    assert.equal(
      await runAcpSession({ ...command, probeOnly: true, onEvent: (e) => events.push(e) }),
      '',
    );
    assert.ok(events.some((e) => e.text === 'ACP 会话已就绪'));
    assert.equal(existsSync(join(root, 'started')), false);
  });
});
await test('ACP启动前取消不创建子进程', async () => {
  await fixture('success', async (root, command) => {
    await assert.rejects(runAcpSession({ ...command, signal: AbortSignal.abort() }));
    assert.equal(existsSync(join(root, 'started')), false);
  });
});
await test('设备不再提供协议选择，Claude和Codex无需protocol字段', () => {
  const profile = {
    executable: '/synthetic/claude',
    version: '2.1.248',
    endpoint: 'http://127.0.0.1:1',
    model: 'synthetic',
    secretFile: '/synthetic/key',
  };
  assert.ok(validateAgentProfile(profile));
  assert.ok(validateAgentProfile({ ...profile, provider: 'codex', version: '0.162.1' }));
  for (const protocol of ['native', 'acp', 'unknown'])
    assert.throws(() => validateAgentProfile({ ...profile, protocol }));
});

await test('ACP结束响应后异常退出仍失败，不返回部分成功', async () => {
  await fixture('late-exit', async (_root, command) => {
    await assert.rejects(runAcpSession(command), /MODEL_FAILED/);
  });
});
await test('ACP单条消息在协议传输边界内不受旧正文额度限制', async () => {
  await fixture('single-limit', async (_root, command) => {
    assert.ok((await runAcpSession(command)).length > 16 * 1024 * 1024);
  });
});
await test('ACP超时有界回收忽略终止的适配器及继承管道的后代', async () => {
  await fixture('tree', async (root, command) => {
    const start = Date.now();
    await assert.rejects(runAcpSession({ ...command, timeoutMs: 500 }), /ANALYSIS_TIMEOUT/);
    assert.ok(Date.now() - start < 3000);
    const pid = Number(readFileSync(join(root, 'descendant'), 'utf8'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.throws(() => process.kill(pid, 0));
  });
});
await test('ACP已有OAuth仅提取当前模型字段，拒绝空库和其他服务凭证', async () => {
  await fixture('success', async (root) => {
    const path = join(root, 'credentials');
    for (const value of [{}, { other: { token: 'synthetic' } }, { claudeAiOauth: {} }]) {
      writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
      assert.throws(() => readClaudeOAuth(path), /CLI_UNAVAILABLE/);
    }
    const oauth = {
      accessToken: 'synthetic',
      refreshToken: 'synthetic-refresh',
      expiresAt: Date.now() + 3600000,
      scopes: ['user:inference'],
    };
    writeFileSync(
      path,
      JSON.stringify({
        claudeAiOauth: { ...oauth, unknown: 'not-forwarded' },
        other: { secret: 'not-forwarded' },
      }),
      { mode: 0o600 },
    );
    assert.deepEqual(readClaudeOAuth(path), {
      claudeAiOauth: {
        accessToken: oauth.accessToken,
        expiresAt: oauth.expiresAt,
        scopes: oauth.scopes,
      },
    });
  });
});

await test('ACP诊断超过旧128MiB额度不终止模型任务', async () => {
  await fixture('late-diagnostic', async (_root, command) => {
    assert.ok(await runAcpSession(command));
  });
});
await test('ACP入口不存在时固定失败，不遗留会话', async () => {
  await fixture('success', async (_root, command) => {
    await assert.rejects(
      runAcpSession({ ...command, executable: '/nonexistent/c2k-acp-fixture' }),
      /MODEL_FAILED/,
    );
  });
});

await test('Codex无消息ID诊断不混入产物或上传本机模型信息', async () => {
  await fixture('notice', async (_root, command) => {
    const events: AgentSessionEvent[] = [];
    const text = await runAcpSession({
      ...command,
      messageIdsRequired: true,
      onEvent: (event) => events.push(event),
    });
    assert.equal(JSON.parse(text).files[0].path, 'fixture.md');
    assert.ok(!JSON.stringify(events).includes('synthetic-model-private-warning'));
    assert.ok(events.some((event) => event.text.includes('本机诊断')));
  });
});

await test('任务连接与会话各建立一次，大输入、修复和阶段变化均不强制轮换', async () => {
  await fixture('success', async (root, command) => {
    await withAgentTask(async () => {
      setAgentPhase('BATCH');
      await runAcpSession({ ...command, prompt: 'x'.repeat(400000) });
      await runAcpSession({ ...command, prompt: '\nC2K_VALIDATION_REPAIR\n修复当前产物' });
      assert.equal(
        readFileSync(join(root, 'protocol-counts'), 'utf8').split('session\n').length - 1,
        1,
      );
      await runAcpSession(command);
      setAgentPhase('FINAL');
      await runAcpSession(command);
    });
    const counts = readFileSync(join(root, 'protocol-counts'), 'utf8');
    assert.equal(counts.split('initialize\n').length - 1, 1);
    assert.equal(counts.split('session\n').length - 1, 1);
    assert.equal(counts.split('close\n').length - 1, 0);
    assert.equal(counts.includes('session\nsession\n'), false);
    assert.equal(counts.split('prompt\n').length - 1, 4);
    const pid = Number(readFileSync(join(root, 'started'), 'utf8'));
    assert.throws(() => process.kill(pid, 0));
  });
});
await test('任务不继承独立探针期限，短期限不能终止有效多轮请求；结束仍回收进程', async () => {
  await fixture('success', async (_root, command) => {
    await withAgentTask(async () => {
      await runAcpSession({ ...command, timeoutMs: 1 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      await runAcpSession({ ...command, timeoutMs: 1 });
    });
  });
});
await test('任务域取消活动请求并回收连接，不能接受迟到产物', async () => {
  await fixture('cancel', async (root, command) => {
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (existsSync(join(root, 'started'))) controller.abort();
    }, 10);
    try {
      await assert.rejects(
        withAgentTask(() => runAcpSession({ ...command, signal: controller.signal })),
      );
      assert.equal(existsSync(join(root, 'cancelled')), true);
    } finally {
      clearInterval(timer);
    }
  });
});
await test('任务域不允许同连接并发请求；不同任务不共享会话进程', async () => {
  await fixture('success', async (root, command) => {
    await withAgentTask(async () => {
      const first = runAcpSession(command);
      await assert.rejects(runAcpSession(command), /MODEL_FAILED/);
      await first;
    });
    await withAgentTask(() => runAcpSession(command));
    const counts = readFileSync(join(root, 'protocol-counts'), 'utf8');
    assert.equal(counts.split('initialize\n').length - 1, 2);
  });
});

for (const scenario of ['mcp-allowed', 'mcp-foreign', 'mcp-other', 'mcp-unknown']) {
  await test('任务MCP一次授权须绑定会话和已观察工具：' + scenario, async () => {
    await fixture(scenario, async (root, command) => {
      const operation = withAgentTask(async () => {
        currentAgentTask()!.workspace = join(root, 'workspace.json');
        await runAcpSession(command);
      });
      if (scenario === 'mcp-allowed') await operation;
      else await assert.rejects(operation, /MODEL_FAILED/);
    });
  });
}

/** 验证Claude后发参数进入同一日志项，晚到无状态更新不将完成项重新标记运行。 */
await test('ACP延迟工具参数只投影定位，不丢失终态或泄漏正文', async () => {
  await fixture('tool-details', async (root, command) => {
    const events: AgentSessionEvent[] = [];
    await withAgentTask(async () => {
      currentAgentTask()!.workspace = join(root, 'workspace.json');
      await runAcpSession({ ...command, onEvent: (event) => events.push(event) });
    });
    const tools = events.filter((event) => event.kind === 'tool');
    assert.equal(new Set(tools.map((event) => event.id)).size, 1);
    assert.equal(tools[1]?.input, 'code/main.ts · 起始行 3');
    assert.equal(tools.at(-1)?.state, 'done');
    assert.equal(tools[3]?.input, 'code/main.ts');
    assert.equal(tools.at(-1)?.input, '');
    assert.equal(JSON.stringify(tools).includes('private-content'), false);
  });
});

/** 验证复用ACP会话时前一轮迟到工具更新仍回填原日志，不制造新的运行项。 */
await test('ACP跨轮迟到工具更新复用首次日志ID', async () => {
  await fixture('tool-late', async (root, command) => {
    const events: AgentSessionEvent[] = [];
    await withAgentTask(async () => {
      currentAgentTask()!.workspace = join(root, 'workspace.json');
      await runAcpSession({ ...command, onEvent: (event) => events.push(event) });
      await runAcpSession({ ...command, onEvent: (event) => events.push(event) });
    });
    const tools = events.filter((event) => event.kind === 'tool');
    assert.equal(tools.length, 2);
    assert.equal(tools[0]?.id, tools[1]?.id);
    assert.equal(tools[1]?.state, 'done');
    assert.equal(tools[1]?.input, 'code/late.ts');
  });
});

await test('ACP附件图片在任务队列中作为独立图片块发送，不进入文本或日志', async () => {
  await fixture('images', async (root, command) => {
    await withAgentTask(async () => {
      await runAcpSession({
        ...command,
        images: [{ mimeType: 'image/png', data: 'cGljdHVyZQ==' }],
        onEvent: () => undefined,
      });
      assert.equal(readFileSync(join(root, 'image-received'), 'utf8'), 'yes');
    });
  });
});
await test('ACP未声明视觉能力时明确拒绝图片，不降级成仅文本的成功回复', async () => {
  await fixture('success', async (_root, command) => {
    await assert.rejects(
      runAcpSession({
        ...command,
        images: [{ mimeType: 'image/png', data: 'cGljdHVyZQ==' }],
        onEvent: () => undefined,
      }),
      /未声明图片输入能力/,
    );
  });
});
