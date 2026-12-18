/** daemon逆向协调器；设备Bearer留父进程，材料/模型在独立进程组，持续续租并在回传前重查全部本机许可。 */
import { persistResult } from './result-outbox.js';
import { ExecutionOutbox } from './execution-outbox.js';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareCheckpointDirectory } from './analysis-checkpoints.js';

import { parsePlatform, type AnalysisLease } from '@c2k/contracts';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagnosticMessages, configurationIssue } from './agent-diagnostics.js';
import { validateClaudeAcpConfiguration } from './claude-acp.js';
import { validateCodexAcpConfiguration } from './codex-acp.js';
import { resolveAgentProfile, type AgentProfile } from './agent-profile.js';
import { retainValidationDiagnostics } from './analysis-diagnostics.js';
import {
  AnalysisFailure,
  isAnalysisFailureCode,
  type AnalysisFailureCode,
} from './analysis-failure.js';
import type { AnalysisPermit } from './analysis-materials.js';
import { reportTask, serverOrigin } from './connection.js';
import { documentBinding } from './document-bindings.js';
import { platformEnvironment, terminateProcess } from './platform-process.js';
import { failedManifest } from './preflight.js';
import { fetchSource } from './remote-sources.js';
import { sourceBinding, type SourceBinding } from './source-bindings.js';
import type { StoredDevice } from './store.js';
import { privateDirectory } from './store.js';
import { validLease } from './task-runner.js';
import { executionLogBytes } from './agent-stream.js';
import { ExecutionDiagnostics } from './execution-diagnostics.js';
import { SourceFetchFailure } from './source-fetch-failure.js';
/**
 * 自动拉取全部代码来源并解析资料许可；代码使用设备现有Git权限，资料仍需所有者指定本机根。
 * @param home 私有设备根
 * @param device 已认证设备，不向子进程传Bearer
 * @param lease 平台固定来源快照
 * @param directory 本次独占任务根
 * @param signal 取消/失联信号
 * @returns 只含任务私有仓库和资料根的最小许可
 * @throws {SourceFetchFailure} 代码Git权限、网络或分支拉取失败
 * @throws {Error} 资料许可缺失、版本变化或目录不安全
 */
async function permits(
  home: string,
  device: StoredDevice,
  lease: AnalysisLease,
  directory: string,
  signal: AbortSignal,
): Promise<AnalysisPermit[]> {
  const result: AnalysisPermit[] = [];
  for (const source of lease.sources) {
    if (source.kind === 'REPOSITORY') {
      let repository: string;
      try {
        const legacy = process.env.C2K_LEGACY_SOURCE_BINDING === '1' || !source.locator;
        const delta = lease.incremental;
        const base = delta?.base[source.alias],
          target = delta?.targets[source.alias];
        if (delta && (!base || !target || legacy)) throw new Error('缺少增量版本或远端仓库');
        if (legacy) {
          const local = sourceBinding(home, source.sourceId);
          if (!local || local.revision !== source.revision) throw new Error('来源许可缺失');
          repository = local.repository;
        } else
          repository = await fetchSource(
            source.sourceId,
            source.locator,
            source.branch,
            directory,
            signal,
            process.env,
            base && target ? { base, target } : undefined,
          );
      } catch (reason) {
        throw reason instanceof SourceFetchFailure ? reason : new SourceFetchFailure();
      }
      const code: SourceBinding = {
        server: device.server,
        deviceId: device.id,
        sourceId: source.sourceId,
        revision: source.revision,
        repository,
      };
      result.push({ sourceId: source.sourceId, code });
      continue;
    }
    const documents = documentBinding(home, source.directorySelectionId || source.sourceId);
    if (!documents || documents.revision !== source.revision) throw new Error('资料许可缺失');
    result.push({ sourceId: source.sourceId, documents });
  }
  return result;
}

/**
 * @param home 设备私有根 @param lease 固定来源 @returns 当前资料许可签名，用于执行中撤销检测；代码由平台续租授权
 */
