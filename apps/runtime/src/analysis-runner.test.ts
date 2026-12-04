/** 真实多来源执行器合成实测；固定CLI替身只验证隔离和协议，不调用模型，不宣称业务逆向成功。 */
import { claudeSdkFixture } from './claude-sdk-fixture.test.js';
import { createAsyncTestServer } from './test-http-server.js';
import { replayExecutionOutboxes } from './execution-outbox.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync as originalWriteFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { saveDevice, type StoredDevice } from './store.js';
import { bindSource } from './source-bindings.js';
import { bindDocuments } from './document-bindings.js';
import { executeAnalysis } from './analysis-runner.js';
import type { AnalysisLease } from '@c2k/contracts';
/** @param file 合成测试文件路径 @param data 建数正文或CLI源码 @param options 本人权限等写入选项 @returns 仅包装合成可执行脚本，普通建数原样写入 */
function writeFileSync(
  file: Parameters<typeof originalWriteFileSync>[0],
  data: Parameters<typeof originalWriteFileSync>[1],
  options?: Parameters<typeof originalWriteFileSync>[2],
): void {
  originalWriteFileSync(file, typeof data === 'string' ? claudeSdkFixture(data) : data, options);
}
/** @param execute 独立测试场景 @param provider 要验收的CLI，默认保留旧Claude行为 @returns 清理设备和全部合成仓库；不写手动验收目录 */
async function fixture(
  execute: (
    home: string,
    root: string,
    lease: AnalysisLease,
    device: StoredDevice,
  ) => Promise<void>,
  provider: 'claude' = 'claude',
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'c2k-analysis-runner-')),
    home = join(root, 'device');
  const device: StoredDevice = {
    id: randomUUID(),
    token: 'synthetic-device-' + 'x'.repeat(26),
    server: 'http://127.0.0.1:1',
    expiresAt: '2099-01-01T00:00:00Z',
  };
  saveDevice(home, device);
  const lease: AnalysisLease = {
    available: true,
    agentId: provider,
    taskId: randomUUID(),
    attemptId: randomUUID(),
    leaseId: randomUUID(),
    fence: 1,
    sourceId: randomUUID(),
    sourceRevision: 0,
    branch: 'main',
    product: 'fixture',
    domain: 'refund',
    scope: '合成协议验收',
    documentsChoice: 'INCLUDE',
    sources: [],
  };
  for (const alias of ['core', 'payments']) {
    const repo = join(root, alias);
    mkdirSync(repo);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    writeFileSync(
      join(repo, 'service.ts'),
      '/** 合成输入，非客户逻辑。 */\nexport const value = 1;\n',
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
      '合成输入',
    ]);
    const id = randomUUID();
    bindSource(home, id, 0, repo);
    lease.sources.push({
      sourceId: id,
      revision: 0,
      alias,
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
  writeFileSync(join(docs, 'spec/PRD.md'), '# 合成PRD\n仅验证多来源协议');
  writeFileSync(join(docs, 'spec/ERD.md'), '# 合成ERD\nEntity → Entity');
  const id = randomUUID();
  bindDocuments(home, id, 0, docs);
  lease.sources.push({
    sourceId: id,
    revision: 0,
    alias: 'design',
    kind: 'DOCUMENT',
    branch: '',
    locator: 'spec',
    directorySelectionId: '',
    paths: [],
  });
  lease.sourceId = lease.sources[0]!.sourceId;
  const secret = join(root, 'model.key');
  writeFileSync(secret, 'synthetic-dedicated-key', { mode: 0o600 });
  const executable = join(root, 'claude-fixture');
  writeFileSync(
    executable,
    `#!${process.execPath}\nconst fs=require('node:fs');if(process.argv.includes('--version')){console.log('2.1.270 (Claude Code)');process.exit(0)}if(Object.values(process.env).some(v=>String(v).includes('synthetic-device-'))||process.env.C2K_RUNTIME_HOME)process.exit(3);let p='';process.stdin.on('data',x=>p+=x);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(join(root, 'started'))},String(process.pid));if(p.includes('WAIT_FOR_CANCEL')){setTimeout(()=>{},60000);return;}const input=JSON.parse(p.slice(p.indexOf('{"product":'),p.indexOf('\\nSkill固定规范：')));if(input.sourceContext.sources.length!==4)process.exit(4);const files=input.templates.map(f=>({...f,content:f.content.replaceAll('需补充','合成结果').replaceAll('尚未分析','未验证业务语义').replace(/(preconditions|steps|data_changes|async_events|failures|compensation): \\[\\]/g,'$1: [合成场景未验证]')}));console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'合成Agent分析输出'}]}}));console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:{files}}));});\n`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(home, 'agent.json'),
    JSON.stringify({
      ...(provider === 'claude' ? {} : { provider }),
      executable,
      version: '2.1.270',
      endpoint: 'http://127.0.0.1:1',
      model: 'synthetic-only',
      secretFile: secret,
    }),
    { mode: 0o600 },
  );
  const local = createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
  });
  await new Promise<void>((done) => local.listen(0, '127.0.0.1', done));
  const localAddress = local.address();
  assert.ok(localAddress && typeof localAddress !== 'string');
  device.server = `http://127.0.0.1:${localAddress.port}`;
  try {
    await execute(home, root, lease, device);
  } finally {
    await new Promise<void>((done) => local.close(() => done()));
    rmSync(root, { recursive: true, force: true });
  }
}
for (const provider of ['claude'] as const) {
  await test(
    provider +
      '：双仓库+PRD/ERD经真实Repomix、子进程、Skill校验后仅父进程上传，输出暂态500重试不丢失任务',
    async () => {
      await fixture(async (home, root, lease, device) => {
        if (provider === 'claude') {
          const executable = join(root, 'claude-fixture');
          // 向SDK注入大量无业务语义的遥测，ACP不向平台转发；仍验证产物和原始ACP诊断完整。
          writeFileSync(
            executable,
            readFileSync(executable, 'utf8').replace(
              'const input=JSON.parse',
              "for(let i=0;i<10000;i++)console.log(JSON.stringify({type:'system',subtype:'thinking_tokens',unused:'x'.repeat(1024)}));const input=JSON.parse",
            ),
          );
        }
        const stages: string[] = [];
        let uploaded = false,
          firstEvent = true;
        const server = createAsyncTestServer(async (request, response) => {
          response.setHeader('Content-Type', 'application/json');
          if (request.url?.endsWith('/events')) {
            if (firstEvent) {
              firstEvent = false;
              response.writeHead(500);
              response.end('{}');
              return;
            }
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(Buffer.from(chunk));
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            assert.deepEqual(Object.keys(data).sort(), [
              'attemptId',
              'data',
              'fence',
              'leaseId',
              'sequence',
              'stream',
            ]);
            assert.equal(data.sequence, stages.length + 1);
            stages.push(Buffer.from(data.data, 'base64').toString('utf8'));
            response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
            return;
          }
          if (request.url?.endsWith('/renew')) {
            response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
            return;
          }
          if (request.url === '/runtime/v1/analyses/complete') {
            const data: Buffer[] = [];
            for await (const chunk of request) data.push(Buffer.from(chunk));
            const body = Buffer.concat(data).toString('utf8');
            assert.match(body, /design-/);
            assert.match(body, /spec\/PRD.md/);
            assert.match(body, /spec\/ERD.md/);
            assert.match(body, /payments/);
            uploaded = true;
            response.writeHead(201);
            response.end(
              JSON.stringify({
                id: randomUUID(),
                digest: 'a'.repeat(64),
                archiveBytes: 100,
                createdAt: new Date().toISOString(),
                mode: 'EXECUTED',
              }),
            );
            return;
          }
          response.end(JSON.stringify({ valid: true, state: 'FAILED' }));
        });
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        device.server = `http://127.0.0.1:${address.port}`;
        try {
          await executeAnalysis(home, device, lease, new AbortController().signal);
          assert.equal(uploaded, true);
          await new Promise((done) => setTimeout(done, 100));
          await replayExecutionOutboxes(home, device);
          assert.ok(stages.length > 0);
          assert.ok(
            stages
              .join('')
              .includes(provider === 'claude' ? '合成Agent分析输出' : '正在接收结构化产物'),
          );
          assert.ok(!stages.join('').includes('structured_output'));
          assert.ok(!stages.join('').includes('未验证业务语义'));
          assert.match(stages[0]!, /设备已领取任务/);
          const logs = stages.join('');
          assert.ok(
            logs.indexOf('正在拉取代码') < logs.indexOf('合成Agent分析输出') ||
              provider !== 'claude',
          );
          assert.match(logs, /正在准备授权材料/);
          assert.match(logs, /正在校验知识产物/);
          assert.match(stages[stages.length - 1]!, /正在上传并等待平台校验/);
          assert.equal(existsSync(join(home, 'jobs', lease.attemptId)), false);
          assert.ok(!logs.includes('thinking_tokens'));
          if (provider === 'claude')
            assert.ok(
              readFileSync(join(home, 'execution-diagnostics', lease.attemptId, 'stdout.log'))
                .length > 0,
            );
        } finally {
          await new Promise<void>((done) => server.close(() => done()));
        }
      }, provider);
    },
  );
}
await test('取消终止独立执行器及合成Claude进程，不上传候选且删除原料目录', async () => {
  await fixture(async (home, root, lease, device) => {
    lease.scope = 'WAIT_FOR_CANCEL';
    const controller = new AbortController();
    const work = executeAnalysis(home, device, lease, controller.signal);
    for (let count = 0; count < 500 && !existsSync(join(root, 'started')); count++)
      await new Promise((done) => setTimeout(done, 20));
    assert.equal(existsSync(join(root, 'started')), true);
    const pid = Number(readFileSync(join(root, 'started'), 'utf8'));
    controller.abort();
    await work;
    assert.throws(() => process.kill(pid, 0));
    assert.equal(existsSync(join(home, 'jobs', lease.attemptId)), false);
  });
});

