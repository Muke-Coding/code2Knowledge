/** macOS真实launchd合成验收；只安装临时私有目录的独立标签，finally卸载，不读取个人设备或模型配置。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { servicePlan } from './service-plan.js';
import { manageService } from './service.js';
import { saveDevice } from './store.js';
/** @param predicate 当前可观察状态，不输出凭证 @param limit 等待上限毫秒 @returns 条件满足 @throws {Error} 超时失败且由调用者finally回收服务 */
async function until(predicate: () => boolean | Promise<boolean>, limit = 25000): Promise<void> {
  const end = Date.now() + limit;
  while (!(await predicate())) {
    assert.ok(Date.now() < end, '真实服务状态超时');
    await new Promise((done) => setTimeout(done, 200));
  }
}

await test(
  '真实launchd安装、终端退出、模拟重载恢复、崩溃拉起、认证失效停止和卸载保留许可',
  { timeout: 100000 },
  async () => {
    assert.equal(process.platform, 'darwin', '本验收须在已图形登录的macOS单独执行');
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'c2k-launchd-live-')));
    const id = randomUUID();
    let pulses = 0,
      rejected = false;
    const server = createServer((request, response) => {
      response.setHeader('Content-Type', 'application/json');
      if (rejected) {
        response.writeHead(401);
        response.end('{}');
        return;
      }
      if (request.url === '/runtime/v1/heartbeat') {
        pulses++;
        response.end(
          JSON.stringify({ id, status: 'ONLINE', serverTime: new Date().toISOString() }),
        );
      } else {
        response.writeHead(404);
        response.end('{}');
      }
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const plan = servicePlan({
      home,
      userHome: homedir(),
      node: realpathSync(process.execPath),
      entry: fileURLToPath(new URL('./service-entry.js', import.meta.url)),
      path: process.env.PATH ?? '',
      platform: process.platform,
    });
    try {
      saveDevice(home, {
        id,
        token: 'f'.repeat(43),
        server: `http://127.0.0.1:${address.port}`,
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });
      writeFileSync(join(home, 'permission-sentinel'), 'synthetic', { mode: 0o600 });
      // 真实安装CLI退出后再等待服务心跳，避免把同一进程内函数返回冒充终端退出。
      const installer = spawn(
        process.execPath,
        [fileURLToPath(new URL('./cli.js', import.meta.url)), 'service', 'install'],
        { env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home }, stdio: 'ignore' },
      );
      const exit = await new Promise<number>((done, reject) => {
        installer.once('error', reject);
        installer.once('exit', (code) => done(code ?? 1));
      });
      assert.equal(exit, 0);
      const result = await manageService(home, 'status');
      assert.equal(result.installed, true);
      assert.equal(result.autostart, 'login');
      await until(() => pulses > 0);
      const initial = pulses;
      await until(() => pulses > initial, 15000);
      assert.equal(readFileSync(plan.file, 'utf8').includes('f'.repeat(43)), false);
      await manageService(home, 'install');
      // bootout/bootstrap模拟OS重新加载持久配置，不重启用户电脑；不能把这一场景描述为实际重启验收。
      await manageService(home, 'stop');
      assert.equal((await manageService(home, 'status')).running, false);
      const before = pulses;
      await manageService(home, 'start');
      await until(() => pulses > before);
      const first = JSON.parse(readFileSync(join(home, 'running/process.json'), 'utf8')) as {
        /** 合成进程号，仅本测试用于故障注入。 */
        pid: number;
        /** 当前进程随机实例，用来区分恢复进程。 */
        instance: string;
      };
      // 仅杀本测试刚读取且仍属于本测试私有目录的合成进程，验证launchd的意外退出拉起。
      process.kill(first.pid, 'SIGKILL');
      await until(() => {
        try {
          const next = JSON.parse(readFileSync(join(home, 'running/process.json'), 'utf8')) as {
            /** 合成进程号，仅本测试用于故障注入。 */
            pid: number;
            /** 当前进程随机实例，用来区分恢复进程。 */
            instance: string;
          };
          return next.instance !== first.instance && pulses > before + 1;
        } catch {
          return false;
        }
      }, 35000);
      rejected = true;
      await until(() => !existsSync(join(home, 'running')), 15000);
      const count = pulses;
      await new Promise((done) => setTimeout(done, 17000));
      assert.equal(pulses, count);
      assert.equal(existsSync(join(home, 'running')), false);
      await manageService(home, 'uninstall');
      assert.equal(existsSync(plan.file), false);
      assert.equal(existsSync(join(home, 'device.json')), true);
      assert.equal(existsSync(join(home, 'permission-sentinel')), true);
    } finally {
      try {
        await manageService(home, 'uninstall');
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
        rmSync(home, { recursive: true, force: true });
      }
    }
  },
);
