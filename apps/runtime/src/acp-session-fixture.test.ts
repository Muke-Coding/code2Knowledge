/** ACP合成子进程夹具；只使用本次临时目录及合成文本，禁止读取本机身份或连接模型。 */
import { agent, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { Readable, Writable } from 'node:stream';
import { writeFileSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
const scenario = process.argv[2];
let toolAnnounced = false;
let cancelled: (() => void) | undefined;
const app = agent()
  .onRequest('initialize', () => {
    appendFileSync(join(process.cwd(), 'protocol-counts'), 'initialize\n');
    if (scenario === 'auth') throw new Error('synthetic-account-secret-not-for-platform');
    return {
      protocolVersion: scenario === 'version' ? 99 : PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: false,
        promptCapabilities: { image: scenario === 'images' },
      },
    };
  })
  .onRequest('session/new', ({ params }) => {
    appendFileSync(join(process.cwd(), 'protocol-counts'), 'session\n');
    if (
      params.mcpServers.length &&
      !scenario?.startsWith('mcp-') &&
      scenario !== 'tool-details' &&
      scenario !== 'tool-late'
    )
      throw new Error('Unexpected MCP');
    return { sessionId: 'synthetic' };
  })
  .onRequest(
    'session/set_title',
    (value: unknown) => value,
    () => ({ title: 'Code2Knowledge' }),
  )
  .onRequest('session/close', () => {
    appendFileSync(join(process.cwd(), 'protocol-counts'), 'close\n');
    return {};
  })
  .onNotification('session/cancel', () => {
    writeFileSync(join(process.cwd(), 'cancelled'), '1');
    cancelled?.();
  })
  .onRequest('session/prompt', async ({ client, params }) => {
    if (scenario === 'images') {
      if (
        params.prompt.length !== 2 ||
        params.prompt[1]?.type !== 'image' ||
        params.prompt[1].data !== 'cGljdHVyZQ=='
      )
        throw new Error('Missing image');
      writeFileSync(join(process.cwd(), 'image-received'), 'yes');
    }
    appendFileSync(join(process.cwd(), 'protocol-counts'), 'prompt\n');
    writeFileSync(join(process.cwd(), 'started'), String(process.pid));
    if (scenario === 'crash') process.exit(7);
    if (scenario === 'tree') {
      const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: 'inherit',
      });
      writeFileSync(join(process.cwd(), 'descendant'), String(descendant.pid));
      process.on('SIGTERM', () => undefined);
      await new Promise<void>(() => undefined);
    }
    if (scenario === 'late-exit') setTimeout(() => process.exit(7), 0);
    if (scenario === 'late-diagnostic')
      setTimeout(() => {
        // 正文结束之后继续写诊断，验证关闭排空仍须传播额度失败。
        void (async () => {
          for (let index = 0; index < 2049; index++)
            if (!process.stderr.write(Buffer.alloc(65536, 120)))
              await once(process.stderr, 'drain');
        })();
      }, 0);
    if (scenario === 'cancel' || scenario === 'hang') {
      await new Promise<void>((resolve) => {
        cancelled = resolve;
      });
      return { stopReason: 'cancelled' as const };
    }
    if (scenario?.startsWith('mcp-')) {
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'allowed',
          title: '任务知识工具',
          kind: 'execute',
          status: 'in_progress',
          rawInput: {
            server:
              scenario === 'mcp-other'
                ? 'other'
                : scenario === 'mcp-mainbot'
                  ? 'c2k_mainbot'
                  : 'c2k_knowledge',
            tool: scenario === 'mcp-mainbot' ? 'list_systems' : 'write_asset',
          },
          _meta: { is_mcp_tool_call: true },
        },
      });
      const decision = await client.request('session/request_permission', {
        sessionId: scenario === 'mcp-foreign' ? 'foreign' : 'synthetic',
        toolCall: {
          toolCallId: scenario === 'mcp-unknown' ? 'unknown' : 'allowed',
          kind: 'execute',
          status: 'pending',
        },
        options: [{ optionId: 'yes', name: '允许一次', kind: 'allow_once' }],
        _meta: { is_mcp_tool_approval: true },
      });
      if (decision.outcome.outcome !== 'selected') throw new Error('denied');
    }
    if (scenario === 'tool-late') {
      if (!toolAnnounced) {
        toolAnnounced = true;
        await client.notify('session/update', {
          sessionId: 'synthetic',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'late',
            title: 'c2k_knowledge: read_file',
            kind: 'read',
            status: 'in_progress',
            rawInput: {},
          },
        });
      } else {
        await client.notify('session/update', {
          sessionId: 'synthetic',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'late',
            rawInput: { path: 'code/late.ts' },
            status: 'completed',
          },
        });
      }
    }
    if (scenario === 'tool-details') {
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'details',
          title: 'c2k_knowledge: read_file',
          kind: 'read',
          status: 'in_progress',
          rawInput: {},
        },
      });
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'details',
          rawInput: { path: 'code/main.ts', startLine: 3, content: 'private-content' },
        },
      });
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'details',
          status: 'completed',
        },
      });
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'details',
          rawInput: { path: 'code/main.ts' },
        },
      });
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'details', rawInput: {} },
      });
    }
    if (scenario === 'permission') {
      await client.request('session/request_permission', {
        sessionId: 'synthetic',
        toolCall: { toolCallId: 'denied', title: '合成工具' },
        options: [{ optionId: 'yes', name: '允许', kind: 'allow_once' }],
      });
    }
    if (scenario === 'fs') {
      await client.request('fs/read_text_file', {
        sessionId: 'synthetic',
        path: '/not-authorized',
      });
    }
    if (scenario === 'terminal') {
      await client.request('terminal/create', {
        sessionId: 'synthetic',
        command: 'not-authorized',
      });
    }
    if (scenario === 'tool') {
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'denied',
          title: '合成工具',
          status: 'completed',
        },
      });
    }
    if (scenario === 'notice')
      await client.notify('session/update', {
        sessionId: 'synthetic',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'synthetic-model-private-warning' },
        },
      });
    for (const [kind, text] of [
      ['agent_thought_chunk', '核对'],
      ['agent_thought_chunk', '中文资料'],
      ['agent_message_chunk', '{"files":['],
      ['agent_message_chunk', '{"path":"fixture.md","content":"合成产物"}]}'],
    ] as const) {
      await client.notify('session/update', {
        sessionId: scenario === 'foreign' ? 'other' : 'synthetic',
        update: {
          sessionUpdate: kind,
          ...(scenario === 'notice' ? { messageId: 'synthetic-message' } : {}),
          content: {
            type: 'text',
            text:
              scenario === 'single-limit'
                ? 'x'.repeat(16 * 1024 * 1024 + 1)
                : scenario === 'limit'
                  ? 'x'.repeat(9 * 1024 * 1024)
                  : text,
          },
        },
      });
    }
    return {
      stopReason: scenario === 'max-tokens' ? ('max_tokens' as const) : ('end_turn' as const),
    };
  });
const connection = app.connect(
  ndJsonStream(
    Writable.toWeb(process.stdout),
    Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>,
  ),
);
await connection.closed;
