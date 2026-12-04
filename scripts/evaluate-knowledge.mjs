/** 已发布知识的只读检索评测入口；使用专用测试账号，凭证仅从指定文件读取，详细结果只写本机私有报告。 */
import { request } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

/**
 * 执行已授权集合的中文召回检查，不发布、不授权、不重建索引。
 * @returns {Promise<void>} 任一预期不符设置失败退出码，报告不包含会话或密钥。
 * @throws {Error} 参数、登录、接口或夹具格式异常时以固定消息终止，不输出原始响应。
 */
async function evaluate() {
  const [server, collection, username, passwordFile, casesFile, reportFile] = process.argv.slice(2);
  if (!server || !collection || !username || !passwordFile || !casesFile || !reportFile)
    throw new Error(
      '用法：node scripts/evaluate-knowledge.mjs 平台地址 集合ID 登录名 密码文件 用例文件 本机报告文件',
    );
  const address = new URL(server);
  if (address.username || address.password || address.search || address.hash)
    throw new Error('平台地址不能携带凭证或查询参数');
  const corpus = JSON.parse(readFileSync(casesFile, 'utf8'));
  if (!Array.isArray(corpus.cases) || !corpus.cases.length) throw new Error('评测用例为空');
  const api = await request.newContext({ baseURL: server });
  try {
    const csrfResponse = await api.get('/api/v1/auth/csrf');
    if (!csrfResponse.ok()) throw new Error('无法获取登录上下文');
    const csrf = await csrfResponse.json();
    const login = await api.post('/api/v1/auth/login', {
      headers: { [csrf.headerName]: csrf.token },
      form: { username, password: readFileSync(passwordFile, 'utf8').trim() },
    });
    if (!login.ok()) throw new Error('评测账号登录失败');
    const results = [];
    for (const item of corpus.cases) {
      if (
        typeof item.query !== 'string' ||
        !Array.isArray(item.expectedTitles) ||
        !Array.isArray(item.modes)
      )
        throw new Error('评测用例格式无效');
      for (const mode of item.modes) {
        if (!['keyword', 'semantic', 'hybrid'].includes(mode)) throw new Error('评测检索方式无效');
        const response = await api.get(
          `/api/v1/knowledge/${encodeURIComponent(collection)}/search?${new URLSearchParams({ keyword: item.query, mode })}`,
        );
        if (!response.ok()) throw new Error('评测检索请求失败，请检查账号范围和索引状态');
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error('评测检索响应无效');
        const top = rows.slice(0, 5).map((row) => row.title);
        const rank = top.findIndex((title) => item.expectedTitles.includes(title));
        const unique = new Set(rows.map((row) => row.entryKey)).size === rows.length;
        const passed = unique && (item.expectedTitles.length ? rank >= 0 : rows.length === 0);
        results.push({
          query: item.query,
          mode,
          passed,
          reciprocalRank: rank < 0 ? 0 : 1 / (rank + 1),
          topTitles: top,
        });
      }
    }
    const report = resolve(reportFile);
    mkdirSync(dirname(report), { recursive: true, mode: 0o700 });
    writeFileSync(report, JSON.stringify({ name: corpus.name, results }, null, 2), {
      mode: 0o600,
      flag: 'wx',
    });
    const passed = results.filter((row) => row.passed).length;
    console.log(`检索评测 ${passed}/${results.length} 通过；详细结果已写入指定本机报告。`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    try {
      const response = await api.get('/api/v1/auth/csrf');
      if (response.ok()) {
        const csrf = await response.json();
        const logout = await api.post('/api/v1/auth/logout', {
          headers: { [csrf.headerName]: csrf.token },
        });
        if (!logout.ok()) {
          console.error('评测会话退出失败，请检查平台会话服务。');
          process.exitCode = 1;
        }
      }
    } finally {
      await api.dispose();
    }
  }
}
await evaluate().catch(() => {
  console.error('检索评测未完成；检查参数、凭证文件、权限、索引和报告路径，现有报告不会覆盖。');
  process.exitCode = 1;
});
