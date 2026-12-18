/** 逆向执行子进程；只接收选定许可与本机模型配置，不接收设备Bearer或真实设备目录；规范化语义日志回传平台，Agent原始字节通过独立IPC仅由父进程留存在本机，原料和配置不直接回传。 */
import { createHash } from 'node:crypto';

import { readFile, writeFile } from 'node:fs/promises';
import { buildMaterials, type AnalysisPermit } from './analysis-materials.js';
import { diffScope, type FileChange } from './incremental.js';
import { analyzeWithAgent } from './analysis-agent.js';
import { validateAgentProfile, type AgentProfile } from './agent-profile.js';
import { parsePlatform, type AnalysisLease } from '@c2k/contracts';
import { AnalysisFailure } from './analysis-failure.js';
import { join } from 'node:path';
import { flushAgentOutput, publishExecutionLog } from './agent-stream.js';
import { sendWorkerMessage } from './worker-ipc.js';
/** 父进程明确选取的执行输入，文件0600；没有平台凭证或动态脚本。 */
export interface AnalysisWorkerInput {
  /** 固定逆向业务范围和全部来源，不接受自由工具命令。 */
  lease: AnalysisLease;
  /** 父进程重新解析的本机许可，不自动扩大目录。 */
  permits: AnalysisPermit[];
  /** 本机专用模型设置，密钥仅为明确文件引用。 */
  profile: AgentProfile;
  /** 本次私有任务根，与argv输入同目录。 */
  directory: string;
  /** 父进程提供的本任务私有笔记目录，不含设备凭证。 */
  checkpointDirectory?: string;
}
/** 当前父进程的取消通道；不设置整体时限，必须等待ACP回收后再结束worker。 */
const cancellation = new AbortController();
/** @returns 中止本次计算，不启动任何替代CLI或回传部分候选。 */
function cancel(): void {
  cancellation.abort();
}
process.on('message', (value: unknown) => {
  if (value && typeof value === 'object' && 'cancel' in value && value.cancel === true) cancel();
});
process.once('disconnect', cancel);
process.once('SIGTERM', cancel);
/** @returns 单次多来源材料、选定CLI及知识校验；失败由固定错误码归类；原始诊断仅经独立IPC留本机 */
async function main(): Promise<void> {
  let stage = 'SOURCES';
  try {
    if (process.argv.length !== 3 || !process.argv[2]) throw new Error('input');
    // 父进程0600写入；许可清单仍限制128KiB，额外空间仅给经契约校验的旧包Base64。
    const raw = await readFile(process.argv[2]);
    if (raw.length > 12 * 1024 * 1024) throw new Error('input');
    const input = JSON.parse(raw.toString('utf8')) as AnalysisWorkerInput;
    input.lease = parsePlatform('AnalysisLease', input.lease);
    if (raw.length - (input.lease.incremental?.archive.length ?? 0) > 131072)
      throw new Error('input');
    input.profile = validateAgentProfile(input.profile);
    if (
      !input.lease.available ||
      !Array.isArray(input.permits) ||
      input.permits.length !== input.lease.sources.length ||
      typeof input.directory !== 'string'
    )
      throw new Error('input');
    const signal = cancellation.signal;
    publishExecutionLog('来源已就绪，正在固定代码版本并读取已选资料');
    const delta = input.lease.incremental;
    const changes: FileChange[] = [];
    if (delta) {
      for (const source of input.lease.sources) {
        const repository = input.permits.find((p) => p.sourceId === source.sourceId)?.code
          ?.repository;
        const target = delta.targets[source.alias];
        const base = delta.base[source.alias];
        if (!base || !repository || !target) throw new Error('提交与检查结果不一致');
        changes.push(
          ...(await diffScope(repository, input.directory, source, base, target, signal)),
        );
      }
      if (!changes.length) {
        publishExecutionLog('选定范围无变化，已停止分析，请重新检查更新');
        throw new AnalysisFailure('MATERIALS_FAILED');
      }
      publishExecutionLog(`已固定增量目标，共 ${changes.length} 个文件发生变化`);
    }
    const materials = await buildMaterials(
      '',
      input.lease.sources,
      input.directory,
      signal,
      input.profile.converter,
      input.permits,
      () => {
        stage = 'MATERIALS';
        publishExecutionLog('正在准备授权材料并进行安全检查');
      },
      true,
      changes,
    );
    if (delta) {
      if (
        materials.sources.some((s) => s.kind !== 'code' || s.commit !== delta.targets[s.repository])
      )
        throw new Error('提交与检查结果不一致');
      materials.changes = changes;
    }

    publishExecutionLog('原料已生成，正在准备分析范围与CLI调用');
    const fingerprint = createHash('sha256').update(
      JSON.stringify({
        version: 1,
        sources: materials.sources,
        profile: input.profile,
        scope: input.lease.scope,
        product: input.lease.product,
        domain: input.lease.domain,
        documentsChoice: input.lease.documentsChoice,
      }),
    );
    for (const batch of materials.batches ?? [materials.context]) {
      fingerprint.update(String(Buffer.byteLength(batch)) + ':');
      fingerprint.update(batch);
    }
    const result = await analyzeWithAgent(
      '',
      input.lease,
      materials,
      input.directory,
      signal,
      input.profile,
      (next) => {
        stage = next;
        publishExecutionLog(
          next === 'MODEL'
            ? '正在调用所选CLI执行分析，等待Agent输出'
            : '正在校验知识产物结构与代码证据',
        );
      },
      input.checkpointDirectory
        ? { directory: input.checkpointDirectory, fingerprint: fingerprint.digest('hex') }
        : undefined,
    );
    publishExecutionLog('产物校验通过，正在生成候选知识包');
    await writeFile(join(input.directory, 'result.zip'), result.archive, {
      mode: 0o600,
      flag: 'wx',
    });
    const bindings = materials.sources.map((value) => ({
      sourceId: value.sourceId,
      revision: value.revision,
      kind: value.kind,
      repository: value.kind === 'code' ? value.repository : value.documentId,
      commit: value.commit,
      path: value.path,
    }));
    await writeFile(join(input.directory, 'bindings.json'), JSON.stringify(bindings), {
      mode: 0o600,
      flag: 'wx',
    });
    // 仅成功标识，不输出目录、正文或模型用量；父进程仍重新鉴权再上传并等候平台校验。
    process.stdout.write('READY');
  } catch (reason) {
    const code =
      reason instanceof AnalysisFailure
        ? reason.code
        : reason &&
            typeof reason === 'object' &&
            'code' in reason &&
            [
              'MATERIALS_LIMIT',
              'MATERIALS_UNSAFE',
              'MATERIALS_FAILED',
              'DOCUMENT_CONVERTER_REQUIRED',
            ].includes(String(reason.code))
          ? reason.code === 'DOCUMENT_CONVERTER_REQUIRED'
            ? 'MATERIALS_FAILED'
            : String(reason.code)
          : stage === 'MODEL'
            ? 'MODEL_FAILED'
            : stage === 'VALIDATION'
              ? 'ASSET_VALIDATION_FAILED'
              : 'MATERIALS_FAILED';
    publishExecutionLog(`执行失败（${String(code)}），详情以任务状态为准`);
    await sendWorkerMessage({ failureCode: code });
    process.exitCode = 1;
  }
}
try {
  await main();
  flushAgentOutput();
  // 尾标仅辅助日志排空；已验证产物的成败不依赖日志通道。
  try {
    await sendWorkerMessage({ outputComplete: true });
  } catch {
    /* 日志失联不覆盖产物结果。 */
  }
} catch {
  process.exitCode = 1;
}
if (process.connected) process.disconnect();
