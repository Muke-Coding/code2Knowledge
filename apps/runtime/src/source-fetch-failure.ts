/** Git来源失败契约；仅将固定类别与处理建议发给平台，Git输出只在设备内存中用于分类。 */
export const sourceFetchMessages = {
  SOURCE_FETCH_FAILED:
    '代码拉取失败：运行时尚未识别具体原因，请查看失败命令与退出码，不要据此判断网络或权限',
  SOURCE_FETCH_TIMEOUT:
    '代码拉取超时：Git连接或操作超过时间预算，请检查设备网络、代理和远端服务后重试',
  SOURCE_FETCH_DNS: '代码拉取失败：无法解析Git服务器域名，请检查设备DNS和网络',
  SOURCE_FETCH_NETWORK:
    '代码拉取失败：连接中断、连接失败或远端无响应，请检查设备网络、代理和Git服务',
  SOURCE_FETCH_AUTH: '代码拉取失败：Git认证或访问权限被拒绝，请在设备检查Git凭证或SSH权限',
  SOURCE_FETCH_BRANCH: '代码拉取失败：指定分支不存在，请检查工单的分支配置',
  SOURCE_FETCH_TLS: '代码拉取失败：TLS连接或证书校验失败，请检查设备证书、代理和Git服务',
  SOURCE_FETCH_NOT_FOUND: '代码拉取失败：仓库不存在或当前身份不可见，请检查仓库地址和设备Git权限',
  SOURCE_FETCH_TOOL: '代码拉取失败：设备无法启动Git，请检查Git安装、执行权限和服务PATH',
} as const;
/** 平台可接受的Git失败分类，不包含远端原始输出、地址和凭证。 */
export type SourceFetchCode = keyof typeof sourceFetchMessages;
/** 只传递固定解释，不能将未经审查的Git错误正文拼入消息。 */
const gitFailureReasons = {
  UNKNOWN: '未匹配已知错误，请使用设备诊断定位',
  ASKPASS: '凭证应答程序启动或读取失败',
  REDIRECT: 'Git服务返回重定向，请核对登记的仓库地址',
  OWNERSHIP: 'Git仓库属主校验未通过',
  PATH_TOO_LONG: '设备工作路径过长，请升级运行时；自定义设备数据目录请使用较短路径',
  FILESYSTEM: '设备目录或文件访问失败',
  PROTOCOL: 'Git协议被配置禁止',
  CONFIG: 'Git配置无效',
} as const;
/** @param stderr 只在设备内存读取的有界错误 @returns 固定分类；不返回任何原文 */
export function gitFailureReason(stderr: string): keyof typeof gitFailureReasons {
  if (/askpass|could not read.*ask|unable to read.*ask/i.test(stderr)) return 'ASKPASS';
  if (/redirect/i.test(stderr)) return 'REDIRECT';
  if (/dubious ownership|unsafe repository|safe\.directory/i.test(stderr)) return 'OWNERSHIP';
  if (/filename too long|file name too long|path too long/i.test(stderr)) return 'PATH_TOO_LONG';
  if (
    /permission denied|access is denied|cannot mkdir|could not create|unable to create|no space left|cannot lock|unable to unlink/i.test(
      stderr,
    )
  )
    return 'FILESYSTEM';
  if (/transport .*not allowed|protocol .*not allowed/i.test(stderr)) return 'PROTOCOL';
  if (/bad config|invalid config|bad boolean|bad numeric/i.test(stderr)) return 'CONFIG';
  return 'UNKNOWN';
}
/** 可跨设备工具桥接的命令诊断；不包含参数、路径、环境或Git原始输出。 */
export interface GitCommandDiagnostic {
  /** 固定命令名，禁止传递命令行参数。 */
  operation: 'credential' | 'init' | 'fetch' | 'ls-remote' | 'cat-file' | 'update-ref';
  /** 真实退出码；启动失败或信号终止时为空。 */
  exitCode: number | null;
  /** 固定解释类别，不是Git原始输出。 */
  reason: keyof typeof gitFailureReasons;
}
/** @param value 不可信回环诊断 @returns 严格白名单副本；其他字段丢弃，无效数据不显示 */
export function gitCommandDiagnostic(value: unknown): GitCommandDiagnostic | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (
    typeof record.operation !== 'string' ||
    !['credential', 'init', 'fetch', 'ls-remote', 'cat-file', 'update-ref'].includes(
      record.operation,
    ) ||
    !(
      record.exitCode === null ||
      (Number.isSafeInteger(record.exitCode) &&
        Number(record.exitCode) >= 0 &&
        Number(record.exitCode) <= 4294967295)
    )
  )
    return undefined;
  return {
    reason:
      typeof record.reason === 'string' && Object.hasOwn(gitFailureReasons, record.reason)
        ? (record.reason as keyof typeof gitFailureReasons)
        : 'UNKNOWN',
    operation: record.operation as GitCommandDiagnostic['operation'],
    exitCode: record.exitCode as number | null,
  };
}
/** @param value 已验证的命令诊断 @returns 不包含原始错误的可读命令和退出码后缀 */
export function gitCommandSummary(value: GitCommandDiagnostic | undefined): string {
  return value
    ? `；失败命令 git ${value.operation}，退出码 ${value.exitCode ?? '未取得'}；${gitFailureReasons[value.reason]}`
    : '';
}
/** Git拉取失败；仅保留固定错误码，不携带原始stderr或cause。 */
export class SourceFetchFailure extends Error {
  /** 不含敏感内容的失败类别。 */
  readonly code: SourceFetchCode;
  /** 设备本地诊断阶段，不包含 Git 原始输出，不改变平台错误码。 */
  stage: 'CREDENTIAL' | 'TRANSFER' | 'UNKNOWN' = 'UNKNOWN';
  /** 失败命令及退出码，禁止附加原始输出。 */
  diagnostic?: GitCommandDiagnostic;
  /** @param operation Git固定命令 @param exitCode 真实退出码 @param stderr 仅供内存中匹配固定分类，不保存原文 @returns 带安全诊断的原异常 */
  withCommand(
    operation: GitCommandDiagnostic['operation'],
    exitCode: number | null,
    stderr = '',
  ): this {
    const diagnostic = gitCommandDiagnostic({
      operation,
      exitCode,
      reason: gitFailureReason(stderr),
    });
    if (diagnostic) this.diagnostic = diagnostic;
    this.message = sourceFetchMessages[this.code] + gitCommandSummary(this.diagnostic);
    return this;
  }
  /** @param code 固定Git错误分类，默认未知失败；不接受任意错误正文 */
  constructor(code: SourceFetchCode = 'SOURCE_FETCH_FAILED') {
    super(sourceFetchMessages[code]);
    this.code = code;
  }
}
/**
 * 在设备内存中识别Git错误；只返回固定分类，未知文本不会回传。
 * @param stderr 有界Git标准错误，不持久化；空值使用空串
 * @param timedOut 是否触发90秒命令预算，优先于退出错误
 * @returns 固定失败类别，不含输入片段
 */
