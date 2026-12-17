/** Codex ACP适配；锁定上游stdio适配器，仅使用设备选定CLI与本次最小配置，不读取宿主项目或传递平台身份。 */
import type { KnowledgeWorkspace } from './knowledge-workspace.js';
import {
  agentTaskDirectory,
  releaseAgentDirectory,
  currentAgentTask,
  freezeAgentIdentity,
} from './agent-task-context.js';

import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stringify as stringifyToml } from 'smol-toml';
import type { AgentSessionRequest } from './agent-session.js';
import {
  codexIdentity,
  codexSafeConfiguration,
  dedicatedKey,
  type GeneratedAsset,
} from './agent-execution.js';
import { agentProvider, type AgentProfile } from './agent-profile.js';
import { platformEnvironment, programInvocation } from './platform-process.js';
import { runAcpSession, type AcpCommand } from './acp-session.js';
import { AgentOutputFailure } from './agent-output.js';
import { AnalysisFailure } from './analysis-failure.js';
/** Codex官方npm包最小元数据；不读取或执行包内其他配置。 */
interface CodexPackageMetadata {
  /** 仅接受官方@openai/codex，用于定位同包原生入口。 */
  name?: string;
}
/**
 * 校验Codex ACP的明确CLI入口；不探测账号或向模型发请求。
 * @param profile 本机选定的Codex配置，平台不得传入可执行命令
 * @returns 支持当前入口；真正身份检查在私有配置准备时执行
 * @throws {AnalysisFailure} 供应商不符或npm包装不能安全解析
 */
export function validateCodexAcpConfiguration(profile: AgentProfile): void {
  if (agentProvider(profile) !== 'codex') throw new AnalysisFailure('CLI_UNAVAILABLE');
  codexAcpExecutable(profile.executable);
}
/**
 * 将Windows官方npm入口解析为已安装的原生Codex，不让上游执行CMD批处理。
 * @param executable 设备发现的CLI绝对路径
 * @param platform 真实操作系统；测试可模拟Windows文件布局
 * @param architecture 真实CPU架构；只支持分发支持的x64和arm64
 * @returns 实际选定CLI的原生入口；POSIX保持已有可执行入口
 * @throws {AnalysisFailure} npm入口不是官方包或找不到对应原生程序；不会使用适配器自带CLI
 */
export function codexAcpExecutable(
  executable: string,
  platform: string = process.platform,
  architecture = process.arch,
): string {
  const invocation = programInvocation(executable, platform);
  if (!invocation.prefix.length) return invocation.executable;
  if (platform !== 'win32' || !['x64', 'arm64'].includes(architecture))
    throw new AnalysisFailure('CLI_UNAVAILABLE');
  try {
    const entry = invocation.prefix[0]!;
    const require = createRequire(entry);
    const manifest = require('../package.json') as CodexPackageMetadata;
    if (manifest.name !== '@openai/codex') throw new Error();
    const target = architecture === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
    const optional = require.resolve('@openai/codex-win32-' + architecture + '/package.json');
    const binary = join(dirname(optional), 'vendor', target, 'bin', 'codex.exe');
    if (!existsSync(binary)) throw new Error();
    return realpathSync(binary);
  } catch {
    throw new AnalysisFailure('CLI_UNAVAILABLE');
  }
}
/**
 * 执行单次无工具Codex ACP会话，结果仍由共享逆向内核校验；不自动改用native。
 * @param request 已授权材料、文件Schema、本地身份、工作目录和取消信号
 * @returns 精确files封套，不代表知识已审核或已发布
 * @throws {AnalysisFailure} 协议、身份、进程、超时或限额失败
 * @throws {AgentOutputFailure} 模型正常结束但业务文件封套不合法
 */
/**
 * 冻结本任务最小身份与固定ACP入口，不启动模型推理。
 * @param request 本机身份、任务目录、取消信号与提示约束
 * @returns 已隔离的命令；调用者须在全部模型请求后关闭并清理目录
 * @throws {Error} 本机入口或身份配置不满足约束
 */
