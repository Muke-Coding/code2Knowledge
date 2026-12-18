/** Windows ACP启动契约验收；在非Windows只验证私有描述和固定桥接，不冒充Job实机通过。 */
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareAcpProcess, windowsAcpJobScript } from './acp-windows-job.js';

await test('Windows Job描述仅投影启动字段，中文路径使用UTF8且清理幂等', async () => {
  const root = await mkdtemp(join(tmpdir(), 'c2k-acp-job-'));
  try {
    const command = {
      executable: 'C:\\设备 目录\\node.exe',
      args: ['文件 中文.js', '"&操作'],
      directory: root,
      env: { KEY: 'synthetic-private-value' },
      prompt: 'synthetic-private-material',
    };
    const launch = await prepareAcpProcess(command, 'win32');
    const entries = await readdir(root);
    assert.equal(entries.length, 1);
    const script = await readFile(join(root, entries[0]!, 'job.ps1'));
    assert.deepEqual([...script.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.equal(script.subarray(3).toString('utf8'), windowsAcpJobScript);
    const description = await readFile(join(root, entries[0]!, 'command.json'), 'utf8');
    const parsed = JSON.parse(description) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), ['args', 'directory', 'executable', 'parentPid']);
    assert.equal(parsed.executable, command.executable);
    assert.deepEqual(parsed.args, command.args);
    assert.ok(!description.includes('synthetic-private'));
    assert.ok(launch.args.includes('-NonInteractive'));
    assert.ok(windowsAcpJobScript.includes('Get-Content -Raw -Encoding UTF8'));
    assert.ok(windowsAcpJobScript.includes('AssignProcessToJobObject'));
    assert.ok(windowsAcpJobScript.includes('0x08000004'));
    await launch.cleanup();
    await launch.cleanup();
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test('POSIX保持直接程序与独立参数，不生成Windows桥接文件', async () => {
  const launch = await prepareAcpProcess(
    { executable: '/usr/bin/node', args: ['a b.js'], directory: '/tmp' },
    'linux',
  );
  assert.equal(launch.executable, '/usr/bin/node');
  assert.deepEqual(launch.args, ['a b.js']);
  await launch.cleanup();
});

await test(
  'Windows PowerShell 编译 Job 并通过原始管道返回子进程输出',
  { skip: process.platform !== 'win32' },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'c2k-设备 '));
    try {
      const launch = await prepareAcpProcess({
        executable: process.execPath,
        args: ['-e', 'process.stdout.write(process.argv[1])', '中文 参数'],
        directory: root,
      });
      const output = execFileSync(launch.executable, launch.args, {
        encoding: 'utf8',
        timeout: 30000,
      });
      assert.equal(output, '中文 参数');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
