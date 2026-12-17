/** 使用合成下载响应验证更新边界，不访问设备或真实平台。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { stage, target } from './service-update.js';
await test('拒绝跨架构、损坏归档和降级，同版本不下载，不携带凭证', async () => {
  const root = await mkdtemp(join(tmpdir(), 'c2k-update-'));
  const current = { id: 'a'.repeat(64), builtAt: 2 };
  const release = { ...current, target, sha256: 'b'.repeat(64) };
  const paths: string[] = [];
  /** 模拟公开下载请求。
   * @param url 下载地址
   * @param options 请求选项
   * @returns 合成清单或不完整归档响应
   */
  const request: typeof fetch = async (url, options) => {
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.headers, undefined);
    paths.push(String(url));
    return String(url).endsWith('.json') ? Response.json(release) : new Response('incomplete');
  };
  /** 检查指定平台的更新边界。
   * @param server 测试平台地址
   * @returns 更新检查结果
   */
  const check = (server = 'https://example.invalid') =>
    stage(server, root, current, new AbortController().signal, request);
  try {
    await check('http://example.invalid');
    assert.equal(paths.length, 0);
    await check();
    release.id = 'c'.repeat(64);
    release.builtAt = 1;
    await check();
    assert.equal(paths.length, 2);
    release.builtAt = 3;
    release.target = 'wrong';
    await assert.rejects(check(), /清单/);
    release.target = target;
    await assert.rejects(check(), /摘要/);
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