export async function prepareCodexAcp(request: AgentSessionRequest): Promise<AcpCommand> {
  const { profile, directory, signal, schema } = request;
  validateCodexAcpConfiguration(profile);
  const root = await agentTaskDirectory(directory, 'codex');
  try {
    const home = join(root, 'codex');
    await mkdir(home, { mode: 0o700, recursive: true });
    const env: Record<string, string> = {
      ...platformEnvironment(root),
      HOME: root,
      TMPDIR: root,
      PWD: root,
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      CODEX_HOME: home,
      CODEX_PATH: codexAcpExecutable(profile.executable),
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_DATA_HOME: join(root, 'data'),
      XDG_CACHE_HOME: join(root, 'cache'),
      NO_BROWSER: '1',
      INITIAL_AGENT_MODE: 'read-only',
      DISABLE_TELEMETRY: '1',
    };
    const cached = currentAgentTask()?.environments.get(root);
    if (cached) Object.assign(env, cached);
    else {
      const selected =
        profile.mode === 'EXISTING'
          ? await codexIdentity(profile, home)
          : {
              model: profile.model,
              model_provider: 'c2k',
              model_providers: {
                c2k: {
                  name: 'C2K explicit endpoint',
                  base_url: profile.endpoint,
                  wire_api: 'responses',
                  env_key: 'C2K_MODEL_KEY',
                },
              },
            };
      if (profile.mode !== 'EXISTING') env.C2K_MODEL_KEY = dedicatedKey(profile);
      const configuration = codexSafeConfiguration(selected);
      await writeFile(join(home, 'config.toml'), stringifyToml(configuration), {
        mode: 0o600,
        flag: 'w',
      });
      // 受控配置同时覆盖上游session/new，防止适配器默认配置重新打开工具或改变模型出口。
      env.CODEX_CONFIG = JSON.stringify(configuration);
      currentAgentTask()?.environments.set(root, env);
    }
    if (currentAgentTask()?.workspace) env.C2K_KNOWLEDGE_WORKSPACE = currentAgentTask()!.workspace!;
    freezeAgentIdentity(
      env,
      existsSync(join(home, 'auth.json')) ? join(home, 'auth.json') : undefined,
    );
    return {
      executable: process.execPath,
      args: [fileURLToPath(new URL('./codex-acp-entry.js', import.meta.url))],
      env,
      directory: root,
      signal,
      meta: {},
      closeTimeoutMs: 5000,
      messageIdsRequired: true,
      prompt:
        currentAgentTask()?.workspace || currentAgentTask()?.mainbot
          ? request.prompt
          : request.prompt +
            '\n最终只返回单个纯JSON对象，不使用Markdown围栏，不调用工具。JSON Schema：' +
            JSON.stringify(schema),
    };
  } catch (error) {
    await releaseAgentDirectory(root);
    throw error;
  }
}
/**
 * 使用任务内冻结的最小身份执行ACP请求，复用连接并解析完整产物封套。
 * @param request 获准材料、固定Schema、所选本机身份和取消信号
 * @returns 完整files；业务结构与代码证据仍由上层校验
 * @throws {Error} 协议、身份、取消或产物封套不合法
 */
export async function invokeCodexAcp(request: AgentSessionRequest): Promise<GeneratedAsset[]> {
  const command = await prepareCodexAcp(request);
  try {
    const text = await runAcpSession(command);
    const workspace = currentAgentTask()?.workspace;
    if (workspace) {
      const manifest = JSON.parse(await readFile(workspace, 'utf8')) as KnowledgeWorkspace;
      return await Promise.all(
        manifest.outputs.map(async (path) => ({
          path,
          content: await readFile(join(manifest.output, path), 'utf8'),
        })),
      );
    }

    try {
      const value: unknown = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      const data = value as Record<string, unknown>;
      if (
        Object.keys(data).join() !== 'files' ||
        !Array.isArray(data.files) ||
        data.files.some((file: unknown) => {
          if (!file || typeof file !== 'object' || Array.isArray(file)) return true;
          const item = file as Record<string, unknown>;
          return (
            Object.keys(item).sort().join() !== 'content,path' ||
            typeof item.path !== 'string' ||
            typeof item.content !== 'string'
          );
        })
      )
        throw new Error();
      return data.files as GeneratedAsset[];
    } catch {
      throw new AgentOutputFailure();
    }
  } finally {
    await releaseAgentDirectory(command.directory);
  }
}
