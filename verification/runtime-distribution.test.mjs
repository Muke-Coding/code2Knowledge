/** 设备分发验收；在平台仓库外解压并运行，不读取已配对设备目录或个人模型账号。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
/** 验证归档完整性、仅生产包以及脱离工作区运行的诊断入口；失败不能宣称CLI可独立安装。 */
test('运行时归档校验和一致，隔离解压后无需平台源码或pnpm即可运行', () => {
  const archive = resolve('apps/web/public/downloads/c2k-runtime.tar.gz');
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  assert.equal(
    readFileSync('apps/web/public/downloads/c2k-runtime.sha256', 'utf8').split(' ')[0],
    digest,
  );
  const temporary = mkdtempSync(join(tmpdir(), 'c2k-install-test-'));
  try {
    execFileSync('tar', ['-xzf', archive, '-C', temporary]);
    const cwd = join(temporary, 'runtime');
    validateLinks(cwd, realpathSync(cwd));
    assert(!readdirSync(cwd).includes('src'));
    assert(!readdirSync(join(cwd, 'dist')).some((name) => name.includes('.test.')));
    const bin = join(temporary, 'bin');
    mkdirSync(bin);
    const marker = join(temporary, 'system-node-called');
    writeFileSync(join(bin, 'node'), `#!/bin/sh\nprintf called > '${marker}'\nexit 99\n`, {
      mode: 0o700,
    });
    const output = execFileSync(join(cwd, 'c2k-runtime'), ['doctor'], {
      cwd: temporary,
      env: {
        PATH: bin + ':/usr/bin:/bin',
        HOME: temporary,
        C2K_RUNTIME_HOME: join(temporary, 'private-home'),
      },
      encoding: 'utf8',
    });
    assert.equal(existsSync(marker), false);
    assert.match(output, /true/);
    const nodeRelease = JSON.parse(readFileSync(join(cwd, 'node/release.json'), 'utf8'));
    assert.equal(
      execFileSync(join(cwd, 'node/bin/node'), ['--version'], { encoding: 'utf8' }).trim(),
      'v' + nodeRelease.version,
    );
    assert.match(output, /nodeSupported/);
    const kernel = execFileSync(
      join(cwd, 'node/bin/node'),
      [
        '--input-type=module',
        '-e',
        "await import('@code2knowledge/kernel'); await import('@c2k/contracts'); await import('repomix'); await import('@agentclientprotocol/sdk'); await import('@agentclientprotocol/claude-agent-acp'); console.log('dependencies-ok')",
      ],
      { cwd, encoding: 'utf8' },
    );
    assert.match(kernel, /dependencies-ok/);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

/** @param {string} root 解压目录 @param {string} boundary 实际包根 @returns {void} 软链全部自包含；失败报告由测试拦截，不运行外部文件 */
function validateLinks(root, boundary) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, item.name);
    if (item.isSymbolicLink()) {
      const target = realpathSync(path);
      assert(target === boundary || target.startsWith(boundary + '/'));
    } else if (item.isDirectory()) validateLinks(path, boundary);
  }
}

/** 安装命令失败即止；校验失败或目录已存在时都不能继续执行残留旧运行时。 */

/** 四平台归档都含对应Node、许可证与入口；非本机二进制仅校验内容，不宣称实机可用。 */
test('四种分发归档完整且内置Node目标匹配，不混用构建机Node', () => {
  const release = JSON.parse(readFileSync('scripts/runtime-node-release.json', 'utf8'));
  for (const target of Object.keys(release.assets)) {
    const name = `c2k-runtime-${target}`,
      archive = resolve(`apps/web/public/downloads/${name}.tar.gz`);
    assert.equal(
      createHash('sha256').update(readFileSync(archive)).digest('hex'),
      readFileSync(`apps/web/public/downloads/${name}.sha256`, 'utf8').split(' ')[0],
    );
    const metadata = JSON.parse(
      execFileSync('tar', ['-xOf', archive, 'runtime/node/release.json'], { encoding: 'utf8' }),
    );
    assert.equal(metadata.target, target);
    assert.equal(metadata.version, release.version);
    assert.equal(metadata.upstreamSha256, release.assets[target]);
    // 新增锁定ACP依赖后归档清单超过Node默认1MiB缓冲，仍以16MiB上限拒绝异常清单。
    const entries = execFileSync('tar', ['-tzf', archive], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    assert(entries.includes('runtime/node/bin/node'));
    assert(entries.includes('runtime/node/LICENSE'));
    assert(!/@openai\/codex[^\n]*\/vendor\//.test(entries));
    assert(!/claude-agent-sdk-(darwin|linux|win32)-[^\n]*\/claude(?:\.exe)?\n/.test(entries));
    assert(entries.includes('runtime/dist/codex-acp-entry.js'));
    assert(entries.includes('runtime/dist/claude-acp-entry.js'));
    assert(!entries.includes('runtime/dist/claude-invocation.js'));
    assert(!entries.includes('runtime/dist/agent-protocol.js'));
    assert(!entries.includes('runtime/dist/claude-sdk-fixture.test.js'));
    assert(entries.includes('runtime/c2k-runtime'));
  }
});
