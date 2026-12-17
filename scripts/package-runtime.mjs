/** 设备运行时离线分发入口；仅打包已构建程序及锁定生产依赖，不读取本机设备配置、模型密钥或客户仓库。 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  symlinkSync,
  realpathSync,
  copyFileSync,
  chmodSync,
  existsSync,
  cpSync,
  lstatSync,
  statSync,
  renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
const temporary = mkdtempSync(join(tmpdir(), 'c2k-runtime-dist-'));
const directory = join(temporary, 'runtime');
const output = resolve('apps/web/public/downloads');
const release = JSON.parse(
  readFileSync(new URL('./runtime-node-release.json', import.meta.url), 'utf8'),
);
const cache = resolve('.local/runtime-node-cache');
/**
 * 获取锁定的官方Node归档并按仓库固定摘要校验；缓存损坏即拒绝，不执行下载文件。
 * @param {string} target 白名单系统和架构键，不接受任意URL。
 * @returns {string} 经SHA256校验的本地归档路径。
 * @throws {Error} 网络、归档缺失或摘要不匹配时停止构建，不替换已发布包。
 */
function nodeArchive(target) {
  const name = `node-v${release.version}-${target}.${target.startsWith('win-') ? 'zip' : 'tar.gz'}`;
  const archive = join(cache, name);
  mkdirSync(cache, { recursive: true });
  if (!existsSync(archive)) {
    const partial = archive + '.partial';
    try {
      execFileSync(
        'curl',
        [
          '--proto',
          '=https',
          '--proto-redir',
          '=https',
          '--max-redirs',
          '3',
          '--retry',
          '3',
          '--retry-delay',
          '2',
          '--connect-timeout',
          '15',
          '--max-time',
          '600',
          '-fSL',
          `https://nodejs.org/dist/v${release.version}/${name}`,
          '-o',
          partial,
        ],
        { stdio: 'inherit' },
      );
      copyFileSync(partial, archive);
    } finally {
      rmSync(partial, { force: true });
    }
  }
  if (
    createHash('sha256').update(readFileSync(archive)).digest('hex') !==
    (release.assets[target] ?? release.windowsAssets[target])
  )
    throw new Error(`Node归档摘要不匹配：${target}；请删除缓存后重新构建`);
  return archive;
}

/**
 * 删除运行时自带测试；不跟随依赖符号链接，不删第三方许可证或运行所需文件。
 * @param root 本轮临时部署目录，不允许传入用户运行时数据目录。
 * @returns 清理完成，无业务返回。
 */
function removeTests(root) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    if (item.name === 'node_modules') continue;
    const path = join(root, item.name);
    if (item.isDirectory()) removeTests(path);
    else if (item.name.includes('.test.')) rmSync(path);
  }
}
/**
 * 检查所有软链实际目标在本分发根内；不跟随软链递归，防止自引用环和构建机路径泄漏。
 * @param root 当前遍历目录。
 * @param boundary 已规范化的临时分发根。
 * @returns 验证完成，无业务返回。
 * @throws {Error} 任意链接悬空或越界时拒绝打包。
 */
function validateLinks(root, boundary) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, item.name);
    if (item.isSymbolicLink()) {
      const target = realpathSync(path);
      if (target !== boundary && !target.startsWith(boundary + '/'))
        throw new Error('分发依赖包含外部链接');
    } else if (item.isDirectory()) validateLinks(path, boundary);
  }
}
/**
 * 移除SDK可选的构建机Claude及Codex二进制；适配器只允许调用设备明确选择的CLI。
 * @param root 本轮临时部署目录，不允许传入源码依赖或用户安装目录。
 * @returns 保留包元数据、许可证与链接，仅删除可选CLI文件。
 */
