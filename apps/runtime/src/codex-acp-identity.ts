/** Codex ACP身份投影；只带入当前供应商必要身份，不复制其他账号数据或可轮换刷新令牌。 */
/**
 * 投影受支持的Codex文件身份，拒绝空库和未知形态。
 * @param text 本机私有auth.json正文，不得进入平台或日志
 * @param now 当前毫秒时间，测试可固定；OAuth须保留至少30分钟有效期
 * @returns 最小JSON文件正文；OAuth保留空刷新字段以满足CLI格式，但不能刷新原账号
 * @throws {Error} 身份缺失、JWT不可解析或即将过期；用户须在原CLI重新登录后重试
 */
export function codexAcpIdentity(text: string, now = Date.now()): string {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Codex身份格式不受支持');
  const identity = value as Record<string, unknown>;
  if (typeof identity.OPENAI_API_KEY === 'string' && identity.OPENAI_API_KEY.trim())
    return JSON.stringify({ OPENAI_API_KEY: identity.OPENAI_API_KEY });
  const raw = identity.tokens;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Codex缺少受支持文件身份');
  const tokens = raw as Record<string, unknown>;
  if (typeof tokens.access_token !== 'string' || typeof tokens.id_token !== 'string')
    throw new Error('Codex账号令牌不完整');
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(tokens.access_token.split('.')[1] ?? '', 'base64url').toString('utf8'),
    );
    if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new Error();
    const exp = (claims as Record<string, unknown>).exp;
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp * 1000 <= now + 1800000)
      throw new Error();
  } catch {
    throw new Error('Codex账号访问令牌已过期或无法验证有效期，请在原CLI重新登录');
  }
  return JSON.stringify({
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: {
      access_token: tokens.access_token,
      id_token: tokens.id_token,
      refresh_token: '',
      ...(typeof tokens.account_id === 'string' ? { account_id: tokens.account_id } : {}),
    },
    // 只记录当前投影时间，避免CLI因旧last_refresh触发刷新；不延长JWT真实有效期。
    last_refresh: new Date(now).toISOString(),
  });
}