for (const kind of ['DOCUMENT', 'REPOSITORY'] as const) {
  await test(`运行中${kind}本机许可撤销后续租窗口内终止Claude，不回传旧结果`, async () => {
    await fixture(async (home, root, lease, device) => {
      lease.scope = 'WAIT_FOR_CANCEL';
      let uploads = 0;
      const server = createServer((request, response) => {
        if (request.url?.endsWith('/complete')) uploads++;
        response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      device.server = `http://127.0.0.1:${address.port}`;
      try {
        const work = executeAnalysis(home, device, lease, new AbortController().signal);
        for (let count = 0; count < 500 && !existsSync(join(root, 'started')); count++)
          await new Promise((done) => setTimeout(done, 20));
        assert.equal(existsSync(join(root, 'started')), true);
        const pid = Number(readFileSync(join(root, 'started'), 'utf8'));
        const source = lease.sources.find((value) => value.kind === kind)!;
        rmSync(
          join(home, kind === 'DOCUMENT' ? 'documents' : 'sources', source.sourceId + '.json'),
        );
        await work;
        assert.equal(uploads, 0);
        assert.throws(() => process.kill(pid, 0));
        assert.equal(existsSync(join(home, 'jobs', lease.attemptId)), false);
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
      }
    });
  });
}

await test('拉取过程中仍续租，平台撤销后终止Git，不启动模型或上传并清理私有目录', async () => {
  await fixture(async (home, root, lease, device) => {
    let renewals = 0;
    let uploads = 0;
    let gitRequests = 0;
    const gitServer = createServer((_request, _response) => {
      gitRequests++;
    });
    await new Promise<void>((done) => gitServer.listen(0, '127.0.0.1', done));
    const gitAddress = gitServer.address();
    assert.ok(gitAddress && typeof gitAddress !== 'string');
    lease.sources = [lease.sources[0]!];
    lease.documentsChoice = 'NONE';
    lease.sources[0]!.locator = `http://127.0.0.1:${gitAddress.port}/repo.git`;
    const server = createServer((request, response) => {
      response.setHeader('Content-Type', 'application/json');
      if (request.url?.endsWith('/renew')) renewals++;
      if (request.url?.endsWith('/complete')) uploads++;
      response.end(
        JSON.stringify({ valid: renewals < 2, state: renewals < 2 ? 'RUNNING' : 'CANCELLED' }),
      );
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    device.server = `http://127.0.0.1:${address.port}`;
    try {
      await executeAnalysis(home, device, lease, new AbortController().signal);
      assert.ok(renewals >= 2);
      assert.ok(gitRequests > 0);
      assert.equal(uploads, 0);
      assert.equal(existsSync(join(root, 'started')), false);
      assert.equal(existsSync(join(home, 'jobs', lease.attemptId)), false);
    } finally {
      gitServer.closeAllConnections();
      await new Promise<void>((done) => gitServer.close(() => done()));
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});

await test('日志持续500时任务仍校验并回传候选，日志留本机待补传', async () => {
  await fixture(async (home, _root, lease, device) => {
    let failed = false;
    let uploaded = false;
    const server = createAsyncTestServer(async (request, response) => {
      response.setHeader('Content-Type', 'application/json');
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      if (request.url?.endsWith('/events')) {
        response.writeHead(500);
        response.end('{}');
        return;
      }
      if (request.url?.endsWith('/complete') && request.url.includes('/tasks/')) {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        failed = body.failureCode === 'EXECUTION_LOG_FAILED';
        response.end(JSON.stringify({ valid: true, state: 'FAILED' }));
        return;
      }
      if (request.url === '/runtime/v1/analyses/complete') {
        uploaded = true;
        response.writeHead(201);
        response.end(
          JSON.stringify({
            id: randomUUID(),
            digest: 'a'.repeat(64),
            archiveBytes: 100,
            createdAt: new Date().toISOString(),
            mode: 'EXECUTED',
          }),
        );
        return;
      }
      response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    device.server = `http://127.0.0.1:${address.port}`;
    try {
      await executeAnalysis(home, device, lease, new AbortController().signal);
      assert.equal(failed, false);
      assert.equal(uploaded, true);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }, 'claude');
});

for (const scenario of ['日志失败', '上传前撤销许可'] as const) {
  await test(`最后一条上传日志：${scenario}不改变真实授权与候选结果`, async () => {
    await fixture(async (home, _root, lease, device) => {
      let failed = false;
      let uploaded = false;
      let renewals = 0;
      const server = createAsyncTestServer(async (request, response) => {
        response.setHeader('Content-Type', 'application/json');
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const body = Buffer.concat(chunks).toString('utf8');
        if (request.url?.endsWith('/renew') && ++renewals >= 3 && scenario === '上传前撤销许可') {
          rmSync(join(home, 'agent.json'), { force: true });
        }
        if (request.url?.endsWith('/events')) {
          const event = JSON.parse(body);
          const text = Buffer.from(event.data, 'base64').toString();
          if (text.includes('正在上传并等待平台校验')) {
            if (scenario === '日志失败') {
              response.writeHead(500);
              response.end('{}');
              return;
            }
          }
        }
        if (request.url?.includes('/tasks/') && request.url.endsWith('/complete'))
          failed = JSON.parse(body).failureCode === 'EXECUTION_LOG_FAILED';
        if (request.url === '/runtime/v1/analyses/complete') {
          uploaded = true;
          response.writeHead(201);
          response.end(
            JSON.stringify({
              id: randomUUID(),
              digest: 'a'.repeat(64),
              archiveBytes: 100,
              createdAt: new Date().toISOString(),
              mode: 'EXECUTED',
            }),
          );
          return;
        }
        response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      device.server = `http://127.0.0.1:${address.port}`;
      try {
        await executeAnalysis(home, device, lease, new AbortController().signal);
        assert.equal(uploaded, scenario === '日志失败');
        assert.equal(failed, false);
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
      }
    });
  });
}

await test('平台日志超过旧8MiB额度仍完成候选回传且保留本机诊断', async () => {
  await fixture(async (home, root, lease, device) => {
    const executable = join(root, 'claude-fixture');
    writeFileSync(
      executable,
      readFileSync(executable, 'utf8').replace(
        'const input=JSON.parse',
        "console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'x'.repeat(9*1024*1024)}]}}));const input=JSON.parse",
      ),
    );
    let failure = '',
      uploaded = false;
    const server = createAsyncTestServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      if (request.url?.includes('/tasks/') && request.url.endsWith('/complete'))
        failure = JSON.parse(Buffer.concat(chunks).toString()).failureCode;
      if (request.url === '/runtime/v1/analyses/complete') {
        uploaded = true;
        response.writeHead(201);
        response.end(
          JSON.stringify({
            id: randomUUID(),
            digest: 'a'.repeat(64),
            archiveBytes: 100,
            createdAt: new Date().toISOString(),
            mode: 'EXECUTED',
          }),
        );
        return;
      }
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    device.server = `http://127.0.0.1:${address.port}`;
    try {
      await executeAnalysis(home, device, lease, new AbortController().signal);
      assert.equal(failure, '');
      assert.equal(uploaded, true);
      assert.ok(
        readFileSync(join(home, 'execution-diagnostics', lease.attemptId, 'stdout.log')).length >
          8388608,
      );
      assert.equal(existsSync(join(home, 'jobs', lease.attemptId)), false);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});

await test('拉取失败在模型启动前回传具体分类并追加终态日志，日志拒绝不吞掉失败报告', async () => {
  for (const rejectLog of [false, true]) {
    await fixture(async (home, root, lease, device) => {
      const logs: string[] = [];
      let failure = '';
      const server = createAsyncTestServer(async (request, response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        if (request.url?.startsWith('/repository.git')) {
          response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="synthetic"' });
          response.end();
          return;
        }
        const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (request.url?.endsWith('/events')) {
          const text = Buffer.from(body.data, 'base64').toString('utf8');
          logs.push(text);
          if (rejectLog && text.includes('代码拉取失败')) {
            response.writeHead(500);
            response.end('{}');
            return;
          }
        }
        if (request.url?.endsWith('/complete')) failure = body.failureCode;
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      device.server = `http://127.0.0.1:${address.port}`;
      lease.sources[0]!.locator = `${device.server}/repository.git`;
      try {
        await executeAnalysis(home, device, lease, new AbortController().signal);
        assert.equal(failure, 'SOURCE_FETCH_AUTH');
        assert.ok(logs.some((text) => text.includes('认证或访问权限被拒绝')));
        assert.equal(existsSync(join(root, 'started')), false);
        assert.equal(existsSync(join(home, 'jobs', lease.attemptId)), false);
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
      }
    });
  }
});
