/** 真实Claude ACP适配器与本机CLI的回环协议验收；仅访问合成HTTP模型，不使用个人账号或真实业务材料。 */
import { withAgentTask, setAgentPhase } from './agent-task-context.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { invokeAgent } from './agent-execution.js';
import { findAgentCommand, agentVersion } from './agent-discovery.js';
import { createAsyncTestServer } from './test-http-server.js';
import type { ServerResponse } from 'node:http';
/** 合成模型请求最小投影；不保存认证或材料。 */
interface ProbeInput {
  /** 模型获准工具声明，应为空。 */
  tools?: ProbeTool[];
  /** 是否请求SSE。 */
  stream?: boolean;
}
/** 单个工具名称，只供禁工具断言。 */
interface ProbeTool {
  /** 工具名，缺省时视为未知工具。 */
  name?: string;
}
/** @param response 回环合成响应 @param type Anthropic流式事件类型 @param value 合成响应体 @returns 写入SSE，不记录请求或认证 */
function event(response: ServerResponse, type: string, value: object): void {
  response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
}
await test(
  '真实Claude ACP与CLI：回环合成模型生成files、禁工具且私有配置清理',
  { skip: process.env.C2K_REAL_CLI_PROBE !== '1', timeout: 90000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'c2k-claude-acp-live-'));
    const executable = findAgentCommand('claude');
    assert.ok(executable, '须预先安装Claude Code');
    let requests = 0;
    const tools: string[] = [];
    const text = JSON.stringify({
      files: [{ path: 'fixture.md', content: '合成协议结果，不代表模型质量' }],
    });
    const server = createAsyncTestServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 1048576) {
          response.writeHead(413);
          response.end();
          return;
        }
      }
      if (!request.url?.startsWith('/v1/messages')) {
        response.writeHead(404);
        response.end('{}');
        return;
      }
      if (request.url.includes('count_tokens')) {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end('{"input_tokens":10}');
        return;
      }
      const input = JSON.parse(body) as ProbeInput;
      tools.push(...(input.tools ?? []).map((tool) => tool.name ?? 'unknown'));
      requests++;
      const message = {
        id: 'msg_synthetic',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-4-6',
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 },
      };
      if (!input.stream) {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(message));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      event(response, 'message_start', { message: { ...message, content: [], stop_reason: null } });
      event(response, 'content_block_start', {
        index: 0,
        content_block: { type: 'text', text: '' },
      });
      event(response, 'content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
      event(response, 'content_block_stop', { index: 0 });
      event(response, 'message_delta', {
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 10 },
      });
      event(response, 'message_stop', {});
      response.end();
    });
    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const secretFile = join(root, 'key');
      writeFileSync(secretFile, 'synthetic-loopback-key', { mode: 0o600 });
      const directory = join(root, 'job');
      mkdirSync(directory);
      const profile = {
        provider: 'claude' as const,
        executable,
        version: await agentVersion(executable, root),
        endpoint: `http://127.0.0.1:${address.port}`,
        model: 'claude-sonnet-4-6',
        secretFile,
      };
      await withAgentTask(async () => {
        for (const phase of ['BATCH', 'BATCH', 'FINAL']) {
          setAgentPhase(phase);
          const result = await invokeAgent(
            profile,
            '只生成合成files',
            directory,
            {},
            AbortSignal.timeout(60000),
          );
          assert.deepEqual(result, JSON.parse(text).files);
        }
      });
      assert.ok(requests >= 3);
      assert.ok(requests > 0);
      assert.deepEqual(tools, []);
      assert.deepEqual(readdirSync(directory), []);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    }
  },
);
