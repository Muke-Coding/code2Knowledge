/** 会话附件设备边界验收；使用合成同源响应，不读取企业材料或真实模型身份。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MainbotLease } from '@c2k/contracts';
import { ConnectionFailure } from './connection.js';
import type { StoredDevice } from './store.js';
import { prepareMainbotAttachments } from './mainbot-attachments.js';
const turn = '11111111-1111-4111-8111-111111111111';
const attachment = '22222222-2222-4222-8222-222222222222';
const fixture = {
  available: true,
  sessionId: turn,
  turnId: turn,
  claimToken: 'synthetic',
  systemId: '',
  deviceId: 'device',
  agentId: 'codex',
  sources: [],
  messages: [
    {
      id: turn,
      role: 'user',
      kind: 'message',
      content: '附件测试',
      createdAt: '',
      toolName: '',
      toolCallId: '',
      state: 'done',
      attachments: [
        {
          id: attachment,
          name: '需求.md',
          mimeType: 'text/plain',
          size: Buffer.byteLength('第一行\n第二行\n第三行'),
        },
      ],
    },
  ],
} satisfies MainbotLease;
const device = { server: 'http://127.0.0.1:15173', token: 'synthetic-device' } as StoredDevice;
await test('文档不自动下载，按需读取必须匹配会话ID、分页和租约，网络拒绝不返回缓存', async () => {
  const original = globalThis.fetch;
  let calls = 0,
    denied = false;
  globalThis.fetch = async (url, init) => {
    calls++;
    assert.ok(String(url).endsWith(`/turns/${turn}/attachments/${attachment}`));
    assert.equal(JSON.parse(String(init?.body)).claimToken, 'synthetic');
    return denied
      ? new Response('{}', { status: 403 })
      : Response.json({
          id: attachment,
          data: Buffer.from('第一行\n第二行\n第三行').toString('base64'),
        });
  };
  try {
    const result = await prepareMainbotAttachments(
      device,
      fixture,
      '/synthetic',
      new AbortController().signal,
    );
    assert.equal(calls, 0);
    assert.equal(result.images.length, 0);
    await assert.rejects(result.read({ attachmentId: 'other' }), /不属于当前会话/);
    await assert.rejects(result.read({ attachmentId: attachment, lineCount: 201 }), /行窗口不合法/);
    assert.equal(calls, 0);
    assert.deepEqual(
      (await result.read({ attachmentId: attachment, startLine: 2, lineCount: 1 })).lines,
      ['第二行'],
    );
    denied = true;
    await assert.rejects(
      result.read({ attachmentId: attachment }),
      (error: unknown) => error instanceof ConnectionFailure && error.status === 403,
    );
  } finally {
    globalThis.fetch = original;
  }
});
await test('缺少转换器的历史PDF不会阻断会话，只有明确读取时报可恢复错误', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ id: attachment, data: Buffer.from('%PDF-').toString('base64') });
  try {
    const lease = structuredClone(fixture);
    lease.messages[0]!.attachments[0] = {
      id: attachment,
      name: '需求.pdf',
      mimeType: 'application/pdf',
      size: 5,
    };
    const result = await prepareMainbotAttachments(
      device,
      lease,
      '/synthetic',
      new AbortController().signal,
    );
    assert.equal(result.images.length, 0);
    await assert.rejects(result.read({ attachmentId: attachment }), /MarkItDown/);
  } finally {
    globalThis.fetch = original;
  }
});
await test('当前图片直接转为ACP块，历史图片不重复注入，损坏下载明确失败', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ id: attachment, data: Buffer.from('picture').toString('base64') });
  try {
    const lease = structuredClone(fixture);
    lease.messages[0]!.attachments[0] = {
      id: attachment,
      name: '界面.png',
      mimeType: 'image/png',
      size: 7,
    };
    const result = await prepareMainbotAttachments(
      device,
      lease,
      '/synthetic',
      new AbortController().signal,
    );
    assert.deepEqual(result.images, [{ mimeType: 'image/png', data: 'cGljdHVyZQ==' }]);
    lease.messages[0]!.id = 'older';
    assert.deepEqual(
      (await prepareMainbotAttachments(device, lease, '/synthetic', new AbortController().signal))
        .images,
      [],
    );
    assert.deepEqual((await result.read({ attachmentId: attachment }))._c2kImage, {
      mimeType: 'image/png',
      data: 'cGljdHVyZQ==',
    });
    lease.messages[0]!.id = turn;
    lease.messages[0]!.attachments[0]!.size = 9;
    await assert.rejects(
      prepareMainbotAttachments(device, lease, '/synthetic', new AbortController().signal),
      /下载不完整/,
    );
  } finally {
    globalThis.fetch = original;
  }
});
