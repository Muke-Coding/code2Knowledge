/** ACP接入门禁；合成真实子进程验证协议，不声明真实供应商或模型质量通过。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withAcpProbe } from './probe.mjs';
import { access, mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

/**
 * 启动一个合成场景并创建绑定会话。
 * @param {string} scenario 固定场景名，不含用户数据。
 * @param {Function} operation 会话已绑定后的断言，返回测试结果。
 * @param {object} limits 可选测试额度/超时；缺省使用探针默认值。
 * @returns {Promise<unknown>} 测试断言完成结果。
 */
function synthetic(scenario, operation, limits = {}) {
  return withAcpProbe(
    {
      executable: process.execPath,
      args: [fileURLToPath(new URL('./fixture.mjs', import.meta.url)), scenario],
      ...limits,
    },
    async (context) => {
      const session = await context.agent.request('session/new', {
        cwd: context.directory,
        mcpServers: [],
      });
      context.bindSession(session.sessionId);
      return operation(context, session.sessionId);
    },
  );
}

/** @param {object} context 已初始化客户端。 @param {string} sessionId 合成会话。 @returns {Promise<object>} Agent停止原因，不代表产物已通过校验。 */
function prompt(context, sessionId) {
  return context.agent.request('session/prompt', {
    sessionId,
    prompt: [{ type: 'text', text: '仅执行合成协议验证' }],
  });
}

test('ACP稳定v1握手、分片中文正文、思考与工具事件有序，正文可独立JSON解析', async () => {
  await synthetic('normal', async (c, id) => {
    assert.equal(c.initialized._meta.noClientFs, true);
    assert.equal((await prompt(c, id)).stopReason, 'end_turn');
    assert.deepEqual(
      c.events.map((e) => e.kind),
      [
        'agent_thought_chunk',
        'agent_message_chunk',
        'agent_message_chunk',
        'tool_call',
        'tool_call_update',
      ],
    );
    assert.deepEqual(
      JSON.parse(
        c.events
          .filter((e) => e.kind === 'agent_message_chunk')
          .map((e) => e.text)
          .join(''),
      ),
      { answer: '合成验证' },
    );
  });
});

test('ACP权限默认拒绝且不提供文件/终端能力，不授予宿主执行权', async () => {
  await synthetic('permissions', async (c, id) => {
    await prompt(c, id);
    assert.deepEqual(JSON.parse(c.events[0].text), {
      permission: 'cancelled',
      fsDenied: true,
      terminalDenied: true,
    });
  });
});

test('ACP协议版本不匹配必须失败，不静默降级', async () => {
  await assert.rejects(
    synthetic('version', () => {}),
    /ACP_VERSION_MISMATCH/,
  );
});

test('ACP初始化字段类型非法必须拒绝，不将字符串长度当成认证方法数', async () => {
  await assert.rejects(
    synthetic('malformed', () => {}),
    /ACP_INITIALIZE_INVALID/,
  );
});

test('ACP其他会话的通知必须阻断，不能串入当前任务', async () => {
  await assert.rejects(synthetic('foreign', prompt), /ACP_SESSION_MISMATCH/);
});

test('ACP日志额度独立限制，超限不能当成模型成功', async () => {
  await assert.rejects(synthetic('limit', prompt, { maxBytes: 128 }), /ACP_EVENT_LIMIT/);
});

test('ACP会话取消保留cancelled语义，不能按end_turn成功处理', async () => {
  await synthetic('cancel', async (c, id) => {
    const running = prompt(c, id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await c.agent.notify('session/cancel', { sessionId: id });
    assert.equal((await running).stopReason, 'cancelled');
  });
});

test('ACP无响应在整体时限内失败并回收隔离子进程', async () => {
  await assert.rejects(synthetic('hang', prompt, { timeoutMs: 500 }), /ACP_TIMEOUT/);
});

test('ACP Agent异常退出必须失败，不接受部分流作为产物', async () => {
  await assert.rejects(synthetic('crash', prompt), /ACP_CONNECTION_CLOSED|closed/i);
});

test('ACP超时后主进程、同组孙进程及私有目录均被回收', async () => {
  let pid;
  let childPid;
  let directory;
  await assert.rejects(
    synthetic(
      'hang-tree',
      (c, id) => {
        pid = c.processId;
        childPid = c.initialized._meta.childPid;
        directory = dirname(c.directory);
        return prompt(c, id);
      },
      { timeoutMs: 700 },
    ),
    /ACP_TIMEOUT/,
  );
  assert.ok(pid && childPid && directory);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  // OS重收被杀孙进程可能晚一个调度周期；只做有界等待，不接受残留进程为通过。
  for (let i = 0; i < 20; i++) {
    try {
      process.kill(childPid, 0);
    } catch {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.throws(() => process.kill(childPid, 0), { code: 'ESRCH' });
  await assert.rejects(access(directory), { code: 'ENOENT' });
});

test(
  'macOS真实握手策略在OS层阻断网络，非macOS明确跳过',
  { skip: process.platform !== 'darwin' },
  async () => {
    let hits = 0;
    const server = createServer((_request, response) => {
      hits++;
      response.end('synthetic');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      await withAcpProbe(
        {
          executable: process.execPath,
          args: [
            fileURLToPath(new URL('./fixture.mjs', import.meta.url)),
            'network',
            `http://127.0.0.1:${server.address().port}`,
          ],
          sandbox: true,
        },
        async (c) => {
          const session = await c.agent.request('session/new', {
            cwd: c.directory,
            mcpServers: [],
          });
          c.bindSession(session.sessionId);
          await prompt(c, session.sessionId);
          assert.deepEqual(JSON.parse(c.events[0].text), { blocked: true });
          assert.equal(hits, 0);
        },
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  },
);

test('缺少适配器依赖时逐项记BLOCKED并原子替换旧报告，不伪用历史通过结果', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'c2k-acp-report-'));
  try {
    await mkdir(join(directory, '.local/acp-evaluation'), { recursive: true });
    const report = join(directory, '.local/acp-evaluation/handshake-results.json');
    await writeFile(report, JSON.stringify({ results: [{ name: 'stale', status: 'PASS' }] }));
    assert.throws(() =>
      execFileSync(process.execPath, [fileURLToPath(new URL('./adapters.mjs', import.meta.url))], {
        cwd: directory,
        env: {},
        stdio: 'ignore',
      }),
    );
    const result = JSON.parse(await readFile(report, 'utf8'));
    assert.deepEqual(
      result.results.map((r) => [r.name, r.status]),
      [
        ['claude', 'BLOCKED'],
        ['codex', 'BLOCKED'],
        ['opencode', 'NOT_RUN'],
      ],
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
