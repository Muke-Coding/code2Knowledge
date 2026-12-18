/** 后台生命周期真实子进程验收；仅使用临时私有设备与合成HTTP，不读取个人凭证或模型。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { saveDevice } from './store.js';
import { start, status, stop } from './daemon.js';

/** CLI测试结果仅保留固定输出，禁止断言时回显设备秘密。 */
interface Result {
  /** 操作退出码；非零表示未启动。 */
  code: number;
  /** 仅供泄露断言，不打印内容。 */
  output: string;
}
/** @param home 隔离设备私有根 @param args 无秘密的CLI参数 @returns 父CLI退出码与输出；后台子进程须由测试finally停止 @throws {Error} CLI无法启动或25秒未退出时失败 */
async function cli(home: string, args: string[]): Promise<Result> {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./cli.js', import.meta.url)), ...args],
    { env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    output += String(chunk);
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 25000);
  try {
    return await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve({ code: code ?? 1, output }));
    });
  } finally {
    clearTimeout(timer);
  }
}
/** @param predicate 无副作用的当前状态检查 @param limit 最长等待毫秒，默认8秒 @returns 条件满足 @throws {Error} 超时仍不满足则失败 */
async function until(predicate: () => boolean, limit = 8000): Promise<void> {
  const end = Date.now() + limit;
  while (!predicate()) {
    assert.ok(Date.now() < end, '生命周期状态等待超时');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

await test(
  '后台CLI退出后持续心跳，重复启动拒绝、停止清锁、可重启，输出无凭证',
  { timeout: 45000 },
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'c2k-background-'));
    const id = randomUUID(),
      token = 'b'.repeat(43);
    let pulses = 0;
    const server = createServer((request, response) => {
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/runtime/v1/heartbeat') {
        pulses++;
        response.end(
          JSON.stringify({ id, status: 'ONLINE', serverTime: new Date().toISOString() }),
        );
      } else if (request.url === '/runtime/v1/tasks/claim')
        response.end(
          JSON.stringify({
            available: false,
            taskId: '',
            attemptId: '',
            leaseId: '',
            fence: 0,
            sourceId: '',
            sourceRevision: 0,
            branch: '',
            locator: '',
          }),
        );
      else if (request.url === '/runtime/v1/analyses/claim')
        response.end(
          JSON.stringify({
            available: false,
            agentId: '',
            taskId: '',
            attemptId: '',
            leaseId: '',
            fence: 0,
            sourceId: '',
            sourceRevision: 0,
            branch: '',
            product: '',
            domain: '',
            scope: '',
            documentsChoice: '',
            sources: [],
          }),
        );
      else {
        response.writeHead(404);
        response.end('{}');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    try {
      saveDevice(home, {
        id,
        token,
        server: `http://127.0.0.1:${address.port}`,
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      });
      const result = await cli(home, ['start', '--background']);
      assert.equal(result.code, 0);
      assert.equal(result.output.includes(token), false);
      assert.equal(status(home).running, true);
      const initial = pulses;
      await until(() => pulses > initial, 14000);
      assert.equal((await cli(home, ['start', '--background'])).code, 1);
      assert.equal(status(home).running, true);
      assert.equal((await cli(home, ['stop'])).code, 0);
      await until(() => !existsSync(join(home, 'running')));
      assert.equal((await cli(home, ['start', '--background'])).code, 0);
      assert.equal((await cli(home, ['start', '--background', '--once'])).code, 2);
    } finally {
      try {
        stop(home);
        await until(() => !existsSync(join(home, 'running')));
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        rmSync(home, { recursive: true, force: true });
      }
    }
  },
);

await test(
  '未配对、401和握手超时拒绝后台成功，并清理子进程锁；并发启动仅一个接管',
  { timeout: 45000 },
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'c2k-background-failure-'));
    const id = randomUUID();
    let mode = 'reject';
    const server = createServer((request, response) => {
      if (mode === 'offline') {
        response.writeHead(503);
        response.end('{}');
        return;
      }
      if (mode === 'reject') {
        response.writeHead(401);
        response.end('{}');
        return;
      }
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/runtime/v1/heartbeat')
        response.end(
          JSON.stringify({ id, status: 'ONLINE', serverTime: new Date().toISOString() }),
        );
      else if (request.url === '/runtime/v1/tasks/claim')
        response.end(
          JSON.stringify({
            available: false,
            taskId: '',
            attemptId: '',
            leaseId: '',
            fence: 0,
            sourceId: '',
            sourceRevision: 0,
            branch: '',
            locator: '',
          }),
        );
      else if (request.url === '/runtime/v1/analyses/claim')
        response.end(
          JSON.stringify({
            available: false,
            agentId: '',
            taskId: '',
            attemptId: '',
            leaseId: '',
            fence: 0,
            sourceId: '',
            sourceRevision: 0,
            branch: '',
            product: '',
            domain: '',
            scope: '',
            documentsChoice: '',
            sources: [],
          }),
        );
      else {
        response.writeHead(404);
        response.end('{}');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    try {
      assert.equal((await cli(home, ['start', '--background'])).code, 1);
      saveDevice(home, {
        id,
        token: 'c'.repeat(43),
        server: `http://127.0.0.1:${address.port}`,
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      });
      assert.equal((await cli(home, ['start', '--background'])).code, 1);
      await until(() => !existsSync(join(home, 'running')));
      mode = 'offline';
      assert.equal((await cli(home, ['start', '--background'])).code, 1);
      await until(() => !existsSync(join(home, 'running')));
      mode = 'online';
      const results = await Promise.all([
        cli(home, ['start', '--background']),
        cli(home, ['start', '--background']),
      ]);
      assert.deepEqual(results.map((result) => result.code).sort(), [0, 1]);
      assert.equal(status(home).running, true);
      mode = 'reject';
      await until(() => !existsSync(join(home, 'running')), 14000);
    } finally {
      try {
        stop(home);
        await until(() => !existsSync(join(home, 'running')));
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        rmSync(home, { recursive: true, force: true });
      }
    }
  },
);

await test(
  '后台接管前禁止领取，父CLI断开时退出清锁；异步领取返回后不继续执行',
  { timeout: 15000 },
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'c2k-background-handoff-'));
    const id = randomUUID(),
      controller = new AbortController();
    const paths: string[] = [];
    let delay = false;
    const server = createServer((request, response) => {
      paths.push(request.url ?? '');
      if (request.url === '/runtime/v1/heartbeat') {
        response.setHeader('Content-Type', 'application/json');
        response.end(
          JSON.stringify({ id, status: 'ONLINE', serverTime: new Date().toISOString() }),
        );
      } else if (delay && request.url === '/runtime/v1/readiness/claim') {
        controller.abort();
        setTimeout(() => {
          response.writeHead(404);
          response.end('{}');
        }, 100);
      } else {
        response.writeHead(404);
        response.end('{}');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    let child: ReturnType<typeof spawn> | undefined;
    try {
      saveDevice(home, {
        id,
        token: 'd'.repeat(43),
        server: `http://127.0.0.1:${address.port}`,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      });
      child = spawn(
        process.execPath,
        [fileURLToPath(new URL('./background-entry.js', import.meta.url))],
        {
          env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        },
      );
      const exited = new Promise((resolve) => child?.once('exit', resolve));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('未收到就绪握手')), 5000);
        child?.once('message', (message) => {
          clearTimeout(timer);
          assert.equal(message, 'ready');
          resolve();
        });
      });
      // 扫描独立于接管，不要求握手后 300ms 内完成 ACP 探测。
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.deepEqual(
        paths.filter((path) => path !== '/runtime/v1/inventory'),
        ['/runtime/v1/heartbeat'],
      );
      child.disconnect();
      await exited;
      assert.equal(existsSync(join(home, 'running')), false);
      paths.length = 0;
      delay = true;
      await start(home, false, { signal: controller.signal });
      // 握手后的独立Mainbot通道可并发领取；取消后不得出现重复领取或正式任务执行。
      assert.deepEqual(
        paths.filter(
          (path) => path !== '/runtime/v1/mainbot/claim' && path !== '/runtime/v1/inventory',
        ),
        ['/runtime/v1/heartbeat', '/runtime/v1/readiness/claim'],
      );
      assert.ok(paths.filter((path) => path === '/runtime/v1/mainbot/claim').length <= 1);
      assert.equal(existsSync(join(home, 'running')), false);
    } finally {
      controller.abort();
      child?.kill('SIGTERM');
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(home, { recursive: true, force: true });
    }
  },
);
