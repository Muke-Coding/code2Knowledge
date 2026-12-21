/** Git来源失败契约；仅将固定类别与处理建议发给平台，Git输出只在设备内存中用于分类。 */
export const sourceFetchMessages = {
  SOURCE_FETCH_FAILED: '代码拉取失败：Git未提供可识别原因，请在设备检查仓库访问、分支和网络',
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
/** Git拉取失败；仅保留固定错误码，不携带原始stderr或cause。 */
export class SourceFetchFailure extends Error {
  /** 不含敏感内容的失败类别。 */
  readonly code: SourceFetchCode;
  /** 设备本地诊断阶段，不包含 Git 原始输出，不改变平台错误码。 */
  stage: 'CREDENTIAL' | 'TRANSFER' | 'UNKNOWN' = 'UNKNOWN';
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
