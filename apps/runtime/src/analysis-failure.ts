/** 设备逆向的安全失败协议；只回传固定分类，禁止携带异常正文、模型输出或本机路径。 */
import type { PreflightManifest } from '@c2k/contracts';
/** 可公开的逆向失败码，与平台报告契约保持一致。 */
export type AnalysisFailureCode = Extract<
  PreflightManifest['failureCode'],
  | 'REPOSITORY_INVALID'
  | 'MATERIALS_FAILED'
  | 'MATERIALS_LIMIT'
  | 'MATERIALS_UNSAFE'
  | 'MODEL_FAILED'
  | 'MODEL_OUTPUT_LIMIT'
  | 'EXECUTION_LOG_LIMIT'
  | 'EXECUTION_LOG_FAILED'
  | 'ASSET_VALIDATION_FAILED'
  | 'UPLOAD_FAILED'
  | 'CLI_UNAVAILABLE'
  | 'ANALYSIS_TIMEOUT'
>;
/** 固定分类异常；不接收任意异常消息，不允许把底层输出拼入设备事件。 */
export class AnalysisFailure extends Error {
  /** 可对平台公开的固定原因。 */
  readonly code: AnalysisFailureCode;
  /** @param code 已声明的失败原因，无空值 @returns 创建不含原始异常的安全失败 */
  constructor(code: AnalysisFailureCode) {
    super(code);
    this.code = code;
  }
}
/** @param value 来自子进程的未知值 @returns 是否为固定失败原因；未知值不能回传 */
export function isAnalysisFailureCode(value: unknown): value is AnalysisFailureCode {
  return (
    typeof value === 'string' &&
    [
      'REPOSITORY_INVALID',
      'MATERIALS_FAILED',
      'MATERIALS_LIMIT',
      'MATERIALS_UNSAFE',
      'MODEL_FAILED',
      'MODEL_OUTPUT_LIMIT',
      'EXECUTION_LOG_LIMIT',
      'EXECUTION_LOG_FAILED',
      'ASSET_VALIDATION_FAILED',
      'UPLOAD_FAILED',
      'CLI_UNAVAILABLE',
      'ANALYSIS_TIMEOUT',
    ].includes(value)
  );
}
