/** 日志旁路验收；超过历史累计额度不杀任务，HTTP失败可按游标重放且不跨设备补传。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createAsyncTestServer } from './test-http-server.js';
import { ExecutionOutbox, replayExecutionOutboxes } from './execution-outbox.js';
import { ExecutionDiagnostics } from './execution-diagnostics.js';
import type { StoredDevice } from './store.js';
await test('超过8192片和8MiB后持续写入，500后恢复补传、重放幂等且身份隔离', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-outbox-'));
  let available = false;
  const received = new Map<number, string>();
  const server = createAsyncTestServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    response.setHeader('Content-Type', 'application/json');
    if (!available) {
      response.writeHead(500);
      response.end('{}');
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    received.set(body.sequence, body.data);
    response.end(JSON.stringify({ valid: true, state: 'RUNNING' }));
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
  try {
    const identity = {
      taskId: randomUUID(),
      attemptId: randomUUID(),
      leaseId: randomUUID(),
      fence: 1,
      deviceId: device.id,
      server: device.server,
    };
    const outbox = new ExecutionOutbox(root, device, identity);
    const data = Buffer.alloc(1100, 120).toString('base64');
    for (let index = 0; index < 8200; index++) outbox.append('stdout', data);
    await outbox.flush();
    assert.equal(received.size, 0);
    available = true;
    await replayExecutionOutboxes(root, { ...device, id: randomUUID() });
    assert.equal(received.size, 0);
    for (let index = 0; index < 42; index++) await replayExecutionOutboxes(root, device);
    assert.equal(received.size, 8200);
    assert.equal(received.get(8200), data);
    await replayExecutionOutboxes(root, device);
    assert.equal(received.size, 8200);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(root, { recursive: true, force: true });
  }
});
await test('原始诊断超过128MiB时轮转保留文件，不影响任务继续追加', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-diagnostic-'));
  const attempt = randomUUID();
  try {
    const diagnostics = new ExecutionDiagnostics(root, attempt);
    const data = Buffer.alloc(16384, 120).toString('base64');
    for (let index = 0; index < 8300; index++) diagnostics.append('stdout', data);
    diagnostics.close();
    const directory = join(root, 'execution-diagnostics', attempt);
    const logs = readdirSync(directory).filter((name) => name.startsWith('stdout'));
    assert.equal(logs.length, 4);
    assert.ok(
      logs.reduce((bytes, name) => bytes + statSync(join(directory, name)).size, 0) <=
        64 * 1024 * 1024,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