export function classifySourceFetch(stderr: string, timedOut = false): SourceFetchCode {
  if (timedOut || /timed? out|timeout was reached/i.test(stderr)) return 'SOURCE_FETCH_TIMEOUT';
  if (
    /could not resolve|couldn't resolve|name or service not known|nodename nor servname/i.test(
      stderr,
    )
  )
    return 'SOURCE_FETCH_DNS';
  if (
    /authentication failed|permission denied|could not read username|terminal prompts disabled|(?:returned error:|HTTP(?:\/[\d.]+)?\s+)\s*40[13]\b|access denied/i.test(
      stderr,
    )
  )
    return 'SOURCE_FETCH_AUTH';
  if (/couldn't find remote ref|remote ref .* not found|invalid refspec/i.test(stderr))
    return 'SOURCE_FETCH_BRANCH';
  if (
    /repository .*not found|repository not found|(?:returned error:|HTTP(?:\/[\d.]+)?\s+)\s*404\b/i.test(
      stderr,
    )
  )
    return 'SOURCE_FETCH_NOT_FOUND';
  if (/SSL|TLS|certificate|schannel/i.test(stderr)) return 'SOURCE_FETCH_TLS';
  if (
    /failed to connect|connection .*refused|connection .*reset|connection .*closed|empty reply|could not connect|network is unreachable|RPC failed|early EOF|HTTP\/2/i.test(
      stderr,
    )
  )
    return 'SOURCE_FETCH_NETWORK';
  return 'SOURCE_FETCH_FAILED';
}
