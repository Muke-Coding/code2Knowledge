/** 设备本地边界与协议回归；仅隔离临时目录/合成HTTP，不读取用户凭证或真实仓库。 */
import { test, mock } from 'node:test';
import { syncBuiltinESMExports } from 'node:module';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, chmodSync, symlinkSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { serverOrigin, pair, heartbeat } from './connection.js';
import { saveDevice, readDevice, requireUnpaired, privateDirectory } from './store.js';
import { status } from './daemon.js';

await test('平台origin仅HTTPS或显式本机回环HTTP，拒绝凭证/重定向目标路径', () => {
  assert.equal(serverOrigin('http://127.0.0.1:18080'), 'http://127.0.0.1:18080');
  for (const input of [
    'http://example.com',
    'http://localhost:18080',
    // 合成URL凭证仅验证拒绝边界；片段不含真实账号或部署秘密。
    'https://' + ['fixture', 'synthetic-only'].join(':') + '@example.com',
    'https://example.com/path',
    'https://example.com?q=1',
  ])
    assert.throws(() => serverOrigin(input));
});
await test('设备目录权限、符号链接与不可覆盖，状态不泄露凭证', () => {
  const directory = mkdtempSync(join(tmpdir(), 'c2k-runtime-'));
  try {
    const device = {
      server: 'http://127.0.0.1:18080',
      id: '00000000-0000-0000-0000-000000000001',
      token: 'x'.repeat(43),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
    saveDevice(directory, device);
    assert.deepEqual(readDevice(directory), device);
    assert.throws(() => saveDevice(directory, device));
    assert.throws(() => requireUnpaired(directory));
    assert.deepEqual(status(directory), { configured: true, running: false });
    assert.equal(JSON.stringify(status(directory)).includes(device.token), false);
    chmodSync(join(directory, 'device.json'), 0o644);
    assert.throws(() => readDevice(directory));
    chmodSync(join(directory, 'device.json'), 0o600);
    const link = join(directory, 'link');
    symlinkSync(directory, link);
    assert.throws(() => privateDirectory(link));
    const wide = join(directory, 'wide');
    mkdirSync(wide, { mode: 0o755 });
    chmodSync(wide, 0o755);
    assert.throws(() => privateDirectory(wide));
    assert.equal(readFileSync(join(directory, 'device.json'), 'utf8').includes(device.token), true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
await test('真实合成HTTP验证协议成功、额外字段、重定向及有界响应', async () => {
  let mode = 'ok';
  const server = createServer((request, response) => {
    if (mode === 'redirect') {
      response.writeHead(302, { Location: 'http://127.0.0.1:1/' });
      response.end();
      return;
    }
    if (mode === 'oversize') {
      response.end('x'.repeat(8193));
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/runtime/v1/pair')
      response.end(
        JSON.stringify({
          id: '00000000-0000-0000-0000-000000000001',
          token: 'x'.repeat(43),
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          ...(mode === 'extra' ? { secret: 'forbidden' } : {}),
        }),
      );
    else
      response.end(
        JSON.stringify({
          id: '00000000-0000-0000-0000-000000000001',
          status: 'ONLINE',
          serverTime: new Date().toISOString(),
        }),
      );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('合成端口无效');
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    const result = await pair(origin, 'a'.repeat(43), '合成设备');
    assert.equal(result.token.length, 43);
    assert.equal((await heartbeat(origin, result.token)).status, 'ONLINE');
    for (const failure of ['extra', 'redirect', 'oversize']) {
      mode = failure;
      await assert.rejects(pair(origin, 'a'.repeat(43), '合成设备'));
    }
  } finally {
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
  }
});

// 已配对时必须在读取输入前给出明确恢复说明，不能假装进入配对输入，也不能覆盖本地身份。
await test('重复配对无需输入即返回明确恢复说明，原凭证保持不变', () => {
  const directory = mkdtempSync(join(tmpdir(), 'c2k-already-paired-'));
  try {
    const device = {
      server: 'http://127.0.0.1:18080',
      id: '00000000-0000-0000-0000-000000000001',
      token: 'x'.repeat(43),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
    saveDevice(directory, device);
    const result = spawnSync(
      process.execPath,
      [new URL('./cli.js', import.meta.url).pathname, 'connect', '--server', device.server],
      {
        env: { ...process.env, C2K_RUNTIME_HOME: directory },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        timeout: 5000,
      },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /当前设备目录已配对/);
    assert.match(result.stderr, /service install/);
    assert.equal(result.stdout.includes('配对码'), false);
    assert.equal(result.stderr.includes(device.token), false);
    assert.deepEqual(readDevice(directory), device);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** 心跳读取当前执行模块的构建文件；缺失或异常不伪造版本且保持旧设备接入。 */
await test('心跳上报执行包构建身份且不冒用原安装目录', async () => {
  const original = fs.readFileSync;
  let mode = 'valid';
  const reader = mock.method(fs, 'readFileSync', (...args: Parameters<typeof fs.readFileSync>) => {
    if (args[0] instanceof URL && args[0].href.endsWith('/build.json')) {
      assert.equal(args[0].href, new URL('../build.json', import.meta.url).href);
      if (mode === 'missing') throw Error('missing');
      return JSON.stringify({
        id: mode === 'valid' ? 'a'.repeat(64) : 'invalid',
        builtAt: 1797823597410,
      });
    }
    return Reflect.apply(original, fs, args);
  });
  syncBuiltinESMExports();
  const headers: Headers[] = [];
  const request = mock.method(globalThis, 'fetch', (_url: unknown, options: RequestInit) => {
    headers.push(new Headers(options.headers));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: '11111111-1111-4111-8111-111111111111',
          status: 'ONLINE',
          serverTime: new Date().toISOString(),
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
  });
  try {
    for (const value of ['valid', 'missing', 'invalid']) {
      mode = value;
      await heartbeat('https://platform.example.test', 'T'.repeat(43));
    }
    assert.equal(headers[0]!.get('X-C2K-Build'), 'a'.repeat(64));
    assert.equal(headers[0]!.get('X-C2K-Built-At'), '1797823597410');
    for (const value of headers.slice(1)) assert.equal(value.has('X-C2K-Build'), false);
  } finally {
    request.mock.restore();
    reader.mock.restore();
    syncBuiltinESMExports();
  }
});
