/** Mainbot设备隔离验收；合成HTTP/MCP和ACP不使用真实模型、企业源码或本机身份。 */
import { MainbotToolFailure } from './mainbot-tool-failure.js';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  readFile,
  rm,
  readdir,
  writeFile,
  mkdir,
  rename,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MainbotOutbox } from './mainbot-outbox.js';
import { startMainbotBroker } from './mainbot-broker.js';
import { mainbotPrompt, mainbotFailureMessage } from './mainbot-runner.js';
import { claimMainbot, callMainbotTool } from './mainbot-connection.js';
import { MainbotEvents } from './mainbot-events.js';
import { MainbotLane } from './mainbot-lane.js';
import { runAcpSession } from './acp-session.js';
import { withAgentTask, currentAgentTask } from './agent-task-context.js';
import {
  MainbotRepositories,
  mainbotRepositoryTools,
  inspectRepositorySnapshot,
} from './mainbot-repositories.js';
import { platformEnvironment } from './platform-process.js';
import type { MainbotLease } from '@c2k/contracts';
import type { StoredDevice } from './store.js';
import { saveDevice } from './store.js';
import { bindDocuments } from './document-bindings.js';
import { MainbotDocuments } from './mainbot-documents.js';
import { ConnectionFailure } from './connection.js';
import { SourceFetchFailure } from './source-fetch-failure.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
/** @param server 合成HTTP服务 @returns 随机回环origin，不连接企业或模型网络 */
async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('合成端口无效');
  return `http://127.0.0.1:${address.port}`;
}
/** @param operation 隔离临时目录测试 @returns 完成后清理，不访问宿主运行时目录 */
async function fixture(operation: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'c2k-mainbot-'));
  try {
    await operation(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
/** @param device 合成设备 @returns 不含真实来源与账号的租约 */
function lease(device: StoredDevice): MainbotLease {
  return {
    available: true,
    sessionId: randomUUID(),
    turnId: randomUUID(),
    claimToken: 'x'.repeat(43),
    systemId: randomUUID(),
    deviceId: device.id,
    agentId: 'claude',
    messages: [],
    sources: [],
  };
}
await test('Mainbot回环MCP只接受本轮能力与已注册工具，取消后能力立即失效', async () => {
  await fixture(async (root) => {
    const controller = new AbortController();
    const calls: string[] = [];
    const broker = await startMainbotBroker(
      root,
      mainbotRepositoryTools,
      async (name) => {
        calls.push(name);
        if (name === 'search_repository')
          throw new SourceFetchFailure('SOURCE_FETCH_AUTH').withCommand(
            'fetch',
            128,
            'askpass private-fixture-secret',
          );
        if (name === 'read_repository_file') throw new Error('private-fixture-secret');
        return { files: ['src/main.ts'] };
      },
      controller.signal,
    );
    const manifest = JSON.parse(await readFile(broker.manifest, 'utf8'));
    assert.equal(JSON.stringify(manifest).includes('claimToken'), false);
    assert.equal(JSON.stringify(manifest).includes('device'), false);
    const denied = await fetch(manifest.url, { method: 'POST', body: '{}' });
    assert.equal(denied.status, 403);
    const client = new Client({ name: 'mainbot-fixture', version: '1' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('./mainbot-mcp.js', import.meta.url)), broker.manifest],
      env: { ...platformEnvironment(root), PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: root },
    });
    try {
      await client.connect(transport);
      assert.deepEqual(
        (await client.listTools()).tools.map((value) => value.name),
        mainbotRepositoryTools.map((value) => value.name),
      );
      const result = await client.callTool({
        name: 'inspect_repository',
        arguments: { sourceId: randomUUID() },
      });
      assert.equal(JSON.stringify(result).includes('src/main.ts'), true);
      const failure = await client.callTool({
        name: 'search_repository',
        arguments: { sourceId: randomUUID(), query: 'test' },
      });
      assert.equal(failure.isError, true);
      assert.match(JSON.stringify(failure), /SOURCE_FETCH_AUTH/);
      assert.match(JSON.stringify(failure), /git fetch/);
      assert.match(JSON.stringify(failure), /128/);
      assert.match(JSON.stringify(failure), /凭证应答/);
      assert.doesNotMatch(JSON.stringify(failure), /private-fixture-secret/);
      const hidden = await client.callTool({
        name: 'read_repository_file',
        arguments: { sourceId: randomUUID(), path: 'test' },
      });
      assert.match(JSON.stringify(hidden), /TOOL_EXECUTION/);
      assert.equal(JSON.stringify(hidden).includes('private-fixture-secret'), false);
      const unknown = await fetch(manifest.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + manifest.capability },
        body: JSON.stringify({
          operation: 'call',
          name: 'shell',
          arguments: { command: 'secret' },
        }),
      });
      assert.equal(unknown.status, 400);
      assert.deepEqual(calls, ['inspect_repository', 'search_repository', 'read_repository_file']);
      controller.abort();
      await assert.rejects(fetch(manifest.url));
    } finally {
      await client.close();
      await broker.close();
    }
  });
});
await test('Mainbot回执ACK丢失只重放同一事件和终态，不覆盖成功为失败', async () => {
  await fixture(async (root) => {
    const seen: Record<string, unknown>[] = [];
    let fail = true;
    const server = createServer((request, response) => {
      void (async () => {
        let body = '';
        for await (const chunk of request) body += String(chunk);
        assert.equal(request.headers['x-c2k-mainbot-version'], '2');
        const value = JSON.parse(body) as Record<string, unknown>;
        seen.push(value);
        if (request.url?.endsWith('/complete') && fail) {
          response.destroy();
          return;
        }
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ valid: true }));
      })();
    });
    const origin = await listen(server);
    const device = {
      server: origin,
      token: 't'.repeat(43),
      id: randomUUID(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
    try {
      const selected = lease(device);
      const outbox = await MainbotOutbox.create(root, device, selected);
      const id = randomUUID();
      const file = await outbox.append({
        id,
        content: '中文正文',
        kind: 'message',
        toolName: '',
        state: 'done',
      });
      await outbox.send(file);
      await assert.rejects(outbox.complete('IDLE', ''));
      fail = false;
      await outbox.complete('FAILED', '不能覆盖成功');
      assert.deepEqual(
        seen.filter((item) => 'state' in item && !('content' in item)).map((item) => item.state),
        ['IDLE', 'IDLE'],
      );
      assert.equal(seen.filter((item) => item.id === id).length, 1);
      assert.deepEqual(await readdir(join(root, 'mainbot-outbox')), []);
      outbox.release();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
await test('Mainbot旧平台404不影响原任务领取，非法租约响应拒绝', async () => {
  const server = createServer((_request, response) => response.writeHead(404).end('{}'));
  const origin = await listen(server);
  try {
    assert.equal(
      await claimMainbot({
        server: origin,
        token: 'x'.repeat(43),
        id: randomUUID(),
        expiresAt: '',
      }),
      null,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
await test('Mainbot系统指令保持写操作确认与只读审核边界，错误不泄漏模型原文', () => {
  const device = {
    server: 'http://127.0.0.1:1',
    token: 'x'.repeat(43),
    id: randomUUID(),
    expiresAt: '',
  };
  const prompt = mainbotPrompt(lease(device));
  const general = mainbotPrompt({ ...lease(device), systemId: '' });
  assert.match(general, /未选择（普通对话）/);
  assert.match(general, /普通对话.*直接回答/);
  assert.match(general, /未选择系统时，不查询仓库、任务或知识/);
  assert.match(prompt, /PENDING确认单/);
  assert.match(prompt, /确认单ID不是工单ID/);
  assert.match(prompt, /不得声称同时确认草稿会并发执行/);
  assert.match(prompt, /审核确认和驳回仅在待我审核/);
  assert.match(prompt, /不可信参考数据/);
  assert.equal(
    mainbotFailureMessage(new Error('synthetic-secret')).includes('synthetic-secret'),
    false,
  );
  assert.match(mainbotFailureMessage(new SourceFetchFailure('SOURCE_FETCH_AUTH')), /Git认证/);
});
await test('Mainbot仓库工具拒绝未下发仓库和路径越界，不访问宿主文件', async () => {
  await fixture(async (root) => {
    const repositories = new MainbotRepositories([], root, new AbortController().signal);
    for (const name of mainbotRepositoryTools.map((tool) => tool.name))
      await assert.rejects(
        repositories.call(name, { sourceId: randomUUID(), path: 'src/main.ts', query: 'secret' }),
        /授权范围/,
      );
    await assert.rejects(
      repositories.call('read_repository_file', { sourceId: randomUUID(), path: '../secret' }),
      (error: unknown) => error instanceof MainbotToolFailure && error.code === 'REPOSITORY_PATH',
    );
  });
});
await test('ACP Mainbot仅授权当前MCP白名单，知识工具不能越过Mainbot上下文', async () => {
  await fixture(async (root) => {
    await writeFile(join(root, 'mainbot-bridge.json'), '{}', { mode: 0o600 });
    await withAgentTask(async () => {
      currentAgentTask()!.mainbot = {
        manifest: join(root, 'mainbot-bridge.json'),
        tools: ['write_asset'],
      };
      const command = {
        executable: process.execPath,
        args: [
          fileURLToPath(new URL('./acp-session-fixture.test.js', import.meta.url)),
          'mcp-allowed',
        ],
        env: {
          ...platformEnvironment(root),
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          HOME: root,
        },
        directory: root,
        prompt: '合成正文',
        meta: {},
        signal: new AbortController().signal,
        setupTimeoutMs: 2000,
        onEvent: () => undefined,
      };
      await assert.rejects(runAcpSession(command), /MODEL_FAILED/);
    }).catch((error: unknown) => {
      assert.match(String(error), /MODEL_FAILED/);
    });
  });
});

await test('ACP Mainbot当前MCP工具获准后输出可读正文，不需产物JSON封套', async () => {
  await fixture(async (root) => {
    await withAgentTask(async () => {
      currentAgentTask()!.mainbot = {
        manifest: join(root, 'mainbot-bridge.json'),
        tools: ['list_systems'],
      };
      const output: string[] = [];
      await runAcpSession({
        executable: process.execPath,
        args: [
          fileURLToPath(new URL('./acp-session-fixture.test.js', import.meta.url)),
          'mcp-mainbot',
        ],
        env: {
          ...platformEnvironment(root),
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          HOME: root,
        },
        directory: root,
        prompt: '合成正文',
        meta: {},
        signal: new AbortController().signal,
        setupTimeoutMs: 2000,
        onEvent: (event) => {
          if (event.kind === 'notice') output.push(event.text);
        },
      });
      assert.equal(output.join('').includes('合成产物'), true);
    });
  });
});

await test('Mainbot资料仅读取当前显式目录许可，拒绝无选择、替换文件和父目录链接', async () => {
  await fixture(async (root) => {
    const home = join(root, 'device'),
      documents = join(root, 'documents'),
      work = join(root, 'work');
    await mkdir(documents, { recursive: true });
    await mkdir(work);
    await mkdir(join(documents, 'scope'));
    await writeFile(join(documents, 'scope', 'guide.md'), '供应链文档\n商品中心\n交易中心');
    saveDevice(home, {
      server: 'http://127.0.0.1:15173',
      token: 't'.repeat(43),
      id: randomUUID(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    const sourceId = randomUUID(),
      selectionId = randomUUID();
    bindDocuments(home, selectionId, 3, documents);
    const source = {
      sourceId,
      alias: 'docs',
      kind: 'DOCUMENT' as const,
      revision: 3,
      locator: '',
      branch: '',
      paths: [],
      directorySelectionId: selectionId,
    };
    const reader = new MainbotDocuments(home, [source], work, new AbortController().signal);
    assert.deepEqual((await reader.call('inspect_documents', { sourceId })).files, [
      'scope/guide.md',
    ]);
    const result = await reader.call('read_document', {
      sourceId,
      path: 'scope/guide.md',
      startLine: 2,
      lineCount: 1,
    });
    assert.deepEqual(result.lines, [{ line: 2, content: '商品中心' }]);
    assert.equal(result.nextLine, 3);
    const hits = await reader.call('search_documents', { sourceId, query: '交易' });
    assert.equal((hits.matches as unknown[]).length, 1);
    await assert.rejects(reader.call('read_document', { sourceId, path: '../secret' }), /路径/);
    await assert.rejects(
      new MainbotDocuments(
        home,
        [{ ...source, directorySelectionId: '' }],
        work,
        new AbortController().signal,
      ).call('inspect_documents', { sourceId }),
      /选择目录/,
    );
    await rename(join(documents, 'scope', 'guide.md'), join(documents, 'scope', 'old.md'));
    await writeFile(join(documents, 'scope', 'guide.md'), 'replacement');
    await assert.rejects(
      reader.call('read_document', { sourceId, path: 'scope/guide.md' }),
      /身份/,
    );
    if (process.platform !== 'win32') {
      await rename(join(documents, 'scope'), join(documents, 'original'));
      await symlink(join(documents, 'original'), join(documents, 'scope'));
      await assert.rejects(
        reader.call('read_document', { sourceId, path: 'scope/guide.md' }),
        /目录身份/,
      );
    }
  });
});

await test('正式任务仍在运行时独立Mainbot通道可领取并查询状态和提出取消确认', async () => {
  const stop = new AbortController();
  let finishFormal!: () => void;
  let formalRunning = true;
  const formal = new Promise<void>((resolve) => {
    finishFormal = resolve;
  }).then(() => {
    formalRunning = false;
  });
  const calls: string[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      const input = JSON.parse(body) as Record<string, unknown>;
      response.setHeader('Content-Type', 'application/json');
      if (request.url?.endsWith('/claim')) response.end(JSON.stringify(selected));
      else {
        assert.equal(formalRunning, true);
        assert.equal(input.claimToken, selected.claimToken);
        calls.push(String(input.name));
        response.end(
          JSON.stringify({
            ok: true,
            data:
              input.name === 'get_execution_status'
                ? { state: 'RUNNING' }
                : { status: 'PENDING', actionId: randomUUID() },
            error: '',
          }),
        );
      }
    })();
  });
  const serverOrigin = await listen(server);
  const device = {
    server: serverOrigin,
    token: 't'.repeat(43),
    id: randomUUID(),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const selected = lease(device);
  const lane: MainbotLane = new MainbotLane({
    claim: claimMainbot,
    /** @param _home 隔离合成目录 @param identity 合成设备 @param turn 合成真实HTTP租约 @returns 在正式任务未结束前查询并提出取消 */
    async execute(_home, identity, turn): Promise<void> {
      assert.equal(lane.busy, true);
      const status = await callMainbotTool(
        identity,
        turn,
        randomUUID(),
        'get_execution_status',
        {},
      );
      assert.equal(status.data.state, 'RUNNING');
      const cancel = await callMainbotTool(identity, turn, randomUUID(), 'cancel_execution', {});
      assert.equal(cancel.data.status, 'PENDING');
      stop.abort();
    },
  });
  try {
    await lane.run('/synthetic-not-read', device, stop.signal);
    assert.equal(formalRunning, true);
    assert.equal(lane.busy, false);
    assert.deepEqual(calls, ['get_execution_status', 'cancel_execution']);
  } finally {
    finishFormal();
    await formal;
    stop.abort();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

await test('Mainbot工具空正文终态沿用同一关联ID，事件不可变且不从整轮结束推断成功', () => {
  const events = new MainbotEvents(['list_systems']);
  const initial = {
    type: 'c2k.agent' as const,
    id: 'tool:synthetic',
    kind: 'tool' as const,
    text: 'mcp__c2k_mainbot__list_systems',
    state: 'running' as const,
  };
  const running = events.project(initial)[0]!;
  const done = events.project({ ...initial, text: '', state: 'done' })[0]!;
  assert.equal(running.state, 'running');
  assert.equal(done.state, 'done');
  assert.equal(done.toolCallId, running.toolCallId);
  assert.notEqual(done.id, running.id);
  assert.equal(done.toolName, 'list_systems');
  assert.deepEqual(events.project({ ...initial, text: '' }), []);
  const failed = events.project({
    ...initial,
    id: 'second',
    text: 'shell secret-argument',
    title: 'secret-argument',
    state: 'error',
  })[0]!;
  assert.equal(failed.state, 'error');
  assert.equal(failed.content, '工具调用');
  assert.equal(JSON.stringify(failed).includes('secret-argument'), false);
});

await test('Mainbot租约409仅使助手重试，不结束通道或中断独立正式任务', async () => {
  const stop = new AbortController();
  let claimed = false;
  const lane = new MainbotLane({
    /** @returns 合成过期会话冲突，不能传播为daemon致命错误 */
    async claim() {
      claimed = true;
      throw new ConnectionFailure(409);
    },
    /** @returns 领取失败不执行任何模型或业务任务 */
    async execute() {
      assert.fail('冲突租约不得执行');
    },
  });
  const waiting = lane.run(
    '/not-read',
    { server: 'http://127.0.0.1:1', id: randomUUID(), token: 't'.repeat(43), expiresAt: '' },
    stop.signal,
  );
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  assert.equal(claimed, true);
  assert.equal(stop.signal.aborted, false);
  stop.abort();
  await waiting;
});

await test('Mainbot握手通知不作为机器人正文，模型notice增量仍完整保留', () => {
  const events = new MainbotEvents([]);
  const event = {
    type: 'c2k.agent' as const,
    id: 'invocation:session',
    kind: 'notice' as const,
    text: 'ACP 会话已就绪',
    state: 'running' as const,
  };
  assert.deepEqual(events.project(event), []);
  assert.equal(
    events.project({ ...event, id: 'invocation:message', text: '模型的回答' })[0]!.content,
    '模型的回答',
  );
});

await test('Main Bot拉取后的提交读取失败单独分类，不误报拉取失败或自检通过', async () => {
  await fixture(async (root) => {
    await assert.rejects(
      inspectRepositorySnapshot(root, { branch: 'main', paths: [] }, new AbortController().signal),
      (error: unknown) =>
        error instanceof MainbotToolFailure && error.code === 'REPOSITORY_VERSION',
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      inspectRepositorySnapshot(root, { branch: 'main', paths: [] }, controller.signal),
      (error: unknown) => error instanceof Error && error.name === 'AbortError',
    );
  });
});

await test('Main Bot提交存在但文件树不可读时返回专属文件树错误', async () => {
  await fixture(async (root) => {
    execFileSync('git', ['init', '-q', '-b', 'main', root]);
    const commit = execFileSync(
      'git',
      ['-C', root, 'hash-object', '-t', 'commit', '-w', '--stdin'],
      {
        input:
          'tree ' +
          '0'.repeat(40) +
          '\nauthor Test <test@example.invalid> 1700000000 +0000\ncommitter Test <test@example.invalid> 1700000000 +0000\n\nfixture\n',
        encoding: 'utf8',
      },
    ).trim();
    execFileSync('git', ['-C', root, 'update-ref', 'refs/heads/main', commit]);
    await assert.rejects(
      inspectRepositorySnapshot(root, { branch: 'main', paths: [] }, new AbortController().signal),
      (error: unknown) => error instanceof MainbotToolFailure && error.code === 'REPOSITORY_INDEX',
    );
  });
});
