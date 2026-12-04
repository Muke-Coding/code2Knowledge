/** 安装入口安全回归；使用合成下载器和隔离HOME，不安装真实用户服务，不接触配对凭证。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
/** @param {function} run 隔离安装场景 @returns {void} 测试后清理本轮目录 */
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'c2k-installer-'));
  try {
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const home = join(root, 'home');
    mkdirSync(home);
    run(root, bin, home);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
test('安装包摘要错误时在解压、配对与服务安装之前失败，不输出下载正文', () => {
  fixture((root, bin, home) => {
    writeFileSync(
      join(bin, 'curl'),
      `#!/bin/sh\nwhile [ "$#" -gt 0 ]; do if [ "$1" = '-o' ]; then shift; printf 'synthetic-invalid' > "$1"; fi; shift; done\n`,
      { mode: 0o700 },
    );
    const result = spawnSync(
      '/bin/sh',
      [resolve('apps/web/public/downloads/install.sh'), 'https://example.invalid'],
      { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, encoding: 'utf8' },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /校验失败/);
    assert.equal(existsSync(join(home, '.local/share/code2knowledge/runtime')), false);
    assert.equal(result.stdout.includes('synthetic-invalid'), false);
  });
});
test('已有安装目录不会覆盖；不安全平台URL在网络访问前失败', () => {
  fixture((root, bin, home) => {
    const marker = join(root, 'downloaded');
    writeFileSync(
      join(bin, 'curl'),
      `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)},'called');`,
      { mode: 0o700 },
    );
    const install = join(home, '.local/share/code2knowledge/runtime');
    mkdirSync(install, { recursive: true });
    writeFileSync(join(install, 'keep'), 'keep');
    for (const server of [
      'https://example.invalid',
      'https://user:pass@example.invalid',
      'https://example.invalid/path',
      'http://remote.example.invalid',
    ]) {
      const result = spawnSync(
        '/bin/sh',
        [resolve('apps/web/public/downloads/install.sh'), server],
        { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, encoding: 'utf8' },
      );
      assert.equal(result.status, 1);
      assert.equal(existsSync(marker), false);
      assert.equal(readFileSync(join(install, 'keep'), 'utf8'), 'keep');
    }
  });
});
/** Node损坏或缺失不影响引导，包损坏仍在解压前拒绝；模拟四种系统架构只访问对应平台资产。 */
test('安装器不调用本机Node，按系统架构选择归档，拒绝未知系统', () => {
  fixture((root, bin, home) => {
    const marker = join(root, 'node-called'),
      requests = join(root, 'requests');
    writeFileSync(join(bin, 'node'), `#!/bin/sh\nprintf called > '${marker}'\nexit 99\n`, {
      mode: 0o700,
    });
    writeFileSync(
      join(bin, 'curl'),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${requests}'\nwhile [ "$#" -gt 0 ]; do if [ "$1" = '-o' ]; then shift; printf bad > "$1"; fi; shift; done\n`,
      { mode: 0o700 },
    );
    for (const [os, arch, target] of [
      ['Darwin', 'arm64', 'darwin-arm64'],
      ['Darwin', 'x86_64', 'darwin-x64'],
      ['Linux', 'aarch64', 'linux-arm64'],
      ['Linux', 'x86_64', 'linux-x64'],
    ]) {
      writeFileSync(
        join(bin, 'uname'),
        `#!/bin/sh\nif [ "$1" = '-s' ]; then echo ${os}; else echo ${arch}; fi\n`,
        { mode: 0o700 },
      );
      const result = spawnSync(
        '/bin/sh',
        [resolve('apps/web/public/downloads/install.sh'), 'https://example.invalid'],
        { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home }, encoding: 'utf8' },
      );
      assert.equal(result.status, 1);
      assert.match(result.stderr, /校验失败/);
      assert(readFileSync(requests, 'utf8').includes(`c2k-runtime-${target}.tar.gz`));
    }
    assert.equal(existsSync(marker), false);
    const previous = readFileSync(requests, 'utf8');
    writeFileSync(join(bin, 'uname'), '#!/bin/sh\necho FreeBSD\n', { mode: 0o700 });
    const unsupported = spawnSync(
      '/bin/sh',
      [resolve('apps/web/public/downloads/install.sh'), 'https://example.invalid'],
      { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home }, encoding: 'utf8' },
    );
    assert.match(unsupported.stderr, /暂不支持此系统/);
    assert.equal(readFileSync(requests, 'utf8'), previous);
  });
});
