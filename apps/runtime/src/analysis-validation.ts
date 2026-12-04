/** 模型结果的进展驱动修复与脱敏诊断；原始校验详情只反馈同一任务模型，日志和落盘仅保留固定阶段、问题码及脱敏定位。 */
import { createHash } from 'node:crypto';
import { isValidationLocations, type ValidationLocation } from './validation-locations.js';
import { checkpointPath, readCheckpoint, writeCheckpoint } from './analysis-checkpoints.js';
import { currentAgentTask, setAgentPhase } from './agent-task-context.js';
import { publishExecutionLog } from './agent-stream.js';

import { invokeAgent, type GeneratedAsset } from './agent-execution.js';
import type { AgentProfile } from './agent-profile.js';
import { AnalysisFailure } from './analysis-failure.js';
import { AgentOutputFailure } from './agent-output.js';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
/** 内部校验阶段，不包含设备路径、源码或模型配置。 */
export type ValidationStage = 'SCOPE' | 'BATCH' | 'MERGE' | 'FINAL';
/** 可安全保留的固定校验原因，未知异常归入产物契约。 */
export type ValidationIssue =
  | 'OUTPUT_FILES'
  | 'OUTPUT_SIZE'
  | 'SCOPE_JSON'
  | 'SCOPE_PATHS'
  | 'COVERAGE_JSON'
  | 'COVERAGE_ITEMS'
  | 'PLACEHOLDER'
  | 'CONTRACT'
  | 'REPORT'
  | 'REVIEW_FACTS'
  | 'EVIDENCE_PATH'
  | 'EVIDENCE_RANGE';
/** 校验器内部错误；原始反馈只返回当前已获授权模型，脱敏定位可进入授权日志。 */
export class ValidationProblem extends Error {
  /** 固定问题码，可落盘供本机排障。 */
  readonly issue: ValidationIssue;
  /** @param issue 固定原因 @param feedback 同任务的修复依据，不能包含宿主凭证或绝对路径 @param locations 固定资产位置及约束，缺省不公开详情 */
  constructor(
    issue: ValidationIssue,
    feedback: string,
    readonly locations?: ValidationLocation[],
  ) {
    super(feedback);
    this.issue = issue;
  }
}
/** 单次修复记录；只存固定枚举和尝试序号，最多保留最近30条。 */
interface ValidationRecord {
  /** 受控阶段。 */
  stage: ValidationStage;
  /** 本次请求的尝试序号，从1开始。 */
  attempt: number;
  /** 固定原因。 */
  issue: ValidationIssue;
  /** 可选的脱敏文件约束，不保留原始字段值。 */
  locations?: ValidationLocation[];
}
/** @param directory 本次私有任务根 @param record 固定诊断 @returns 保存有界记录，不保留模型正文 @throws {Error} 私有诊断文件不可写 */
async function recordProblem(directory: string, record: ValidationRecord): Promise<void> {
  const file = join(directory, 'analysis-validation.json');
  let previous: ValidationRecord[] = [];
  try {
    previous = JSON.parse(await readFile(file, 'utf8')) as ValidationRecord[];
  } catch {
    /* 首次校验失败尚无诊断文件。 */
  }
  await writeFile(file, JSON.stringify([...previous.slice(-29), record]), { mode: 0o600 });
}
/**
 * 同一会话按具体约束局部修复，不设总回合或时限；校验问题未改善且没有新的有效阅读记录时停止无进展循环，网络/账号失败与取消立即传播。
 * @param profile 本机所选CLI身份，不跨模型回退
 * @param prompt 原始材料与任务约束，任务会话内仅追加修复依据；独立调用仍携带完整原输入
 * @param directory 本次私有任务根
 * @param schema 固定输出封套
 * @param signal 原任务取消与租约信号
 * @param stage 固定诊断阶段
 * @param validate 校验当前完整输出，返回通过后的结果；副作用仅在全部校验通过后执行
 * @returns 通过校验的结果，不代表业务质量已审核
 * @throws {AnalysisFailure} 重复输出与问题均无进展或模型调用失败
 */
