/** 远程来源实测：隔离Git HTTP远端和自动拉取；验证设备凭证助手可用，不连接客户托管商或个人Git账号。 */
import { diffScope, inspectChanges } from './incremental.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  chmodSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { diagnoseGit } from './git-diagnostics.js';
import { MainbotRepositories } from './mainbot-repositories.js';
import { SourceFetchFailure } from './source-fetch-failure.js';
import { saveDevice } from './store.js';
import {
  bindRemote,
  remoteBinding,
  fetchRemote,
  fetchSource,
  unbindRemote,
  remoteUrl,
} from './remote-sources.js';

await test('设备专用HTTP凭证拉取main固定提交，不修改原工作区，错URL/鉴权/取消失败且不继承全局helper', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-remote-'));
  const repo = join(root, 'origin.git'),
    home = join(root, 'device');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(
    join(repo, 'flow.ts'),
    '/** 合成业务，无客户代码。 */\nexport const refund = true;',
  );
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/detail.ts'), 'export const detail = true;');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', [
    '-C',
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-qm',
    '合成提交',
  ]);
  const expected = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  execFileSync('git', ['-C', repo, 'config', 'http.receivepack', 'false']);
  const backend = join(
    execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
    'git-http-backend',
  );
  let unavailable = false;
  const children = new Set<ReturnType<typeof spawn>>();
  // 测试CGI只服务私有合成根；专用Basic身份独立于平台Bearer，错误请求不打印鉴权头。
  const server = createServer((request, response) => {
    if (unavailable) {
      response.writeHead(503).end();
      return;
    }
    if (
      request.headers.authorization !==
      'Basic ' + Buffer.from('device:synthetic-secret').toString('base64')
    ) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="fixture"' });
      response.end();
      return;
    }
    const url = new URL(request.url!, 'http://127.0.0.1');
    const child = spawn(backend, [], {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: request.method,
        CONTENT_TYPE: request.headers['content-type'] ?? '',
        REMOTE_USER: 'device',
        SERVER_PROTOCOL: 'HTTP/1.1',
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    children.add(child);
    child.once('close', () => children.delete(child));
    request.pipe(child.stdin!);
    let head = Buffer.alloc(0),
      started = false;
    child.stdout!.on('data', (part: Buffer) => {
      if (started) {
        response.write(part);
        return;
      }
      head = Buffer.concat([head, part]);
      const index = head.indexOf('\r\n\r\n');
      if (index < 0) return;
      const headers = head.subarray(0, index).toString().split('\r\n');
      for (const header of headers) {
        const colon = header.indexOf(':');
        if (colon > 0) {
          const name = header.slice(0, colon),
            value = header.slice(colon + 1).trim();
          if (name.toLowerCase() === 'status') response.statusCode = Number(value.split(' ')[0]);
          else response.setHeader(name, value);
        }
      }
      started = true;
      response.write(head.subarray(index + 4));
    });
    child.stdout!.once('end', () => response.end());
    child.once('error', () => {
      response.statusCode = 500;
      response.end();
    });
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('测试端口不可用');
    const url = `http://127.0.0.1:${address.port}/origin.git`;
    saveDevice(home, {
      id: '11111111-1111-1111-1111-111111111111',
      server: 'http://127.0.0.1:18080',
      token: 'T'.repeat(43),
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const credentials = join(root, 'credential.json');
    writeFileSync(
      credentials,
      JSON.stringify({ username: 'device', password: 'synthetic-secret' }),
      { mode: 0o600 },
    );
    const sourceId = '22222222-2222-2222-2222-222222222222';
    bindRemote(home, sourceId, 1, url, credentials);
    const binding = remoteBinding(home, sourceId)!;
    const job = join(root, 'job');
    mkdirSync(job, { mode: 0o700 });
    const fetched = await fetchRemote(binding, 'main', job, new AbortController().signal, url);
    assert.equal(
      execFileSync('git', ['-C', fetched, 'rev-parse', 'refs/heads/main'], {
        encoding: 'utf8',
      }).trim(),
      expected,
    );
    assert.equal(existsSync(join(fetched, 'flow.ts')), false);
    assert.equal(
      execFileSync('git', ['-C', repo, 'branch', '--show-current'], { encoding: 'utf8' }).trim(),
      'main',
    );
    execFileSync('git', ['-C', repo, 'branch', 'master']);
    const masterJob = join(root, 'master-job');
    mkdirSync(masterJob, { mode: 0o700 });
    const master = await fetchRemote(
      binding,
      'master',
      masterJob,
      new AbortController().signal,
      url,
    );
    assert.equal(
      execFileSync('git', ['-C', master, 'rev-parse', 'refs/heads/master'], {
        encoding: 'utf8',
      }).trim(),
      expected,
    );
    // 自动来源不读取平台凭证，仅使用当前设备 HOME 下的 Git credential helper。
    const gitHome = join(root, 'git-home');
    mkdirSync(gitHome);
    const credentialHelper = join(gitHome, 'credential-helper.sh');
    writeFileSync(
      credentialHelper,
      '#!/bin/sh\nprintf "username=device\npassword=synthetic-secret\n"\n',
      { mode: 0o700 },
    );
    chmodSync(credentialHelper, 0o700);
    writeFileSync(join(gitHome, '.gitconfig'), `[credential]\n\thelper = !${credentialHelper}\n`);
    const autoJob = join(root, 'auto-job');
    mkdirSync(autoJob, { mode: 0o700 });
    const auto = await fetchSource(sourceId, url, 'main', autoJob, new AbortController().signal, {
      ...process.env,
      HOME: gitHome,
      GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
    });
    assert.equal(
      execFileSync('git', ['-C', auto, 'rev-parse', 'refs/heads/main'], {
        encoding: 'utf8',
      }).trim(),
      expected,
    );
    // 同一主机不同仓库分别保存凭证；必须按完整 URL 匹配配置并传入路径。
    const pathJob = join(root, 'path-credential-job');
    mkdirSync(pathJob, { mode: 0o700 });
    writeFileSync(
      credentialHelper,
      '#!/bin/sh\n[ "$GCM_INTERACTIVE" = Never ] || exit 1\ninput=$(cat)\ncase "$input" in *"path=origin.git"*) printf "username=device\npassword=synthetic-secret\n";; *) exit 1;; esac\n',
      { mode: 0o700 },
    );
    writeFileSync(
      join(gitHome, '.gitconfig'),
      `[credential]\n\tuseHttpPath = true\n[credential "${url}"]\n\thelper = !${credentialHelper}\n`,
    );
    const scoped = await fetchSource(sourceId, url, 'main', pathJob, new AbortController().signal, {
      ...process.env,
      HOME: gitHome,
      GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
    });
    assert.equal(
      execFileSync('git', ['-C', scoped, 'rev-parse', 'refs/heads/main'], {
        encoding: 'utf8',
      }).trim(),
      expected,
    );
    const diagnostics = await diagnoseGit(url, 'main', () => {}, {
      ...process.env,
      HOME: gitHome,
      GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
    });
    assert.equal(diagnostics.ok, true);
    assert.equal(diagnostics.stage, 'COMPLETE');
    assert.equal('commit' in diagnostics && diagnostics.commit, expected);
    assert.ok('fileCount' in diagnostics && Number(diagnostics.fileCount) >= 1);
    assert.doesNotMatch(JSON.stringify(diagnostics), /synthetic-secret|password=/);
    const branchDiagnostics = await diagnoseGit(url, 'missing-fixture-branch', () => {}, {
      ...process.env,
      HOME: gitHome,
      GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
    });
    assert.equal(branchDiagnostics.ok, false);
    assert.equal(branchDiagnostics.stage, 'TRANSFER');
    assert.equal(branchDiagnostics.code, 'SOURCE_FETCH_BRANCH');
    assert.equal(
      'diagnostic' in branchDiagnostics && branchDiagnostics.diagnostic?.operation,
      'fetch',
    );
    assert.equal('diagnostic' in branchDiagnostics && branchDiagnostics.diagnostic?.exitCode, 128);
    const askPassMarker = join(root, 'askpass-invoked');
    const askPass = join(root, 'askpass.sh');
    writeFileSync(askPass, `#!/bin/sh\ntouch '${askPassMarker}'\nexit 1\n`, { mode: 0o700 });
    appendFileSync(join(gitHome, '.gitconfig'), `[core]\n\taskPass = ${askPass}\n`);
    const otherJob = join(root, 'wrong-path-job');
    mkdirSync(otherJob, { mode: 0o700 });
    await assert.rejects(
      fetchSource(
        sourceId,
        url.replace('/origin.git', '/other.git'),
        'main',
        otherJob,
        new AbortController().signal,
        {
          ...process.env,
          HOME: gitHome,
          GIT_ASKPASS: askPass,
          SSH_ASKPASS: askPass,
          GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
          GIT_CONFIG_NOSYSTEM: '1',
        },
      ),
      (error: unknown) =>
        error instanceof SourceFetchFailure &&
        error.code === 'SOURCE_FETCH_AUTH' &&
        error.stage === 'TRANSFER',
    );
    writeFileSync(
      credentialHelper,
      '#!/bin/sh\nprintf "username=device\npassword=synthetic-secret\n"\n',
      { mode: 0o700 },
    );
    assert.equal(existsSync(askPassMarker), false);
    writeFileSync(join(gitHome, '.gitconfig'), `[credential]\n\thelper = !${credentialHelper}\n`);
    // 实测Mainbot相同工具链：真实Git传输、列目录、搜索及读取；失败后同一轮可以重试。
    const botJob = join(root, 'mainbot-job');
    mkdirSync(botJob, { mode: 0o700 });
    const repositories = new MainbotRepositories(
      [
        {
          sourceId,
          alias: 'fixture',
          directorySelectionId: '',
          kind: 'REPOSITORY',
          locator: url,
          branch: 'main',
          paths: [],
          revision: 1,
        },
      ],
      botJob,
      new AbortController().signal,
      {
        ...process.env,
        HOME: gitHome,
        GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
        GIT_CONFIG_NOSYSTEM: '1',
      },
    );
    unavailable = true;
    await assert.rejects(repositories.call('inspect_repository', { sourceId }), SourceFetchFailure);
    unavailable = false;
    const listing = await repositories.call('inspect_repository', { sourceId });
    assert.deepEqual(listing.files, ['flow.ts', 'src/detail.ts']);
    assert.equal(listing.commit, expected);
    // 两层随机目录合计不超过18字符，避免再次用多层UUID耗尽Windows路径空间。
    const attempts = readdirSync(botJob);
    assert.equal(attempts.length, 1);
    const snapshots = readdirSync(join(botJob, attempts[0]!));
    assert.equal(snapshots.length, 1);
    assert.ok(join(attempts[0]!, snapshots[0]!).length <= 18);
    assert.deepEqual(
      (await repositories.call('inspect_repository', { sourceId, prefix: 'src/' })).files,
      ['src/detail.ts'],
    );
    const search = await repositories.call('search_repository', { sourceId, query: 'refund' });
    assert.equal((search.matches as Array<Record<string, string>>)[0]!.path, 'flow.ts');
    const file = await repositories.call('read_repository_file', { sourceId, path: 'flow.ts' });
    assert.equal(
      (file.lines as Array<Record<string, string>>).some((line) =>
        line.content?.includes('refund'),
      ),
      true,
    );
    assert.deepEqual(
      (await repositories.call('inspect_repository', { sourceId, prefix: '.' })).files,
      ['flow.ts', 'src/detail.ts'],
    );

    // 合成远端连续两次更新：检查返回的目标必须固定，正式拉取不随最新分支移动。
    const environment = {
      ...process.env,
      HOME: gitHome,
      GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
    };
    const source = {
      sourceId,
      alias: 'fixture',
      directorySelectionId: '',
      kind: 'REPOSITORY' as const,
      locator: url,
      branch: 'main',
      paths: ['src'],
      revision: 1,
    };
    const claim = {
      available: true,
      requestId: sourceId,
      leaseId: sourceId,
      base: { fixture: expected },
      sources: [source],
    };
    const signal = new AbortController().signal;
    assert.equal((await inspectChanges(home, claim, signal, environment)).state, 'CURRENT');
    // 敏感路径沿用选材边界，不进入变化清单或Agent输入。
    writeFileSync(join(repo, 'src/.env'), 'SYNTHETIC=fixture');
    execFileSync('git', ['-C', repo, 'add', '-f', 'src/.env']);
    execFileSync('git', ['-C', repo, 'mv', 'src/detail.ts', 'src/renamed.ts']);
    execFileSync('git', ['-C', repo, 'mv', 'flow.ts', 'src/import.ts']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      '移动文件',
    ]);
    const changed = await inspectChanges(home, claim, signal, environment);
    assert.equal(changed.state, 'CHANGED');
    assert.equal(changed.changedFiles, 2);
    const pinned = changed.targets.fixture!;
    writeFileSync(join(repo, 'src/renamed.ts'), 'newer');
    execFileSync('git', ['-C', repo, 'rm', 'src/import.ts']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qam',
      '修改并删除',
    ]);
    const next = await inspectChanges(
      home,
      { ...claim, base: { fixture: pinned } },
      signal,
      environment,
    );
    assert.equal(next.changedFiles, 2);
    assert.notEqual(next.targets.fixture, pinned);
    const pinnedRoot = join(root, 'pinned');
    mkdirSync(pinnedRoot);
    const pinnedRepo = await fetchSource(sourceId, url, 'main', pinnedRoot, signal, environment, {
      base: expected,
      target: pinned,
    });
    assert.equal(
      execFileSync('git', ['-C', pinnedRepo, 'rev-parse', 'refs/heads/main'], {
        encoding: 'utf8',
      }).trim(),
      pinned,
    );
    const changes = await diffScope(pinnedRepo, pinnedRoot, source, expected, pinned, signal);
    assert.deepEqual(
      changes.find((c) => c.kind === 'R'),
      { kind: 'R', previous: 'fixture/src/detail.ts', path: 'fixture/src/renamed.ts' },
    );
    assert.deepEqual(
      changes.find((c) => c.kind === 'A'),
      { kind: 'A', path: 'fixture/src/import.ts' },
    );
    assert.equal(
      (
        await inspectChanges(
          home,
          { ...claim, base: { fixture: 'b'.repeat(40) } },
          signal,
          environment,
        )
      ).state,
      'CALIBRATE',
    );
    assert.equal(
      (
        await inspectChanges(
          home,
          { ...claim, sources: [{ ...source, paths: ['outside'] }] },
          signal,
          environment,
        )
      ).state,
      'CURRENT',
    );
    // 真实Git通过合成HTTP服务验证分支与认证错误，凭证不得出现在异常中。
    const branchJob = join(root, 'missing-branch');
    mkdirSync(branchJob, { mode: 0o700 });
    await assert.rejects(
      fetchSource(sourceId, url, 'missing', branchJob, new AbortController().signal, {
        ...process.env,
        HOME: gitHome,
        GIT_CONFIG_GLOBAL: join(gitHome, '.gitconfig'),
        GIT_CONFIG_NOSYSTEM: '1',
      }),
      { code: 'SOURCE_FETCH_BRANCH' },
    );
    const authJob = join(root, 'missing-auth');
    mkdirSync(authJob, { mode: 0o700 });
    await assert.rejects(
      fetchSource(sourceId, url, 'main', authJob, new AbortController().signal, {
        ...process.env,
        HOME: gitHome,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      }),
      { code: 'SOURCE_FETCH_AUTH' },
    );
    await assert.rejects(
      fetchRemote(
        binding,
        'main',
        job,
        new AbortController().signal,
        url.replace('origin.git', 'other.git'),
      ),
    );
    const abort = new AbortController();
    abort.abort();
    const cancelled = join(root, 'cancel');
    mkdirSync(cancelled, { mode: 0o700 });
    await assert.rejects(fetchRemote(binding, 'main', cancelled, abort.signal, url));
    writeFileSync(credentials, JSON.stringify({ username: 'device', password: 'wrong' }), {
      mode: 0o600,
    });
    const denied = join(root, 'denied');
    mkdirSync(denied, { mode: 0o700 });
    await assert.rejects(fetchRemote(binding, 'main', denied, new AbortController().signal, url));
    assert.throws(() => remoteUrl('https://user:secret@example.invalid/repo.git'));
    assert.throws(() => remoteUrl('file:///tmp/repo.git'));
    assert.throws(() => remoteUrl('http://example.invalid/repo.git'));
    // 凭证已删除时也要能撤销；后续凭证恢复不得复活旧许可，重复撤销保持幂等。
    rmSync(credentials);
    unbindRemote(home, sourceId);
    writeFileSync(
      credentials,
      JSON.stringify({ username: 'device', password: 'restored-fixture' }),
      { mode: 0o600 },
    );
    assert.equal(remoteBinding(home, sourceId), null);
    unbindRemote(home, sourceId);
  } finally {
    for (const child of children) child.kill('SIGKILL');
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

await test('缺少Git可控返回工具错误，预先取消不启动Git', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-no-git-'));
  try {
    await assert.rejects(
      fetchSource(
        '11111111-1111-4111-8111-111111111111',
        'https://example.invalid/a.git',
        'main',
        root,
        new AbortController().signal,
        { PATH: root },
      ),
      { code: 'SOURCE_FETCH_TOOL' },
    );
    const signal = new AbortController();
    signal.abort();
    const cancelled = join(root, 'cancelled');
    mkdirSync(cancelled);
    await assert.rejects(
      fetchSource(
        '11111111-1111-4111-8111-111111111111',
        'https://example.invalid/a.git',
        'main',
        cancelled,
        signal.signal,
        { PATH: root },
      ),
      { name: 'AbortError' },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
