/** 设备就绪诊断；使用本机Git权限拉取代码，不调用模型，不上传配置、仓库或材料正文，临时内容无论成功失败均清理。 */
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { kernelCompatibility, readAnalysisGuidelines } from '@code2knowledge/kernel';
import type { Readiness, ReadinessCheck } from '@c2k/contracts';
import { verifyAgentVersion } from './agent-execution.js';
import { privateDirectory, readDevice } from './store.js';
import { resolveAgentProfile, readLocalSecretFile, type AgentProfile } from './agent-profile.js';
import { buildMaterials, localTool, type AnalysisPermit } from './analysis-materials.js';
import { fetchSource } from './remote-sources.js';
import { sourceBinding, type SourceBinding } from './source-bindings.js';
import { documentBinding } from './document-bindings.js';

/**
 * 在受限临时目录检查固定工具和明确许可原料；通过只代表此刻本机配置就绪，不证明模型连通及语义质量。
 * @param home 已配对的私有设备目录，由设备本机解析所选CLI身份
 * @param request 服务端领取的来源快照，不接受命令
 * @param signal 停止、设备失效或调用方取消信号
 * @returns 六项固定状态，不包含路径、端点、模型标识、密钥及日志
 * @throws {Error} 取消或临时目录无法安全建立时不提交成功结果
 */
export async function checkReadiness(
  home: string,
  request: Readiness,
  signal: AbortSignal,
): Promise<ReadinessCheck[]> {
  const directory = await mkdtemp(join(privateDirectory(home), 'readiness-'));
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const checks: ReadinessCheck[] = [];
  /** @param code 固定检查项 @param status 无自由文本的状态 @returns 追加检查，不输出诊断正文 */
  function add(code: ReadinessCheck['code'], status: ReadinessCheck['status']): void {
    checks.push({ code, status });
  }
  /** @returns 当前资料许可快照；代码来源在本轮临时目录自动拉取，不读取或返回Git凭证 */
  function documentPermits(): string {
    return JSON.stringify(
      request.sources
        .filter((source) => source.kind === 'DOCUMENT')
        .map((source) => documentBinding(home, source.sourceId)),
    );
  }
  try {
    add('NODE', Number(process.versions.node.split('.')[0]) === 22 ? 'PASS' : 'FAIL');
    try {
      const version = await localTool('git', ['--version'], directory, 256, bounded);
      add('GIT', /^git version \d+\./.test(version.toString()) ? 'PASS' : 'FAIL');
    } catch {
      add('GIT', 'FAIL');
    }
    try {
      const guidelines = await readAnalysisGuidelines();
      add(
        'SKILL',
        kernelCompatibility.contractVersion === '2.0' &&
          guidelines.length === 3 &&
          guidelines.every((text) => text.trim().length > 0)
          ? 'PASS'
          : 'FAIL',
      );
    } catch {
      add('SKILL', 'FAIL');
    }
    let profile: AgentProfile | null = null;
    try {
      profile = await resolveAgentProfile(home, request.agentId || 'claude');
      if (!profile) add('AGENT', 'FAIL');
      else {
        await verifyAgentVersion(profile, directory, bounded);
        add('AGENT', 'PASS');
      }
    } catch {
      add('AGENT', 'FAIL');
    }
    try {
      if (!profile) add('CREDENTIAL', 'NOT_CHECKED');
      else if (profile.mode === 'EXISTING') add('CREDENTIAL', 'NOT_CHECKED');
      else {
        const key = readLocalSecretFile(profile.secretFile).toString('utf8').trim();
        add('CREDENTIAL', key && key.length <= 4096 && !/\s/.test(key) ? 'PASS' : 'FAIL');
      }
    } catch {
      add('CREDENTIAL', 'FAIL');
    }
    try {
      const device = readDevice(home);
      const prepared: AnalysisPermit[] = [];
      const before = documentPermits();
      for (const source of request.sources) {
        if (source.kind === 'REPOSITORY') {
          const legacy = process.env.C2K_LEGACY_SOURCE_BINDING === '1' || !source.locator;
          const repository = legacy
            ? (() => {
                const local = sourceBinding(home, source.sourceId);
                if (!local || local.revision !== source.revision) throw new Error('来源许可缺失');
                return local.repository;
              })()
            : await fetchSource(source.sourceId, source.locator, source.branch, directory, bounded);
          const code: SourceBinding = {
            server: device.server,
            deviceId: device.id,
            sourceId: source.sourceId,
            revision: source.revision,
            repository,
          };
          prepared.push({ sourceId: source.sourceId, code });
        } else {
          const documents = documentBinding(home, source.directorySelectionId || source.sourceId);
          if (!documents || documents.revision !== source.revision) throw new Error('资料许可缺失');
          prepared.push({ sourceId: source.sourceId, documents });
        }
      }
      await buildMaterials(home, request.sources, directory, bounded, profile?.converter, prepared);
      if (
        before !== documentPermits() ||
        JSON.stringify(profile) !==
          JSON.stringify(await resolveAgentProfile(home, request.agentId || 'claude'))
      )
        throw new Error('配置变化');
      add('MATERIALS', 'PASS');
    } catch {
      add('MATERIALS', 'FAIL');
    }
    bounded.throwIfAborted();
    return checks;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