function documentPermitSignature(home: string, lease: AnalysisLease): string {
  return JSON.stringify(
    lease.sources
      .filter((source) => source.kind === 'DOCUMENT')
      .map((source) => documentBinding(home, source.directorySelectionId || source.sourceId)),
  );
}
/**
 * 执行一次获准逆向；10秒续租、不设整体执行时限，取消/失联/任一许可变化终止本次POSIX进程组；不自动迁移或切模型。
 * @param home 私有设备根，仅父进程使用
 * @param device 已认证设备，Bearer不写子进程输入/环境
 * @param lease 独立逆向协议已校验租约
 * @param signal daemon停止信号
 * @returns 候选已接受或固定失败终态；旧租约不会回传，原始材料finally删除
 * @throws {Error} 网络失败或本机保护失败；外层只输出安全信息
 */
export async function executeAnalysis(
  home: string,
  device: StoredDevice,
  lease: AnalysisLease,
  signal: AbortSignal,
): Promise<void> {
  if (!validLease(lease)) throw new Error('逆向租约不合法');
  const identity = { attemptId: lease.attemptId, leaseId: lease.leaseId, fence: lease.fence };
  let pendingResult: string | undefined;
  let preserveJob = false;
  let outbox: ExecutionOutbox | undefined;
  try {
    outbox = new ExecutionOutbox(home, device, {
      taskId: lease.taskId,
      ...identity,
      deviceId: device.id,
      server: device.server,
    });
  } catch {
    console.error('执行日志暂存不可用；任务继续。');
  }
  /** @param message 固定准备操作描述，不含敏感信息 @returns 日志异步补传，准备不等待日志网络 */
  async function preparationLog(message: string): Promise<void> {
    outbox?.append('runtime', executionLogBytes(message).toString('base64'));
    void outbox?.flush();
  }
  const jobs = privateDirectory(join(home, 'jobs'));
  const directory = join(jobs, lease.attemptId);
  mkdirSync(directory, { mode: 0o700 });
  const initialDocuments = documentPermitSignature(home, lease);
  const initialCodeBindings = JSON.stringify(
    lease.sources
      .filter(
        (source) =>
          source.kind === 'REPOSITORY' &&
          (!source.locator || process.env.C2K_LEGACY_SOURCE_BINDING === '1'),
      )
      .map((source) => sourceBinding(home, source.sourceId)),
  );

  let allowed: AnalysisPermit[];
  let profile: AgentProfile | null = null;
  const preparation = new AbortController();
  const preparingSignal = AbortSignal.any([signal, preparation.signal]);
  let preparing = false;
  let leaseConfirmedAt = Date.now();
  /** @returns 拉取期间持续续租；取消、失联、撤权时立即中止当前Git进程，不启动模型 */
  async function renewPreparation(): Promise<void> {
    if (preparing || preparingSignal.aborted) return;
    preparing = true;
    try {
      const ack = await reportTask(device.server, device.token, lease.taskId, identity, false);
      if (!ack.valid) preparation.abort();
      else leaseConfirmedAt = Date.now();
    } catch {
      if (Date.now() - leaseConfirmedAt >= 40000) preparation.abort();
    } finally {
      preparing = false;
    }
  }
  const preparationInterval = setInterval(() => {
    void renewPreparation();
  }, 10000);
  try {
    await preparationLog('设备已领取任务，正在检查所选CLI与执行配置');
    try {
      profile = await resolveAgentProfile(home, lease.agentId || 'claude');
      if (profile) {
        if (profile.provider === 'codex') validateCodexAcpConfiguration(profile);
        else validateClaudeAcpConfiguration(profile);
      }
    } catch (error) {
      await preparationLog(diagnosticMessages[configurationIssue(error)]).catch(() => undefined);
      throw new AnalysisFailure('CLI_UNAVAILABLE');
    }
    if (!profile) throw new AnalysisFailure('CLI_UNAVAILABLE');
    await renewPreparation();
    preparingSignal.throwIfAborted();
    await preparationLog('正在拉取代码来源并检查已选资料目录');
    allowed = await permits(home, device, lease, directory, preparingSignal);
    await renewPreparation();
    preparingSignal.throwIfAborted();
  } catch (reason) {
    if (reason instanceof SourceFetchFailure && !preparingSignal.aborted) {
      // 失败日志投递异常不能遮蔽原始失败分类；终态仍由下方独立回传。
      try {
        await preparationLog(reason.message);
      } catch {
        /* 保留原始失败终态。 */
      }
    }
    outbox?.seal();
    void outbox?.flush();
    rmSync(directory, { recursive: true, force: true });
    if (!signal.aborted && !preparingSignal.aborted)
      await reportTask(
        device.server,
        device.token,
        lease.taskId,
        {
          ...identity,
          ...failedManifest(
            reason instanceof AnalysisFailure
              ? reason.code
              : reason instanceof SourceFetchFailure
                ? reason.code
                : 'MATERIALS_FAILED',
          ),
        },
        true,
      );
    return;
  } finally {
    clearInterval(preparationInterval);
    if (preparingSignal.aborted || !profile) {
      outbox?.seal();
      void outbox?.flush();
    }
  }
  const input = join(directory, 'analysis.json');
  writeFileSync(
    input,
    JSON.stringify({
      // 子进程只需来源和任务范围，真实续租标识仅由父进程持有。
      lease: { ...lease, leaseId: '00000000-0000-4000-8000-000000000000' },
      permits: allowed,
      profile,
      directory,
      checkpointDirectory: lease.incremental
        ? undefined
        : prepareCheckpointDirectory(home, lease.taskId),
    }),
    {
      mode: 0o600,
      flag: 'wx',
    },
  );
  let diagnostics: ExecutionDiagnostics | undefined;
  try {
    diagnostics = new ExecutionDiagnostics(home, lease.attemptId);
  } catch {
    console.error('设备原始诊断不可用；任务继续。');
  }
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./analysis-worker.js', import.meta.url)), input],
    {
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: {
        ...platformEnvironment(directory),
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: directory,
        TMPDIR: directory,
        LANG: 'C.UTF-8',
      },
      stdio: ['ignore', 'pipe', 'ignore', 'ipc'],
    },
  );
  let failureCode: AnalysisFailureCode | undefined;
  let diagnosticsHealthy = true;
  let accepted = !signal.aborted,
    refreshing = false,
    output = '';
  const upload = new AbortController();
  let termination: ReturnType<typeof setTimeout> | undefined;
  child.once('close', () => clearTimeout(termination));
  /** @returns 立即阻止上传并通知worker取消；给ACP清理最多8秒，超时仅回收本次持有的进程组。 */
  function terminate(): void {
    accepted = false;
    upload.abort();
    if (termination || child.exitCode !== null || child.signalCode !== null) return;
    if (child.connected) child.send({ cancel: true }, () => undefined);
    termination = setTimeout(() => terminateProcess(child, true), 8000);
  }
  /** @returns 本机资料许可与CLI配置未变化；代码来源授权由平台续租持续重查 */
  async function permitted(): Promise<boolean> {
    try {
      return (
        documentPermitSignature(home, lease) === initialDocuments &&
        JSON.stringify(
          lease.sources
            .filter(
              (source) =>
                source.kind === 'REPOSITORY' &&
                (!source.locator || process.env.C2K_LEGACY_SOURCE_BINDING === '1'),
            )
            .map((source) => sourceBinding(home, source.sourceId)),
        ) === initialCodeBindings &&
        JSON.stringify(await resolveAgentProfile(home, lease.agentId || 'claude')) ===
          JSON.stringify(profile)
      );
    } catch {
      return false;
    }
  }
  /** @returns 每次续租完成；失败立即关闭新增计算与提交，不离线继续模型任务 */
  async function renew(): Promise<void> {
    if (refreshing || !accepted) return;
    refreshing = true;
    try {
      if (!(await permitted())) {
        terminate();
        return;
      }
      const ack = await reportTask(device.server, device.token, lease.taskId, identity, false);
      if (!ack.valid && ack.state !== 'SUCCEEDED') terminate();
      else leaseConfirmedAt = Date.now();
    } catch {
      if (Date.now() - leaseConfirmedAt >= 40000) terminate();
    } finally {
      refreshing = false;
    }
  }
  signal.addEventListener('abort', terminate, { once: true });
  if (signal.aborted) terminate();
  /** @param stream 语义日志通道 @param data IPC日志Base64 @returns 日志失败不改变任务或候选结果 */
  function outputText(stream: 'stdout' | 'stderr' | 'runtime', data: string): void {
    if (!accepted) return;
    outbox?.append(stream, data);
  }
  const logInterval = setInterval(() => {
    void outbox?.flush();
  }, 500);
  child.on('message', (message: unknown) => {
    if (
      message &&
      typeof message === 'object' &&
      Object.keys(message).join() === 'outputComplete' &&
      'outputComplete' in message &&
      message.outputComplete === true
    ) {
      return;
    }
    if (
      message &&
      typeof message === 'object' &&
      Object.keys(message).sort().join() === 'data,diagnostic' &&
      'diagnostic' in message &&
      (message.diagnostic === 'stdout' || message.diagnostic === 'stderr') &&
      'data' in message &&
      typeof message.data === 'string'
    ) {
      if (!diagnosticsHealthy) return;
      try {
        diagnostics?.append(message.diagnostic, message.data);
      } catch {
        diagnosticsHealthy = false;
        console.error('设备原始诊断写入失败；任务继续。');
      }
      return;
    }

    if (!accepted) return;
    if (
      message &&
      typeof message === 'object' &&
      Object.keys(message).length === 1 &&
      'failureCode' in message &&
      isAnalysisFailureCode(message.failureCode)
    ) {
      failureCode ??= message.failureCode;
      return;
    }
    if (
      !message ||
      typeof message !== 'object' ||
      Object.keys(message).sort().join() !== 'data,stream' ||
      !('data' in message) ||
      typeof message.data !== 'string' ||
      !('stream' in message) ||
      !['stdout', 'stderr', 'runtime'].includes(String(message.stream))
    ) {
      terminate();
      return;
    }
    outputText(message.stream as 'stdout' | 'stderr' | 'runtime', message.data);
  });
  child.stdout!.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
    if (output.length > 32) terminate();
  });
  const interval = setInterval(() => {
    void renew();
  }, 10000);
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    void outbox?.flush();
    try {
      diagnostics?.close();
    } catch {
      console.error('设备原始诊断关闭失败；任务继续。');
    }
    if (!accepted || signal.aborted || !(await permitted())) {
      if (failureCode === 'ANALYSIS_TIMEOUT' && !signal.aborted && (await permitted()))
        await reportTask(
          device.server,
          device.token,
          lease.taskId,
          { ...identity, ...failedManifest(failureCode) },
          true,
        );
      return;
    }
    if (code !== 0 || output !== 'READY') {
      await reportTask(
        device.server,
        device.token,
        lease.taskId,
        { ...identity, ...failedManifest(failureCode ?? 'MATERIALS_FAILED') },
        true,
      );
      return;
    }
    if (
      !(await reportTask(device.server, device.token, lease.taskId, identity, false)).valid ||
      signal.aborted ||
      !(await permitted())
    )
      return;
    const archivePath = join(directory, 'result.zip'),
      bindingsPath = join(directory, 'bindings.json');
    if (statSync(archivePath).size > 8388608 || statSync(bindingsPath).size > 131072)
      throw new Error('产物超限');
    preserveJob = true;
    pendingResult = persistResult(
      home,
      { taskId: lease.taskId, ...identity, deviceId: device.id, server: device.server },
      directory,
    );
    preserveJob = false;
    const archive = readFileSync(archivePath),
      bindings = readFileSync(bindingsPath, 'utf8');
    void outbox?.flush();
    if (!accepted || signal.aborted || !(await permitted())) return;
    outputText(
      'runtime',
      executionLogBytes('候选知识包已生成，正在上传并等待平台校验').toString('base64'),
    );
    void outbox?.flush();
    if (!accepted || signal.aborted) {
      if (!signal.aborted && (await permitted()))
        await reportTask(
          device.server,
          device.token,
          lease.taskId,
          { ...identity, ...failedManifest(failureCode ?? 'EXECUTION_LOG_FAILED') },
          true,
        );
      return;
    }
    const form = new FormData();
    form.set('receipt', JSON.stringify({ taskId: lease.taskId, ...identity }));
    form.set('bindings', bindings);
    form.set('archive', new Blob([archive]), 'knowledge.zip');
    // 网络失败只重试同attempt和同原包，服务端候选与终态原子提交；取消/撤权/到期拒绝重试旧结果。
    let uploadAttempt = 0;
    while (accepted && !signal.aborted) {
      let permanentlyRejected = false;
      if (!(await permitted())) return;
      try {
        const response = await fetch(
          serverOrigin(device.server) + '/runtime/v1/analyses/complete',
          {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.any([upload.signal, AbortSignal.timeout(45000)]),
            headers: { Authorization: `Bearer ${device.token}` },
            body: form,
          },
        );
        if (response.status !== 201) {
          permanentlyRejected =
            response.status >= 400 &&
            response.status < 500 &&
            response.status !== 408 &&
            response.status !== 429;
          await response.body?.cancel();
          throw new Error('回传未接收');
        }
        if (!response.body) throw new Error('response');
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.length;
            if (size > 4096) throw new Error('response');
            chunks.push(next.value);
          }
        } finally {
          await reader.cancel();
        }
        const result = parsePlatform(
          'Candidate',
          JSON.parse(Buffer.concat(chunks).toString('utf8')),
        );
        if (result.mode !== 'EXECUTED') throw new Error('response');
        rmSync(pendingResult!, { recursive: true, force: true });
        pendingResult = undefined;
        console.log('逆向候选已接收；业务待审核，未发布');
        return;
      } catch {
        if (permanentlyRejected) throw new Error('平台拒绝本次产物；请检查任务授权和产物校验结果');
        if (!accepted || signal.aborted) return;
        await delay(Math.min(5000, 500 * 2 ** Math.min(uploadAttempt++, 4)), undefined, {
          signal: upload.signal,
        });
      }
    }
  } catch {
    // 网络不确定时不能覆盖可能已原子成功的结果；服务端以同租约决定是否接受固定失败。
    if (!pendingResult && accepted && !signal.aborted && (await permitted())) {
      try {
        await reportTask(
          device.server,
          device.token,
          lease.taskId,
          { ...identity, ...failedManifest('UPLOAD_FAILED') },
          true,
        );
      } catch {
        /* 已成功或失联时保留平台事实，不覆盖终态。 */
      }
    }
    throw new Error('逆向执行或回传未确认；请检查平台任务状态');
  } finally {
    accepted = false;
    outbox?.seal();
    void outbox?.flush();
    clearInterval(interval);
    clearInterval(logInterval);
    signal.removeEventListener('abort', terminate);
    if (child.exitCode === null) terminate();
    try {
      diagnostics?.close();
    } catch {
      /* 关闭失败已在提交前阻断；此处仍必须回收原料。 */
    }
    try {
      retainValidationDiagnostics(home, directory, lease.attemptId);
    } finally {
      if (!preserveJob) rmSync(directory, { recursive: true, force: true });
    }
  }
}
