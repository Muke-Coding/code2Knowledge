/** 真实Node IPC背压与尾标验收；只发送合成字节，不读取模型或设备身份。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
await test('1024个16KiB真实IPC片段等待回调后断开，尾标及全部字节到达父进程', async () => {
  const moduleUrl = new URL('./worker-ipc.js', import.meta.url).href;
  const source = `import {sendWorkerMessage} from ${JSON.stringify(moduleUrl)};for(let i=0;i<1024;i++)await sendWorkerMessage({index:i,data:'x'.repeat(16384)});await sendWorkerMessage({done:true});process.disconnect();`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  let count = 0,
    complete = false,
    bytes = 0;
  child.on('message', (message: unknown) => {
    const event = message as {
      /** 合成递增序号，尾标时为空。 */ index?: number;
      /** 合成正文，尾标时为空。 */ data?: string;
      /** 所有片段写完后的尾标。 */ done?: boolean;
    };
    if (event.done) {
      complete = true;
      return;
    }
    assert.equal(event.index, count++);
    bytes += event.data!.length;
  });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 15000);
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert.equal(code, 0);
    assert.equal(count, 1024);
    assert.equal(bytes, 16 * 1024 * 1024);
    assert.equal(complete, true);
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
