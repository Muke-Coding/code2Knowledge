/** Mainbot工具失败契约；仅传递固定分类及恢复建议，不透传Git输出、凭证、源码或宿主路径。 */
import { MainbotAttachmentFailure } from './mainbot-attachments.js';
import {
  SourceFetchFailure,
  sourceFetchMessages,
  gitCommandDiagnostic,
  gitCommandSummary,
  type GitCommandDiagnostic,
} from './source-fetch-failure.js';
import { ConnectionFailure } from './connection.js';
/** 设备与MCP进程共用的安全消息白名单，未知错误保持不透明。 */
export const mainbotToolFailureMessages = {
  ...sourceFetchMessages,
  REPOSITORY_SCOPE:
    '仓库不在本轮授权范围，请使用当前仓库清单中的sourceId；不要使用名称、地址或其他会话的标识',
  REPOSITORY_PATH: '路径参数无效，请使用仓库内相对路径；根目录省略prefix，目录前缀可带末尾斜线',
  REPOSITORY_OFFSET: '分页参数无效，offset必须为非负整数',
  REPOSITORY_VERSION: '仓库提交读取失败，请重新拉取后重试',
  REPOSITORY_INDEX: '代码已拉取，但仓库文件树读取失败，请检查设备目录权限及运行时诊断',
  REPOSITORY_FILE: '文件不存在或不在本轮授权范围，请先列出仓库文件并使用返回路径',
  REPOSITORY_TEXT: '该文件不是文本文件，请选择其他文件',
  REPOSITORY_LINES: '行窗口无效，startLine至少为1，lineCount为1到200',
  REPOSITORY_QUERY: '搜索参数无效，请提供非空文本query',
  TOOL_ARGUMENTS: '工具参数不符合契约，请核对工具名称及参数字段',
  TOOL_CANCELLED: '本轮已取消或授权已失效，请重新发起对话',
  TOOL_AUTH: '当前成员、系统授权或设备凭证已失效，请在平台核对后重新发起',
  TOOL_LEASE: '本轮设备执行租约已失效，请重新发送消息',
  TOOL_PLATFORM: '设备无法连接平台或平台响应异常，请检查设备网络和平台状态',
  ATTACHMENT_READ:
    '附件读取失败，请检查附件ID、行窗口及设备MarkItDown；可继续普通对话或重新上传文本附件',
  TOOL_EXECUTION: '设备工具执行失败，尚无可识别的错误分类；请检查运行时版本后重试',
} as const;
/** 工具进程间可接受的固定错误码。 */
export type MainbotToolFailureCode = keyof typeof mainbotToolFailureMessages;
/** 明确业务校验失败，不接收外部错误正文。 */
export class MainbotToolFailure extends Error {
  /** 稳定错误分类。 */
  readonly code: MainbotToolFailureCode;
  /** 只允许Git类别携带命令诊断，不携带原始错误。 */
  readonly diagnostic?: GitCommandDiagnostic;
  /** @param code 固定错误码 @param detail 可选不可信命令诊断，严格白名单重建 @returns 安全错误，不携带原始cause */
  constructor(code: MainbotToolFailureCode, detail?: unknown) {
    const diagnostic = code.startsWith('SOURCE_FETCH_') ? gitCommandDiagnostic(detail) : undefined;
    super(mainbotToolFailureMessages[code] + gitCommandSummary(diagnostic));
    this.code = code;
    if (diagnostic) this.diagnostic = diagnostic;
  }
}
/** @param value 不可信工具错误码 @returns 仅白名单错误可恢复；未知值使用通用分类 */
export function mainbotToolFailureCode(value: unknown): MainbotToolFailureCode {
  return typeof value === 'string' && Object.hasOwn(mainbotToolFailureMessages, value)
    ? (value as MainbotToolFailureCode)
    : 'TOOL_EXECUTION';
}
/** @param error 设备内部异常 @param cancelled 本轮是否取消 @returns 不含原始消息的安全错误；网络与业务错误明确区分 */
export function mainbotToolFailure(error: unknown, cancelled = false): MainbotToolFailure {
  if (cancelled) return new MainbotToolFailure('TOOL_CANCELLED');
  if (error instanceof MainbotToolFailure) return error;
  if (error instanceof MainbotAttachmentFailure) return new MainbotToolFailure('ATTACHMENT_READ');
  if (error instanceof SourceFetchFailure)
    return new MainbotToolFailure(error.code, error.diagnostic);
  if (error instanceof ConnectionFailure)
    return new MainbotToolFailure(
      error.status === 401 || error.status === 403
        ? 'TOOL_AUTH'
        : error.status === 409
          ? 'TOOL_LEASE'
          : 'TOOL_PLATFORM',
    );
  return new MainbotToolFailure('TOOL_EXECUTION');
}
