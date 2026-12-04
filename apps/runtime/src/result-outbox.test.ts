/** 持久成果回传故障测试；使用合成知识包和回环HTTP，不调用模型或真实设备身份。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { persistResult, submitResult, replayResults } from './result-outbox.js';
import { createAsyncTestServer } from './test-http-server.js';
import type { StoredDevice } from './store.js';
await test('结果网络失败留盘，ACK丢失后跨进程同包补传；不同设备隔离、失效尝试保留诊断', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-result-outbox-'));
  let mode = 'offline',
    uploads = 0;
  const bodies: Buffer[] = [];
  const candidate = {
    id: randomUUID(),
    digest: 'a'.repeat(64),
    archiveBytes: 100,
    createdAt: new Date().toISOString(),
    mode: 'EXECUTED',
  };
  const server = createAsyncTestServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString();
    bodies.push(Buffer.from(body.substring(body.indexOf('name="receipt"'))));
    uploads++;
    if (mode === 'offline') {
      response.writeHead(500);
      response.end('{}');
    } else if (mode === 'lost') {
      response.destroy();
    } else if (mode === 'rejected') {
      response.writeHead(409);
      response.end('{}');
    } else {
      response.writeHead(201, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(candidate));
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const device: StoredDevice = {
    id: randomUUID(),
    token: 'synthetic-only',
    server: `http://127.0.0.1:${address.port}`,
    expiresAt: '2099-01-01T00:00:00Z',
  };
  const identity = {
    taskId: randomUUID(),
    attemptId: randomUUID(),
    leaseId: randomUUID(),
    fence: 1,
    deviceId: device.id,
    server: device.server,
  };
  try {
    writeFileSync(join(root, 'result.zip'), 'synthetic-package');
    writeFileSync(join(root, 'bindings.json'), '[]');
    const directory = persistResult(root, identity, root);
    assert.equal(await submitResult(directory, device), 'pending');
    assert.ok(existsSync(directory));
    mode = 'lost';
    assert.equal(await submitResult(directory, device), 'pending');
    await replayResults(root, { ...device, id: randomUUID() });
    assert.equal(uploads, 2);
    mode = 'ok';
    const script = `import {replayResults} from ${JSON.stringify(new URL('./result-outbox.js', import.meta.url).href)};await replayResults(${JSON.stringify(root)},${JSON.stringify(device)});`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: 'ignore',
    });
    assert.equal(
      await new Promise<number | null>((done, reject) => {
        child.once('error', reject);
        child.once('close', done);
      }),
      0,
    );
    assert.equal(uploads, 3);
    assert.equal(existsSync(directory), false);
    for (const body of bodies) {
      assert.ok(body.includes(identity.attemptId));
      assert.ok(body.includes('synthetic-package'));
    }
    const rejected = persistResult(root, { ...identity, attemptId: randomUUID() }, root);
    mode = 'rejected';
    await replayResults(root, device);
    assert.ok(existsSync(rejected + '.rejected'));
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(root, { recursive: true, force: true });
  }
});
