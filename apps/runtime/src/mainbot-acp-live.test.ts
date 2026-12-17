/** 真实Claude/Codex ACP与本机CLI的Mainbot工具闭环验收；只访问回环合成模型，不读取个人账号。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ServerResponse } from 'node:http';
import { createAsyncTestServer } from './test-http-server.js';
import { findAgentCommand, agentVersion } from './agent-discovery.js';
import { withAgentTask, currentAgentTask } from './agent-task-context.js';
import { prepareClaudeAcp } from './claude-acp.js';
import { prepareCodexAcp } from './codex-acp.js';
import { runAcpSession } from './acp-session.js';
import { startMainbotBroker, type MainbotBroker } from './mainbot-broker.js';
/** @param response 本机合成模型响应 @param type 公开供应商事件类型 @param value 合成协议字段 @returns 写入一条SSE，不记录认证 */
function event(response: ServerResponse, type: string, value: object): void {
  response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
}
/** 模型请求仅查看工具名称和是否包含合成回执，不记录源码或凭证。 */
interface ModelRequest {
  /** 模型声明的工具列表。 */
  tools?: ModelTool[];
  /** 是否为SSE。 */
  stream?: boolean;
}
/** 模型工具或命名空间，只保留当前合成测试用到的只读名称。 */
interface ModelTool {
  /** 工具或命名空间名称。 */
  name?: string;
  /** 命名空间包含的子函数。 */
  tools?: ModelTool[];
}
for (const provider of ['claude', 'codex'] as const) {
  await test(
    `Mainbot真实${provider} ACP+CLI调用受控MCP并读取回执，无宿主工具`,
    { skip: process.env.C2K_REAL_CLI_PROBE !== '1', timeout: 90000 },
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'c2k-mainbot-live-'));
      const executable = findAgentCommand(provider);
      assert.ok(executable, '须预先安装所选CLI');
      const directory = join(root, 'job');
      mkdirSync(directory);
      const key = join(root, 'key');
      writeFileSync(key, 'synthetic-mainbot-loopback-key', { mode: 0o600 });
      let requests = 0,
        calls = 0,
        receipt = false;
      let toolsShape = '';
      const exposed = new Set<string>();
      let broker: MainbotBroker | undefined;
      const controller = new AbortController();
      const finalText = '合成系统查询成功：MAINBOT_TOOL_RECEIPT';
      const server = createAsyncTestServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += String(chunk);
        if (request.url?.includes('count_tokens')) {
          response.setHeader('Content-Type', 'application/json');
          response.end('{"input_tokens":10}');
          return;
        }
        if (!(request.url?.startsWith('/v1/messages') || request.url?.endsWith('/responses'))) {
          response.writeHead(404).end('{}');
          return;
        }
        const input = JSON.parse(body) as ModelRequest;
        const names = (input.tools ?? []).flatMap((tool) =>
          tool.tools
            ? tool.tools.map((child) => (tool.name ?? '') + '.' + (child.name ?? ''))
            : [tool.name ?? 'unknown'],
        );
        names.forEach((name) => exposed.add(name));
        const tool = names.find((name) => name.endsWith('list_systems'));
        toolsShape = JSON.stringify(input.tools);
        if (!tool) {
          response.writeHead(400).end('{}');
          return;
        }
        requests++;
        const first = calls === 0;
        if (!first && body.includes('MAINBOT_TOOL_RECEIPT')) receipt = true;
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        if (provider === 'claude') {
          const block = first
            ? { type: 'tool_use', id: 'tool_synthetic', name: tool, input: {} }
            : { type: 'text', text: finalText };
          const message = {
            id: 'msg_synthetic_' + requests,
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-4-6',
            content: [block],
            stop_reason: first ? 'tool_use' : 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 10 },
          };
          if (!input.stream) {
            response.end(JSON.stringify(message));
            return;
          }
          event(response, 'message_start', {
            message: { ...message, content: [], stop_reason: null },
          });
          event(response, 'content_block_start', {
            index: 0,
            content_block: first ? block : { type: 'text', text: '' },
          });
          if (!first)
            event(response, 'content_block_delta', {
              index: 0,
              delta: { type: 'text_delta', text: finalText },
            });
          event(response, 'content_block_stop', { index: 0 });
          event(response, 'message_delta', {
            delta: { stop_reason: message.stop_reason, stop_sequence: null },
            usage: { output_tokens: 10 },
          });
          event(response, 'message_stop', {});
        } else {
          const item = first
            ? {
                id: 'fc_synthetic',
                type: 'function_call',
                status: 'completed',
                call_id: 'call_synthetic',
                name: tool.includes('.') ? tool.split('.').at(-1) : tool,
                ...(tool.includes('.') ? { namespace: tool.split('.')[0] } : {}),
                arguments: '{}',
              }
            : {
                id: 'msg_synthetic',
                type: 'message',
                status: 'completed',
                role: 'assistant',
                content: [{ type: 'output_text', text: finalText, annotations: [] }],
              };
          const result = {
            id: 'resp_synthetic_' + requests,
            object: 'response',
            status: 'completed',
            model: 'c2k-synthetic-mainbot',
            output: [item],
            usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
          };
          event(response, 'response.created', {
            response: { ...result, status: 'in_progress', output: [] },
          });
          event(response, 'response.output_item.added', {
            output_index: 0,
            item: first
              ? { ...item, arguments: '', status: 'in_progress' }
              : { ...item, content: [], status: 'in_progress' },
          });
          if (first) {
            event(response, 'response.function_call_arguments.delta', {
              item_id: item.id,
              output_index: 0,
              delta: '{}',
            });
            event(response, 'response.function_call_arguments.done', {
              item_id: item.id,
              output_index: 0,
              arguments: '{}',
            });
          } else
            event(response, 'response.output_text.delta', {
              item_id: item.id,
              output_index: 0,
              content_index: 0,
              delta: finalText,
            });
          event(response, 'response.output_item.done', { output_index: 0, item });
          event(response, 'response.completed', { response: result });
        }
        response.end();
      });
      try {
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        broker = await startMainbotBroker(
          directory,
          [
            {
              name: 'list_systems',
              description: '列出合成系统',
              inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            },
          ],
          async (name) => {
            assert.equal(name, 'list_systems');
            calls++;
            return { systems: [{ id: 'synthetic', name: 'MAINBOT_TOOL_RECEIPT' }] };
          },
          controller.signal,
        );
        const profile = {
          provider,
          executable,
          version: await agentVersion(executable, root),
          endpoint: `http://127.0.0.1:${address.port}` + (provider === 'codex' ? '/v1' : ''),
          model: provider === 'claude' ? 'claude-sonnet-4-6' : 'c2k-synthetic-mainbot',
          secretFile: key,
        };
        const output: string[] = [];
        await withAgentTask(async () => {
          currentAgentTask()!.mainbot = { manifest: broker!.manifest, tools: ['list_systems'] };
          const request = {
            profile,
            directory,
            prompt: '调用list_systems，阅读结果后回答。',
            schema: {},
            signal: AbortSignal.timeout(60000),
          };
          const command = await (provider === 'claude'
            ? prepareClaudeAcp(request)
            : prepareCodexAcp(request));
          await runAcpSession({
            ...command,
            onEvent: (value) => {
              if (value.kind === 'notice') output.push(value.text);
            },
          });
        });
        assert.equal(calls, 1, toolsShape);
        assert.ok(requests >= 2);
        assert.equal(receipt, true);
        assert.match(output.join(''), /MAINBOT_TOOL_RECEIPT/);
        assert.ok(
          [...exposed].every(
            (name) =>
              (name.includes('c2k_mainbot') && name.endsWith('list_systems')) ||
              ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'].includes(
                name,
              ),
          ),
          '不允许宿主Shell或文件工具',
        );
      } finally {
        controller.abort();
        await broker?.close();
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
}
