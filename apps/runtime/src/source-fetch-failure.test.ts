/** Git失败分类验收；只用合成错误文本，验证可操作分类和任何原文均不回传。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySourceFetch,
  gitCommandDiagnostic,
  gitFailureReason,
  SourceFetchFailure,
  type SourceFetchCode,
} from './source-fetch-failure.js';

await test('Git网络、认证、分支、证书和仓库不可见错误分类明确，未知正文不外泄', () => {
  const samples: [string, SourceFetchCode][] = [
    ['fatal: Could not resolve host: internal.invalid', 'SOURCE_FETCH_DNS'],
    ['fatal: Could not resolve proxy: internal.invalid', 'SOURCE_FETCH_DNS'],
    [
      'fatal: unable to access https://user:secret@example.invalid: Empty reply from server',
      'SOURCE_FETCH_NETWORK',
    ],
    ['Failed to connect to host port 443: Connection refused', 'SOURCE_FETCH_NETWORK'],
    ['error: RPC failed; curl 92 HTTP/2 stream was not closed cleanly', 'SOURCE_FETCH_NETWORK'],
    ['fatal: Authentication failed for https://secret@example.invalid', 'SOURCE_FETCH_AUTH'],
    ['git@internal.invalid: Permission denied (publickey).', 'SOURCE_FETCH_AUTH'],
    ["fatal: couldn't find remote ref refs/heads/missing", 'SOURCE_FETCH_BRANCH'],
    ['SSL certificate problem: unable to get local issuer certificate', 'SOURCE_FETCH_TLS'],
    [
      "fatal: repository 'https://internal.invalid/private.git/' not found",
      'SOURCE_FETCH_NOT_FOUND',
    ],
    ['Connection timed out after 30000 milliseconds', 'SOURCE_FETCH_TIMEOUT'],
    ['unknown synthetic-secret bearer fixture-private', 'SOURCE_FETCH_FAILED'],
    ['fatal: unable to access http://127.0.0.1:4040/x: Failed to connect', 'SOURCE_FETCH_NETWORK'],
    [
      'fatal: unable to access http://127.0.0.1:4010/x: The requested URL returned error: 404',
      'SOURCE_FETCH_NOT_FOUND',
    ],
    ['', 'SOURCE_FETCH_FAILED'],
  ];
  for (const [raw, expected] of samples) {
    const error = new SourceFetchFailure(classifySourceFetch(raw));
    assert.equal(error.code, expected);
    assert.doesNotMatch(error.message, /secret|internal\.invalid|example\.invalid|fixture-private/);
    assert.equal(error.cause, undefined);
    assert.ok(error.message.includes('请'));
  }
  assert.equal(classifySourceFetch('Permission denied', true), 'SOURCE_FETCH_TIMEOUT');
});

await test('命令诊断仅保留固定命令、退出码和分类，拒绝对象伪装与原文注入', () => {
  assert.equal(gitCommandDiagnostic({ operation: ['fetch'], exitCode: 128 }), undefined);
  assert.equal(gitCommandDiagnostic({ operation: 'secret', exitCode: 128 }), undefined);
  assert.equal(gitCommandDiagnostic({ operation: 'fetch', exitCode: -1 }), undefined);
  assert.equal(gitCommandDiagnostic({ operation: 'fetch', exitCode: 4294967296 }), undefined);
  assert.deepEqual(
    gitCommandDiagnostic({
      operation: 'fetch',
      exitCode: 3221225781,
      reason: 'private-secret',
      stderr: 'private-secret',
    }),
    { operation: 'fetch', exitCode: 3221225781, reason: 'UNKNOWN' },
  );
  const error = new SourceFetchFailure().withCommand(
    'fetch',
    128,
    'fatal: cannot run askpass at /private/secret',
  );
  assert.match(error.message, /git fetch/);
  assert.match(error.message, /128/);
  assert.match(error.message, /凭证应答/);
  assert.doesNotMatch(JSON.stringify(error), /private|secret/);
  assert.equal(gitFailureReason('fatal: transport https not allowed'), 'PROTOCOL');
  assert.equal(gitFailureReason('fatal: detected dubious ownership private-secret'), 'OWNERSHIP');
  assert.equal(gitFailureReason('fatal: unable to update url base from redirection'), 'REDIRECT');
});

await test('Windows长路径错误独立分类并保留退出码，不泄漏设备路径', () => {
  const error = new SourceFetchFailure().withCommand(
    'fetch',
    128,
    "fatal: cannot write keep file 'C:/private-fixture/.git/objects/pack/a.keep': Filename too long\nfatal: fetch-pack: invalid index-pack output",
  );
  assert.equal(error.diagnostic?.reason, 'PATH_TOO_LONG');
  assert.equal(error.diagnostic?.exitCode, 128);
  assert.match(error.message, /工作路径过长/);
  assert.doesNotMatch(error.message, /private-fixture|a\.keep|index-pack/);
  assert.equal(gitFailureReason('fatal: cannot mkdir: Permission denied'), 'FILESYSTEM');
});
