/** 发布文件凭证检查入口；用锁定的Secretlint规则扫描Git候选快照，不读取被忽略的本机配置，也不输出命中正文。 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));

/**
 * 检查Git已跟踪和未忽略的待提交文件；工具不可用或扫描失败均阻止通过。
 * @param {string} root Git工作区绝对路径，不为空；不扫描其忽略文件及符号链接指向的内容。
 * @returns {{files: number, findings: Array<{file: string, line: number, rule: string}>}} 文件数与脱敏位置；空findings仅表示已扫描范围未命中预置规则。
 * @throws {Error} Git清单、复制、扫描器执行或结果格式异常时抛出固定提示，不包含正文或凭证。
 */
export function scanRepository(root) {
  const workspace = resolve(root);
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'c2k-secrets-')));
  const snapshot = join(temporary, 'source');
  mkdirSync(snapshot, { mode: 0o700 });
  try {
    const names = execFileSync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      {
        cwd: workspace,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 16 * 1024 * 1024,
      },
    )
      .split('\0')
      .filter(Boolean);
    let files = 0;
    for (const name of new Set(names)) {
      const source = resolve(workspace, name);
      const inside = relative(workspace, source);
      if (
        isAbsolute(inside) ||
        inside === '..' ||
        inside.startsWith('../') ||
        inside.startsWith('..\\')
      )
        throw new Error();
      let stat;
      try {
        // Git仍可能列出被替换目录下的跟踪路径；逐层拒绝链接，避免读取仓库外本机文件。
        let parent = workspace;
        for (const segment of inside.split(sep).slice(0, -1)) {
          parent = join(parent, segment);
          if (lstatSync(parent).isSymbolicLink()) throw new Error();
        }
        stat = lstatSync(source);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      const destination = join(snapshot, name);
      mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
      cpSync(source, destination, { dereference: false });
      files++;
    }
    if (!files) return { files, findings: [] };
    // CLI的JSON包含被扫描正文；报告仅写0600临时文件，避免管道大输出截断及控制台泄漏。
    const report = join(temporary, 'report.json');
    writeFileSync(report, '', { mode: 0o600, flag: 'wx' });
    execFileSync(
      process.execPath,
      [
        join(project, 'node_modules/secretlint/bin/secretlint.js'),
        '**/*',
        '--secretlintrc',
        join(project, '.secretlintrc.json'),
        '--format',
        'json',
        '--output',
        report,
        '--maskSecrets',
        '--no-color',
        '--no-terminalLink',
      ],
      {
        cwd: snapshot,
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 120000,
        maxBuffer: 1024 * 1024,
      },
    );
    // --output遇到规则命中也可能返回0，因此必须读取全部诊断并独立决定门禁结果。
    const results = JSON.parse(readFileSync(report, 'utf8'));
    if (!Array.isArray(results)) throw new Error();
    const findings = [];
    for (const result of results) {
      if (typeof result.filePath !== 'string' || !Array.isArray(result.messages)) throw new Error();
      const file = relative(snapshot, result.filePath);
      if (isAbsolute(file) || file === '..' || file.startsWith('../') || file.startsWith('..\\'))
        throw new Error();
      for (const message of result.messages) {
        if (typeof message.ruleId !== 'string' || !Number.isSafeInteger(message.loc?.start?.line))
          throw new Error();
        findings.push({ file, line: message.loc.start.line, rule: message.ruleId });
      }
    }
    return { files, findings };
  } catch {
    throw new Error('凭证扫描未完成；请检查Git工作区、锁定依赖和扫描器配置。');
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = scanRepository(process.cwd());
    for (const finding of result.findings)
      console.error(`${finding.file}:${finding.line} ${finding.rule}：疑似凭证，正文不回显`);
    console.log(
      `已检查${result.files}个Git候选文件；命中${result.findings.length}项，不读取被忽略的本机状态。`,
    );
    process.exitCode = result.findings.length ? 1 : 0;
  } catch {
    console.error('凭证扫描未完成；请检查Git工作区、锁定依赖和扫描器配置。');
    process.exitCode = 1;
  }
}
