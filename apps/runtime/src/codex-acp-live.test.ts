/** 真实已安装CLI协议验收：只连接回环合成模型，不读取个人账号、不调用真实模型；独立于默认替身测试执行。 */
import { createAsyncTestServer } from './test-http-server.js';
import { withAgentTask, setAgentPhase } from './agent-task-context.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type ServerResponse } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { findAgentCommand, agentVersion } from './agent-discovery.js';
import { invokeAgent } from './agent-execution.js';
import { validateAgentProfile } from './agent-profile.js';
/** 合成端点仅检查模型获准工具名称，不保存请求或认证。 */
interface ProbeInput {
  /** 未提供工具时为空；名称用于证明宿主执行工具已关闭。 */
  tools?: ProbeTool[];
  /** 实际请求模型必须保持设备配置，不能被适配器静默替换。 */
  model?: string;
}
/** Responses与Chat两种工具声明的最小只读投影。 */
interface ProbeTool {
  /** Responses函数名；未提供时为空。 */
  name?: string;
  /** 工具类型；只在没有函数名时用于断言。 */
  type?: string;
  /** Chat工具的函数声明；没有时为空。 */
  function?: ProbeFunction;
}
/** Chat函数声明只读取名称，不解析参数或正文。 */
interface ProbeFunction {
  /** 工具名；缺失时以类型参与断言。 */
  name?: string;
}
/** @param response 回环HTTP响应 @param type 固定Responses事件 @param data 合成协议内容 @returns 发送一项SSE事件，不记录请求原料或认证 */
function event(response: ServerResponse, type: string, data: object): void {
  response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
}
for (const failingExit of [false, true]) {
  const provider = 'codex';
  await test(
    failingExit
      ? 'Codex ACP已生成产物但CLI退出7必须失败'
      : '真实Codex ACP适配器与CLI通过回环模型完成知识封套且无宿主工具',
    {
      skip: process.env.C2K_REAL_CLI_PROBE !== '1' || (failingExit && process.platform === 'win32'),
      timeout: 90000,
    },
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'c2k-real-cli-protocol-'));
      let executable = findAgentCommand(provider);
      assert.ok(executable, '须预先安装CLI');
      if (failingExit) {
        const selected = executable;
        executable = join(root, 'codex-exit-seven.mjs');
        writeFileSync(
          executable,
          "#!/usr/bin/env node\nimport { spawn } from 'node:child_process';\nconst child = spawn(" +
            JSON.stringify(selected) +
            ", process.argv.slice(2), { stdio: 'inherit' });\nchild.on('exit', (code) => process.exit(process.argv.includes('--version') ? (code ?? 1) : (code === 0 ? 7 : code ?? 1)));\n",
          { mode: 0o700 },
        );
      }
      const tools: string[] = [];
      let requests = 0;
      const text = JSON.stringify({
        files: [{ path: 'fixture.md', content: '本地协议测试，无真实模型' }],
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
        if (request.url?.endsWith('/responses') || request.url?.endsWith('/chat/completions')) {
          const input = JSON.parse(body) as ProbeInput;
          assert.equal(input.model, 'c2k-synthetic-acp');
          requests++;
          tools.push(
            ...(input.tools ?? []).map(
              (tool) => tool.function?.name ?? tool.name ?? tool.type ?? 'unknown',
            ),
          );
          response.writeHead(200, { 'Content-Type': 'text/event-stream' });
          if (request.url.endsWith('/responses')) {
            const item = {
              id: 'msg_fixture',
              type: 'message',
              status: 'completed',
              role: 'assistant',
              content: [{ type: 'output_text', text, annotations: [] }],
            };
            const result = {
              id: 'resp_fixture',
              object: 'response',
              status: 'completed',
              model: 'synthetic',
              output: [item],
              usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
            };
            event(response, 'response.created', {
              response: { ...result, status: 'in_progress', output: [] },
            });
            event(response, 'response.output_item.added', {
              output_index: 0,
              item: { ...item, status: 'in_progress', content: [] },
            });
            event(response, 'response.output_text.delta', {
              item_id: item.id,
              output_index: 0,
              content_index: 0,
              delta: text,
            });
            event(response, 'response.output_item.done', { output_index: 0, item });
            event(response, 'response.completed', { response: result });
          } else {
            response.write(
              'data: ' +
                JSON.stringify({
                  id: 'chat_fixture',
                  object: 'chat.completion.chunk',
                  created: 1,
                  model: 'synthetic',
                  choices: [
                    { index: 0, delta: { role: 'assistant', content: text }, finish_reason: null },
                  ],
                }) +
                '\n\n',
            );
            response.write(
              'data: ' +
                JSON.stringify({
                  id: 'chat_fixture',
                  object: 'chat.completion.chunk',
                  created: 1,
                  model: 'synthetic',
                  choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
                  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
                }) +
                '\n\ndata: [DONE]\n\n',
            );
          }
          response.end();
          return;
        }
        response.writeHead(404);
        response.end('{}');
      });
      try {
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        const key = join(root, 'key');
        writeFileSync(key, 'synthetic-local-protocol-key', { mode: 0o600 });
        const directory = join(root, 'job');
        mkdirSync(directory);
        const version = await agentVersion(executable, root);
        const profile = validateAgentProfile({
          provider,
          executable,
          version,
          model: 'c2k-synthetic-acp',
          endpoint: `http://127.0.0.1:${address.port}/v1`,
          secretFile: key,
        });
        const schema = {
          type: 'object',
          additionalProperties: false,
          required: ['files'],
          properties: {
            files: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['path', 'content'],
                properties: { path: { type: 'string' }, content: { type: 'string' } },
              },
            },
          },
        };
        if (failingExit) {
          await assert.rejects(
            invokeAgent(
              profile,
              '仅输出合成fixture.md JSON，不使用工具。',
              directory,
              schema,
              AbortSignal.timeout(45000),
            ),
            /MODEL_FAILED/,
          );
        } else {
          await withAgentTask(async () => {
            for (const phase of ['BATCH', 'BATCH', 'FINAL']) {
              setAgentPhase(phase);
              const result = await invokeAgent(
                profile,
                '仅输出合成fixture.md JSON，不使用工具。',
                directory,
                schema,
                AbortSignal.timeout(45000),
              );
              assert.equal(result[0]?.path, 'fixture.md');
            }
          });
          assert.ok(requests >= 3);
        }
        assert.ok(requests > 0);
        // 本次分析不需要任何工具；连计划与提问工具也关闭，防止无交互任务挂起。
        assert.deepEqual(tools, []);
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
}
