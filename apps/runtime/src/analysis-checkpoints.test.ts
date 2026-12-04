/** 本机笔记缓存验收；检查精确输入隔离、过期、破损与链接，测试目录与模拟资产结束后删除。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { withAgentTask, currentAgentTask } from './agent-task-context.js';
import {
  checkpointPath,
  readCheckpoint,
  writeCheckpoint,
  prepareCheckpointDirectory,
} from './analysis-checkpoints.js';
await test('笔记检查点精确匹配输入与任务指纹，破损和过期拒绝复用', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-checkpoint-'));
  try {
    await withAgentTask(async () => {
      const task = currentAgentTask()!;
      task.identityFingerprint = 'actual-projected-identity';
      task.checkpoint = { directory: root, fingerprint: 'sources-config-A' };
      const path = checkpointPath('批次原料')!;
      const files = [{ path: 'batch-notes.md', content: '合成证据笔记' }];
      assert.equal(readCheckpoint(path), undefined);
      writeCheckpoint(path, files);
      assert.deepEqual(readCheckpoint(path), files);
      assert.notEqual(checkpointPath('变化的原料'), path);
      task.checkpoint.fingerprint = 'sources-config-B';
      assert.notEqual(checkpointPath('批次原料'), path);
      writeFileSync(path, 'invalid', { mode: 0o600 });
      assert.equal(readCheckpoint(path), undefined);
      writeCheckpoint(path, files);
      utimesSync(path, new Date(0), new Date(0));
      assert.equal(readCheckpoint(path), undefined);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
await test('检查点不读取符号链接目标；未开启任务缓存时没有持久化路径', () => {
  assert.equal(checkpointPath('input'), undefined);
  if (process.platform === 'win32') return; // Windows符号链接通常需要额外权限，由Windows实机另验。
  const root = mkdtempSync(join(tmpdir(), 'c2k-checkpoint-link-'));
  try {
    const target = join(root, 'target');
    writeFileSync(target, '[]', { mode: 0o600 });
    const path = join(root, 'link');
    symlinkSync(target, path);
    assert.equal(readCheckpoint(path), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('新任务清理其他任务过期笔记和临时文件；缓存目录异常只停用缓存', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-checkpoint-clean-'));
  try {
    const old = prepareCheckpointDirectory(root, 'a'.repeat(36))!;
    const note = join(old, 'a'.repeat(64) + '.json');
    const temporary = note + '.' + 'b'.repeat(36) + '.tmp';
    writeFileSync(note, '[]', { mode: 0o600 });
    writeFileSync(temporary, 'unfinished', { mode: 0o600 });
    utimesSync(note, new Date(0), new Date(0));
    utimesSync(temporary, new Date(0), new Date(0));
    assert.ok(prepareCheckpointDirectory(root, 'c'.repeat(36)));
    assert.equal(existsSync(note), false);
    assert.equal(existsSync(temporary), false);
    const blocked = join(root, 'blocked');
    mkdirSync(blocked, { mode: 0o700 });
    writeFileSync(join(blocked, 'analysis-checkpoints'), 'not-a-directory', { mode: 0o600 });
    assert.equal(prepareCheckpointDirectory(blocked, 'd'.repeat(36)), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
