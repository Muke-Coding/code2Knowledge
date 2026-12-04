/** 真实ACP适配器仅握手验证入口；固定版本、独立进程和macOS拒绝策略，不创建模型会话。 */
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

/** 本次评估锁定的上游版本，仅位于忽略目录，不进入运行时分发依赖。 */
const adapters = [
  { name: 'claude', packageName: '@agentclientprotocol/claude-agent-acp', version: '0.113.0' },
  { name: 'codex', packageName: '@agentclientprotocol/codex-acp', version: '2.12.1' },
];
const results = [];
const date = new Date().toISOString();
for (const adapter of adapters) {
  try {
    const root = resolve('.local/acp-evaluation/node_modules', adapter.packageName);
    const installed = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
    if (installed.version !== adapter.version) throw new Error('VERSION');
    results.push(
      check(adapter.name, process.execPath, [resolve(root, 'dist/index.js')], installed.version),
    );
  } catch {
    results.push({
      name: adapter.name,
      version: adapter.version,
      status: 'BLOCKED',
      reason: '缺少锁定版本依赖',
    });
  }
}
results.push(
  process.env.C2K_ACP_OPENCODE_EXECUTABLE
    ? check('opencode', process.env.C2K_ACP_OPENCODE_EXECUTABLE, ['acp'], 'local-install')
    : { name: 'opencode', status: 'NOT_RUN', reason: '未提供原生ACP程序绝对路径' },
);
const report = '.local/acp-evaluation/handshake-results.json';
await writeFile(
  report + '.tmp',
  JSON.stringify(
    {
      date,
      boundary:
        'macOS拒绝网络/securityd；Claude认证CLI替换为false；Codex临时文件凭证；只发initialize',
      results,
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
await rename(report + '.tmp', report);
for (const result of results) console.log(result.name, result.status);
if (results.some((r) => r.status !== 'PASS')) process.exitCode = 1;

/**
 * 在隔离报告子进程执行真实适配器握手，SDK的对端可控诊断不透传控制台。
 * @param {string} name 固定供应商名称，不含用户配置。
 * @param {string} executable 适配器绝对程序，不含模型材料。
 * @param {string[]} args 固定协议参数，不含账号或端点。
 * @param {string} version 锁定npm版本或本机安装标记。
 * @returns {object} 固定状态、协议版本和能力计数；不能代表真实认证或模型通过。
 */
function check(name, executable, args, version) {
  if (process.platform !== 'darwin')
    return { name, version, status: 'BLOCKED', reason: '真实适配器隔离策略仅macOS验证' };
  try {
    const output = execFileSync(
      process.execPath,
      [resolve('verification/acp/adapter-worker.mjs'), executable, ...args],
      {
        env: { PATH: '/usr/bin:/bin' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 1024 * 1024,
        timeout: 25000,
      },
    );
    const result = JSON.parse(output);
    return { name, version, ...result };
  } catch {
    return { name, version, status: 'FAIL', reason: '隔离握手进程失败；原始诊断不外发' };
  }
}