function removeBundledAgentCli(root) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    if (!item.isDirectory() || item.isSymbolicLink()) continue;
    const path = join(root, item.name);
    const manifest = join(path, 'package.json');
    if (
      existsSync(manifest) &&
      /^@anthropic-ai\/claude-agent-sdk-(darwin|linux|win32)-/.test(
        JSON.parse(readFileSync(manifest, 'utf8')).name ?? '',
      )
    ) {
      rmSync(join(path, 'claude'), { force: true });
      rmSync(join(path, 'claude.exe'), { force: true });
    } else if (
      existsSync(manifest) &&
      /^@openai\/codex(?:-(?:darwin|linux|win32)-.+)?$/.test(
        JSON.parse(readFileSync(manifest, 'utf8')).name ?? '',
      )
    ) {
      rmSync(join(path, 'vendor'), { recursive: true, force: true });
    } else removeBundledAgentCli(path);
  }
}
try {
  execFileSync(
    'pnpm',
    ['--filter', '@c2k/runtime', 'deploy', '--legacy', '--prod', '--offline', directory],
    { stdio: 'inherit' },
  );
  removeTests(join(directory, 'dist'));
  removeBundledAgentCli(directory);
  // 相同运行时代码与依赖不因 Web 重建反复升级。时间戳只用于阻止旧发布覆盖新版本。
  const fingerprint = createHash('sha256');
  for (const path of [
    'pnpm-lock.yaml',
    'scripts/runtime-node-release.json',
    'scripts/runtime-windows-bootstrap.cjs',
    'apps/runtime/package.json',
    ...['apps/runtime/dist', 'packages/contracts/dist'].flatMap((root) =>
      readdirSync(root, { recursive: true })
        .sort()
        .map((name) => join(root, name))
        .filter((file) => statSync(file).isFile() && !file.endsWith('.test.js')),
    ),
  ]) {
    fingerprint.update(path).update('\0').update(readFileSync(path));
  }
  const build = { id: fingerprint.digest('hex'), builtAt: Date.now() };
  writeFileSync(join(directory, 'build.json'), JSON.stringify(build));
  // pnpm传统部署的自引用会指回构建工作区；替换为包内相对根，移除仅包管理器使用的本机路径元信息。
  const self = join(directory, 'node_modules/.pnpm/node_modules/@c2k/runtime');
  rmSync(self, { force: true });
  symlinkSync('../../../..', self);
  for (const metadata of [
    'pnpm-lock.yaml',
    'node_modules/.modules.yaml',
    'node_modules/.pnpm/lock.yaml',
    'node_modules/.pnpm-workspace-state-v1.json',
  ])
    rmSync(join(directory, metadata), { force: true });
  validateLinks(directory, realpathSync(directory));
  // 各平台共用纯JS/WASM依赖；Node二进制和许可证独立装入，构建机Node不进入分发包。
  const launcher =
    '#!/bin/sh\n# 设备统一入口：只使用包内Node，不修改用户默认版本。\nset -eu\nc2k_root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nPATH="$c2k_root/node/bin:$PATH"\nexport PATH\nexec "$c2k_root/node/bin/node" "$c2k_root/dist/cli.js" "$@"\n';
  writeFileSync(join(directory, 'c2k-runtime'), launcher, { mode: 0o755 });
  const instructions =
    'Code2Knowledge设备运行时\n内置固定Node；设备需要Git和任务所选AI CLI。macOS使用launchd，Linux使用glibc与systemd用户服务。\n在解压目录执行 ./c2k-runtime doctor、./c2k-runtime connect --server https://平台地址、./c2k-runtime service install。\n服务保存包内Node绝对路径；保留安装目录，使用HTTPS时服务会在空闲时自动升级，保留设备数据。\n第三方Node许可证在node/LICENSE；模型凭证不包含在包内。\n';
  writeFileSync(join(directory, 'INSTALL.txt'), instructions);
  mkdirSync(output, { recursive: true });
  // 全部目标先在临时目录生成，失败不发布一半的平台包。
  const artifacts = [];
  for (const target of Object.keys(release.assets)) {
    const extracted = join(temporary, 'node-extracted');
    mkdirSync(extracted);
    execFileSync('tar', ['-xzf', nodeArchive(target), '-C', extracted, '--strip-components=1']);
    const embedded = join(directory, 'node');
    mkdirSync(join(embedded, 'bin'), { recursive: true });
    copyFileSync(join(extracted, 'bin/node'), join(embedded, 'bin/node'));
    chmodSync(join(embedded, 'bin/node'), 0o755);
    copyFileSync(join(extracted, 'LICENSE'), join(embedded, 'LICENSE'));
    writeFileSync(
      join(embedded, 'release.json'),
      JSON.stringify({ version: release.version, target, upstreamSha256: release.assets[target] }) +
        '\n',
    );
    rmSync(extracted, { recursive: true });
    const name = `c2k-runtime-${target}.tar.gz`,
      archive = join(temporary, name);
    execFileSync('tar', ['--no-xattrs', '-czf', archive, '-C', temporary, 'runtime'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    const bytes = readFileSync(archive),
      sha256 = createHash('sha256').update(bytes).digest('hex');
    const checksum = join(temporary, `c2k-runtime-${target}.sha256`);
    writeFileSync(checksum, `${sha256}  ${name}\n`);
    artifacts.push({ target, name, archive, checksum });
    rmSync(embedded, { recursive: true });
    console.log(`运行时分发包：${target}，${bytes.length}字节，内置Node ${release.version}`);
  }
  for (const target of Object.keys(release.windowsAssets)) {
    const staging = join(temporary, target);
    mkdirSync(staging);
    const windows = join(staging, 'runtime');
    const links = [];
    // ZIP不携带pnpm软链；记录经validateLinks验证的包内目录目标，Windows入口创建junction。
    /** @param {string} source 本次部署目录内文件 @returns {boolean} 普通节点复制，目录连接只记入清单 */
    function includeWindowsFile(source) {
      const stat = lstatSync(source);
      if (!stat.isSymbolicLink()) return true;
      const targetPath = realpathSync(source);
      if (!statSync(targetPath).isDirectory()) throw new Error('Windows包不支持文件软链');
      links.push({
        link: relative(directory, source).replaceAll('\\', '/'),
        target: relative(realpathSync(directory), targetPath).replaceAll('\\', '/') || '.',
      });
      return false;
    }
    cpSync(directory, windows, { recursive: true, filter: includeWindowsFile });
    // 缩短pnpm物理目录名，避免Windows PowerShell 5.1解压触及传统路径长度边界；模块身份由各自package.json决定。
    const store = join(windows, 'node_modules/.pnpm');
    const shortened = new Map();
    for (const [index, name] of readdirSync(store).sort().entries()) {
      if (name === 'node_modules' || !lstatSync(join(store, name)).isDirectory()) continue;
      const short = 'p' + index;
      renameSync(join(store, name), join(store, short));
      shortened.set(name, short);
    }
    /** @param {string} value 包根相对依赖路径 @returns 缩短物理存储名后的包内相对路径，不改变外部模块名 */
    function shortPath(value) {
      const parts = value.split('/');
      if (parts[0] === 'node_modules' && parts[1] === '.pnpm' && shortened.has(parts[2]))
        parts[2] = shortened.get(parts[2]);
      return parts.join('/');
    }
    for (const link of links) {
      link.link = shortPath(link.link);
      link.target = shortPath(link.target);
    }
    if (links.some((link) => link.target.startsWith('..') || link.link.startsWith('..')))
      throw new Error('Windows依赖清单越界');
    writeFileSync(join(windows, 'runtime-links.json'), JSON.stringify(links));
    copyFileSync(
      new URL('./runtime-windows-bootstrap.cjs', import.meta.url),
      join(windows, 'runtime-windows-bootstrap.cjs'),
    );
    writeFileSync(
      join(windows, 'c2k-runtime.cmd'),
      '@echo off\r\nsetlocal\r\nset "PATH=%~dp0node;%PATH%"\r\n"%~dp0node\\node.exe" "%~dp0runtime-windows-bootstrap.cjs"\r\nif errorlevel 1 exit /b 1\r\n"%~dp0node\\node.exe" "%~dp0dist\\cli.js" %*\r\nexit /b %errorlevel%\r\n',
    );
    const extracted = join(staging, 'upstream');
    mkdirSync(extracted);
    execFileSync('unzip', ['-q', nodeArchive(target), '-d', extracted]);
    const upstream = join(extracted, `node-v${release.version}-${target}`);
    const embedded = join(windows, 'node');
    mkdirSync(embedded);
    copyFileSync(join(upstream, 'node.exe'), join(embedded, 'node.exe'));
    copyFileSync(join(upstream, 'LICENSE'), join(embedded, 'LICENSE'));
    writeFileSync(
      join(embedded, 'release.json'),
      JSON.stringify({
        version: release.version,
        target,
        upstreamSha256: release.windowsAssets[target],
      }) + '\n',
    );
    const name = `c2k-runtime-${target}.zip`,
      archive = join(temporary, name);
    execFileSync('zip', ['-qr', archive, 'runtime'], { cwd: staging });
    const checksum = join(temporary, `c2k-runtime-${target}.sha256`);
    writeFileSync(
      checksum,
      createHash('sha256').update(readFileSync(archive)).digest('hex') + `  ${name}\n`,
    );
    artifacts.push({ target, name, archive, checksum });
    console.log(`运行时分发包：${target}，内置Node ${release.version}`);
  }
  for (const artifact of artifacts) {
    copyFileSync(artifact.archive, join(output, artifact.name));
    writeFileSync(
      join(output, `c2k-runtime-${artifact.target}.json`),
      JSON.stringify({
        ...build,
        target: artifact.target,
        sha256: readFileSync(artifact.checksum, 'utf8').split(' ')[0],
      }),
    );
    copyFileSync(artifact.checksum, join(output, `c2k-runtime-${artifact.target}.sha256`));
  }
  // 同机旧下载地址兼容保留；新安装器始终按目标平台选择命名归档。
  const host = artifacts.find(
    (artifact) => artifact.target === `${process.platform}-${process.arch}`,
  );
  if (host) {
    copyFileSync(host.archive, join(output, 'c2k-runtime.tar.gz'));
    const sha256 = createHash('sha256').update(readFileSync(host.archive)).digest('hex');
    writeFileSync(join(output, 'c2k-runtime.sha256'), `${sha256}  c2k-runtime.tar.gz\n`);
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