export async function invokeValidatedAgent<T>(
  profile: AgentProfile,
  prompt: string,
  directory: string,
  schema: object,
  signal: AbortSignal,
  stage: ValidationStage,
  validate: (files: GeneratedAsset[]) => Promise<T> | T,
): Promise<T> {
  setAgentPhase(stage);
  const cachedPath = stage === 'BATCH' ? checkpointPath(prompt) : undefined;
  if (cachedPath) {
    const cached = readCheckpoint(cachedPath);
    if (cached) {
      signal.throwIfAborted();
      try {
        const result = await validate(cached);
        signal.throwIfAborted();
        publishExecutionLog('已复用本机已校验批次检查点');
        return result;
      } catch {
        signal.throwIfAborted(); /* 旧笔记不满足当前约束时重新分析，不降低校验。 */
      }
    }
  }
  let feedback = '';
  const failedStates = new Set<string>();
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    if (attempt > 1) publishExecutionLog(`产物校验修复 · ${stage} · 第 ${attempt - 1} 次`);
    try {
      let files: GeneratedAsset[];
      try {
        files = await invokeAgent(
          profile,
          attempt > 1 && currentAgentTask() ? feedback : prompt + feedback,
          directory,
          schema,
          signal,
        );
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof AgentOutputFailure)
          throw new ValidationProblem(
            'OUTPUT_FILES',
            currentAgentTask()?.workspace
              ? '请使用c2k_knowledge.write_object写入全部业务对象，write_asset写入Markdown，再用check_assets检查；不能仅在回答中描述完成。'
              : 'CLI已成功完成，但缺少合法files数组；只返回Schema规定的结构化产物，每项须包含字符串path和content，不要以自然语言代替。',
          );
        if (error instanceof AnalysisFailure) throw error;
        throw new AnalysisFailure('MODEL_FAILED');
      }
      signal.throwIfAborted();
      const result = await validate(files);
      signal.throwIfAborted();
      if (cachedPath) {
        try {
          writeCheckpoint(cachedPath, files);
        } catch {
          /* 检查点不可写不影响已校验成果。 */
        }
      }
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof AnalysisFailure) throw error;
      const problem =
        error instanceof ValidationProblem
          ? error
          : new ValidationProblem('CONTRACT', '完整产物必须满足固定知识契约。');
      const locations = isValidationLocations(problem.locations) ? problem.locations : undefined;
      try {
        await recordProblem(directory, {
          stage,
          attempt,
          issue: problem.issue,
          ...(locations?.length ? { locations } : {}),
        });
      } catch {
        /* 诊断不能写入不应阻断原有模型修复或改变校验结果。 */
      }
      publishExecutionLog(`产物校验未通过 · ${stage}/${problem.issue}`);
      for (const location of locations ?? [])
        publishExecutionLog(`${location.file} · ${location.constraint}（${location.count}项）`);
      let reads = '';
      try {
        const workspaceFile = currentAgentTask()?.workspace;
        if (workspaceFile) {
          const workspace = JSON.parse(await readFile(workspaceFile, 'utf8')) as Pick<
            import('./knowledge-workspace.js').KnowledgeWorkspace,
            'reads'
          >;
          reads = [
            ...new Set((await readFile(workspace.reads, 'utf8')).split('\n').filter(Boolean)),
          ]
            .sort()
            .join('\n');
        }
      } catch {
        /* 没有实际阅读记录时使用空指纹，不能据此伪造新进展。 */
      }
      const fingerprint = createHash('sha256')
        .update(
          JSON.stringify({
            issue: problem.issue,
            feedback: problem.message,
            locations,
            reads,
          }),
        )
        .digest('hex');
      if (failedStates.has(fingerprint)) {
        publishExecutionLog(
          '修复未产生进展：校验问题未改善且没有新的有效阅读记录；未完成产物不会作为候选上传，请检查具体校验定位后继续',
        );
        throw new AnalysisFailure('ASSET_VALIDATION_FAILED');
      }
      failedStates.add(fingerprint);
      // 修复详情只由校验器生成；不要回显完整模型输出，且限制反馈长度避免错误放大上下文。
      feedback =
        '\nC2K_VALIDATION_REPAIR\n上一轮未通过' +
        stage +
        '/' +
        problem.issue +
        '校验：' +
        problem.message.slice(0, 12000) +
        (currentAgentTask()?.workspace
          ? '\n继续当前工具会话，使用c2k_knowledge.read_asset读取出错对象，write_object按稳定ID修复；Markdown使用write_asset，check_assets检查引用。证据使用读取返回的evidence_id。已正确文件保留，不要在回答中返回files JSON代替写入。可使用list_files、read_file和search_files补核授权来源。跨文件同时核对业务ID、entry_points.node_id/capability_id、graph_nodes及evidence_refs；每条映射证据的repository/path必须与引用节点path完全一致。不得删除真实结论来逃避校验、伪造证据或降低契约。修复完成后结束本轮，由执行器重新读取全部文件校验。'
          : '\n重新返回本次Schema要求的完整输出。保留来源和业务结论约束，不得伪造证据、降低校验或执行工具。');
    }
  }
}
