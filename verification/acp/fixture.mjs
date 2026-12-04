/** 合成ACP Agent；使用官方SDK和真实stdio，不接触模型、账号、源码或网络。 */
import { Readable, Writable } from 'node:stream';
import { agent, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { spawn } from 'node:child_process';

const scenario = process.argv[2];
// 强制超时场景故意忽略TERM，检验父探针能回收同组孙进程，不能只测错误码。
const grandchild =
  scenario === 'hang-tree'
    ? spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'], {
        stdio: 'ignore',
      })
    : undefined;
let cancelled;
const app = agent()
  .onRequest('initialize', ({ params }) => ({
    protocolVersion: scenario === 'version' ? 99 : PROTOCOL_VERSION,
    agentCapabilities: { loadSession: scenario === 'malformed' ? 'invalid' : false },
    agentInfo: { name: 'c2k-synthetic', version: '1.0.0' },
    authMethods: scenario === 'malformed' ? 'bad' : [],
    _meta: {
      noClientFs: params.clientCapabilities.fs.readTextFile === false,
      childPid: grandchild?.pid,
    },
  }))
  .onRequest('session/new', ({ params }) => {
    if (params.mcpServers.length !== 0) throw new Error('Unexpected MCP');
    return { sessionId: 'synthetic-session' };
  })
  .onNotification('session/cancel', () => cancelled?.())
  .onRequest('session/prompt', async ({ client }) => {
    if (scenario === 'crash') process.exit(7);
    if (['hang', 'hang-tree'].includes(scenario)) return new Promise(() => {});
    if (scenario === 'cancel') {
      await new Promise((resolve) => {
        cancelled = resolve;
      });
      return { stopReason: 'cancelled' };
    }
    const sessionId = scenario === 'foreign' ? 'other-session' : 'synthetic-session';
    if (scenario === 'network') {
      let blocked = false;
      try {
        await fetch(process.argv[3], { signal: AbortSignal.timeout(1000) });
      } catch {
        blocked = true;
      }
      await client.notify('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: JSON.stringify({ blocked }) },
        },
      });
    } else if (scenario === 'permissions') {
      const result = await client.request('session/request_permission', {
        sessionId,
        toolCall: { toolCallId: 'denied-tool', title: '合成写入', status: 'pending' },
        options: [{ optionId: 'allow', name: '允许一次', kind: 'allow_once' }],
      });
      let fsDenied = false;
      let terminalDenied = false;
      try {
        await client.request('fs/read_text_file', { sessionId, path: '/synthetic-secret' });
      } catch {
        fsDenied = true;
      }
      try {
        await client.request('terminal/create', { sessionId, command: 'synthetic-only' });
      } catch {
        terminalDenied = true;
      }
      await client.notify('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text: JSON.stringify({ permission: result.outcome.outcome, fsDenied, terminalDenied }),
          },
        },
      });
    } else {
      for (const [kind, text] of [
        ['agent_thought_chunk', '检查合成资料'],
        ['agent_message_chunk', '{"answer":'],
        ['agent_message_chunk', '"合成验证"}'],
      ])
        await client.notify('session/update', {
          sessionId,
          update: {
            sessionUpdate: kind,
            content: { type: 'text', text: scenario === 'limit' ? 'x'.repeat(2000) : text },
          },
        });
      await client.notify('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'one',
          title: '合成工具',
          status: 'in_progress',
        },
      });
      await client.notify('session/update', {
        sessionId,
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'one', status: 'completed' },
      });
    }
    return { stopReason: 'end_turn' };
  });
const connection = app.connect(
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
);
await connection.closed;
