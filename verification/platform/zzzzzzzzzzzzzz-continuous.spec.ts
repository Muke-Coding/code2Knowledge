/** 多来源逆向真实浏览器与运行时验收；双Git及PRD/ERD、本地合成Claude协议替身，禁止冒充真实模型质量验收。 */
import { parsePlatform } from '@c2k/contracts';
import { expect, test, type Page } from '../platform-test.js';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { submitLogin } from '../platform-login.js';
import { navigateWorkspace } from '../platform-navigation.js';
import { claudeAcpLoopback, type AcpLoopback } from '../claude-acp-loopback.js';
/** @param page 独立页面 @returns 真实管理员登录后直接进入逆向页，不伪造会话 */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await navigateWorkspace(page, '系统目录');
  await page.goto('/workorders');
  await expect(page.getByRole('button', { name: '新建工单', exact: true }).first()).toBeVisible();
}
/** @param page 当前页面 @param name 合成截图名 @returns 检查页面无横溢出并保存实际浏览器截图 */
async function capture(page: Page, name: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  await page.screenshot({
    path: `test-results/platform/${name}.png`,
    fullPage: false,
    animations: 'disabled',
  });
}
/** @param page 已登录页面 @param path 同源写入路径 @param data 合成输入 @returns 经状态确认JSON；不输出凭证 */
async function post(page: Page, path: string, data: object): Promise<unknown> {
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  const response = await page.request.post(path, {
    headers: { [csrf.headerName]: csrf.token },
    data,
  });
  expect(response.status()).toBe(201);
  return response.json();
}
/** @param args 无密钥CLI参数 @param home 私有合成设备根 @param input 标准输入配对码，空为无 @returns 安全退出码，不记录凭证 */
async function cli(args: string[], home: string, input = ''): Promise<number> {
  const child = spawn(process.execPath, ['apps/runtime/dist/cli.js', ...args], {
    env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  child.stdin.end(input);
  const timer = setTimeout(() => child.kill('SIGKILL'), 25000);
  try {
    return await new Promise<number>((done, reject) => {
      child.once('error', reject);
      child.once('close', (code) => done(code ?? 1));
    });
  } finally {
    clearTimeout(timer);
  }
}
test('连续工单：双仓库资料、草稿恢复、真实设备执行、审核发布与MCP接入', async ({ page }) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  let acp: AcpLoopback | undefined;
  const root = mkdtempSync(join(tmpdir(), 'c2k-analysis-ui-')),
    home = join(root, 'device');
  let daemon: ReturnType<typeof spawn> | undefined;
  try {
    const system = parsePlatform(
      'CatalogSystem',
      await post(page, '/api/v1/systems', { name: '连续工单合成系统', description: '' }),
    );
    const actor = parsePlatform(
      'Session',
      await (await page.request.get('/api/v1/auth/session')).json(),
    );
    const sources = [];
    for (const alias of ['core', 'payments', 'design']) {
      const document = alias === 'design';
      const source = parsePlatform(
        'Source',
        await post(page, '/api/v1/sources', {
          name: '连续合成-' + alias,
          kind: document ? 'DOCUMENT' : 'REPOSITORY',
          locator: document ? 'spec-continuous' : `https://example.invalid/continuous-${alias}.git`,
          branch: document ? '' : 'main',
          enabled: true,
          systemIds: [system.id],
        }),
      );
      const csrf = parsePlatform(
        'Csrf',
        await (await page.request.get('/api/v1/auth/csrf')).json(),
      );
      expect(
        (
          await page.request.put(`/api/v1/sources/${source.id}/grants/true`, {
            headers: { [csrf.headerName]: csrf.token },
            data: { memberId: actor.id, revision: source.revision },
          })
        ).status(),
      ).toBe(204);
      sources.push(source);
    }
    const pairing = parsePlatform('Pairing', await post(page, '/api/v1/devices/pairings', {}));
    expect(
      await cli(
        ['connect', '--server', new URL(page.url()).origin, '--name', '连续工单设备'],
        home,
        pairing.code,
      ),
    ).toBe(0);
    for (const source of sources) {
      if (source.kind === 'REPOSITORY') {
        const repo = join(root, source.id);
        mkdirSync(repo);
        execFileSync('git', ['init', '-q', '-b', 'main', repo]);
        writeFileSync(
          join(repo, 'service.ts'),
          '/** 合成测试，不含客户业务。 */\nexport const example = 1;\n',
        );
        execFileSync('git', ['-C', repo, 'add', '.']);
        execFileSync('git', [
          '-C',
          repo,
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.invalid',
          'commit',
          '-qm',
          '合成初始版本',
        ]);
        expect(
          await cli(['bind-source', '--id', source.id, '--revision', '0', '--repo', repo], home),
        ).toBe(0);
      } else {
        const docs = join(root, 'docs');
        mkdirSync(docs);
        mkdirSync(join(docs, 'spec-continuous'));
        writeFileSync(join(docs, 'spec-continuous/PRD.md'), '# 合成PRD\n仅验证资料传输');
        writeFileSync(join(docs, 'spec-continuous/ERD.md'), '# 合成ERD\n仅验证资料传输');
        expect(
          await cli(['bind-documents', '--id', source.id, '--revision', '0', '--root', docs], home),
        ).toBe(0);
      }
    }
    const executable = join(root, 'claude-synthetic');
    writeFileSync(
      executable,
      `#!${process.execPath}\nif(process.argv.includes('--version')){console.log('2.1.270 (Claude Code)');process.exit(0)}require('node:fs').writeFileSync(${JSON.stringify(join(root, 'model-called'))},'called');let p='';process.stdin.on('data',x=>p+=x);process.stdin.on('end',()=>{const x=JSON.parse(p.slice(p.indexOf('{"product":'),p.indexOf('\\nSkill固定规范：')));if(x.sourceContext.sources.length!==4||!p.includes('合成PRD')||!p.includes('合成ERD'))process.exit(2);const files=x.templates.map(f=>({...f,content:f.content.replaceAll('需补充','合成结果，业务未验证').replaceAll('尚未分析','未验收业务语义').replace(/(preconditions|steps|data_changes|async_events|failures|compensation): \\[\\]/g,'$1: [合成场景未验证]')}));console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'正在分析合成业务材料'}]}}));setTimeout(()=>console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:{files}})),5000);});\n`,
      { mode: 0o700 },
    );
    if (process.env.C2K_TEST_ACP === '1')
      acp = await claudeAcpLoopback(() => writeFileSync(join(root, 'model-called'), 'called'));
    const secret = join(root, 'model.key');
    writeFileSync(secret, 'synthetic-only-key', { mode: 0o600 });
    const profile = join(root, 'profile.json');
    writeFileSync(
      profile,
      JSON.stringify({
        executable: acp?.executable ?? executable,
        version: acp?.version ?? '2.1.270',
        endpoint: acp?.endpoint ?? 'http://127.0.0.1:1',
        model: acp ? 'claude-sonnet-4-6' : 'synthetic-only',
        secretFile: secret,
      }),
      { mode: 0o600 },
    );
    expect(await cli(['configure-agent', '--file', profile], home)).toBe(0);
    const stored = JSON.parse(readFileSync(join(home, 'device.json'), 'utf8'));
    expect(
      (
        await page.request.post('/runtime/v1/inventory', {
          headers: { Authorization: 'Bearer ' + stored.token },
          data: {
            agents: ['claude', 'codex', 'opencode', 'codebuddy'].map((id) => ({
              id,
              state: id === 'claude' ? 'FOUND' : 'NOT_FOUND',
              version: id === 'claude' ? '2.1.270' : '',
            })),
          },
        })
      ).status(),
    ).toBe(200);

    daemon = spawn(process.execPath, ['apps/runtime/dist/cli.js', 'start'], {
      env: {
        PATH: process.env.PATH,
        C2K_RUNTIME_HOME: home,
        C2K_LEGACY_SOURCE_BINDING: '1',
        C2K_DIRECTORY_PICKER_RESULT: join(root, 'docs', 'spec-continuous'),
      },
      stdio: 'ignore',
    });

    await page.getByRole('button', { name: '新建工单', exact: true }).first().click();
    const createDialog = page.getByRole('region', { name: '新建逆向工单', exact: true });
    await expect(createDialog).toBeVisible();
    await createDialog.getByLabel('工单名称', { exact: true }).fill('采购到入库合成验收');
    await createDialog
      .getByLabel('业务范围', { exact: true })
      .fill('工程链路验证，包含双仓库PRD和ERD；业务质量未验证');
    await createDialog.getByRole('radio', { name: '添加资料', exact: true }).check();
    await createDialog
      .getByRole('searchbox', { name: '搜索工单来源', exact: true })
      .fill('连续合成-');
    await createDialog.getByRole('searchbox', { name: '搜索工单来源', exact: true }).press('Enter');
    for (const source of sources) {
      const row = createDialog
        .locator('.workorder-source-table')
        .getByRole('row')
        .filter({ hasText: source.name });
      await expect(row.getByRole('checkbox')).toBeEnabled();
      await row.getByRole('checkbox').check();
    }
    await createDialog.getByRole('combobox', { name: '执行设备', exact: true }).click();
    await page.getByTitle(/^连续工单设备 · (在线|离线)$/).click();
    await createDialog.getByRole('combobox', { name: '执行 CLI', exact: true }).click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: 'Claude Code' })
      .click();
    await createDialog.getByRole('button', { name: '选择目录', exact: true }).click();
    await expect(createDialog.getByText(/已选择 · 2 个文件/)).toBeVisible({ timeout: 20000 });
    await createDialog.getByRole('button', { name: '保存草稿', exact: true }).click();
    await expect(page).toHaveURL(/workorders\?workorder=/);
    const workorderUrl = page.url();
    await page.reload();
    await expect(page.getByLabel('工单名称', { exact: true })).toHaveValue('采购到入库合成验收');
    await expect(
      page.locator('.ant-select-selection-item').filter({ hasText: 'Claude Code' }),
    ).toBeVisible();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await capture(page, `workorder-prepared-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: '切换深色', exact: true }).click();
    await capture(page, 'workorder-prepared-dark-1440');
    await page.getByRole('button', { name: '切换浅色', exact: true }).click();
    await page.getByRole('button', { name: '开始逆向', exact: true }).click();
    await expect(page.getByText('执行中', { exact: true })).toBeVisible({ timeout: 30000 });
    await page.reload();
    await expect(page).toHaveURL(workorderUrl);
    await expect(page.getByText('执行中', { exact: true })).toBeVisible();
    const progress = page.getByRole('region', { name: '执行日志', exact: true });
    await expect(progress.getByLabel('可读执行日志')).toBeVisible({ timeout: 15000 });
    await expect(progress.getByText('原始日志', { exact: true })).toHaveCount(0);
    await expect(progress).not.toHaveAttribute('data-output-bytes', '0');
    await expect(progress.getByText('执行过程', { exact: true })).toBeVisible();
    await capture(page, 'execution-progress-running-1440');
    await expect(page.getByRole('button', { name: '提交审核', exact: true })).toBeVisible({
      timeout: 60000,
    });
    await page.getByRole('tab', { name: '执行过程' }).click();
    await expect(progress).not.toHaveAttribute('data-output-bytes', '0');
    await page.reload();
    await expect(progress).not.toHaveAttribute('data-output-bytes', '0');
    await expect(progress.getByLabel('可读执行日志')).toBeVisible();
    // 合成失权响应验证日志视图立即清空；恢复接口后从持久化字节重读。
    await page.route('**/api/v1/analyses/*/events?after=*', (route) =>
      route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '合成输出读取失权' } }),
    );
    await page.reload();
    await expect(progress.getByRole('alert')).toContainText('合成输出读取失权');
    await expect(progress.locator('.xterm')).toHaveCount(0);
    await expect(progress.getByLabel('可读执行日志')).toBeHidden();
    await page.unroute('**/api/v1/analyses/*/events?after=*');
    await progress.getByRole('button', { name: '重新读取' }).click();
    await expect(progress).not.toHaveAttribute('data-output-bytes', '0');
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await progress.scrollIntoViewIfNeeded();
      await expect(progress.getByLabel('可读执行日志')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: `test-results/platform/execution-progress-${width}.png`,
        animations: 'disabled',
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: '切换深色', exact: true }).click();
    await progress.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: 'test-results/platform/execution-progress-dark-1440.png',
      animations: 'disabled',
    });
    await page.getByRole('button', { name: '切换浅色', exact: true }).click();
    await page.route('**/api/v1/analyses/*/events?after=*', (route) => route.abort('failed'));
    await page.reload();
    await expect(progress.getByRole('button', { name: '重新读取' })).toBeVisible();
    await expect(progress.locator('.xterm')).toHaveCount(0);
    await page.unroute('**/api/v1/analyses/*/events?after=*');
    await progress.getByRole('button', { name: '重新读取' }).click();
    await expect(progress).not.toHaveAttribute('data-output-bytes', '0');

    await page.getByRole('button', { name: '提交审核', exact: true }).click();
    const submit = page.getByRole('dialog', { name: '提交候选审核', exact: true });
    await submit.getByRole('radio', { name: '自己审核', exact: true }).check();
    await submit.getByRole('button', { name: '提交审核', exact: true }).click();
    await expect(page).toHaveURL(workorderUrl);
    await page.getByRole('button', { name: '确认审核', exact: true }).click();
    const decision = page.getByRole('dialog', { name: '确认本候选版本', exact: true });
    await decision.getByLabel('审核意见', { exact: true }).fill('合成工程验收通过，未确认业务语义');
    await decision.getByRole('button', { name: '确认审核', exact: true }).click();
    await page.getByRole('button', { name: '发布到知识库', exact: true }).click();
    const publication = page.getByRole('dialog', { name: '发布到知识库', exact: true });
    await publication
      .getByRole('searchbox', { name: '新建目标集合名称', exact: true })
      .fill('供应链合成知识库');
    await publication.getByRole('button', { name: '创建并选中', exact: true }).click();
    await expect(
      publication.getByRole('button', { name: '构建并发布', exact: true }),
    ).toBeEnabled();
    await publication.getByRole('button', { name: '构建并发布', exact: true }).click();
    await page.getByRole('link', { name: '查看知识集合与发布状态', exact: true }).click();
    await expect(page.getByRole('button', { name: '发布历史', exact: true })).toBeVisible();
    await expect(page.locator('.knowledge-result-button').first()).toBeVisible({ timeout: 30000 });
    await page.locator('.knowledge-result-button').first().click();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      if (width === 380)
        await expect(page.locator('.workspace')).toHaveClass(/workspace-collapsed/);
      await capture(page, `knowledge-reader-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: '切换深色', exact: true }).click();
    await capture(page, 'knowledge-reader-dark-1440');
    await page.getByRole('button', { name: '切换浅色', exact: true }).click();
    await page.getByRole('button', { name: 'MCP 接入', exact: true }).click();
    await page.getByRole('button', { name: '新建接入', exact: true }).click();
    const mcp = page.getByRole('dialog', { name: '新建 MCP 接入', exact: true });
    await mcp.getByLabel('接入名称', { exact: true }).fill('合成消费接入');
    await mcp.getByRole('combobox', { name: 'MCP知识集合', exact: true }).click();
    await page.getByTitle('供应链合成知识库', { exact: true }).click();
    await mcp.getByLabel('接入名称', { exact: true }).click();
    const issuedResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/mcp-endpoints') && response.request().method() === 'POST',
    );
    await mcp.getByRole('button', { name: '确定', exact: true }).click();
    // 同一实际发布结果经MCP读取；凭证仅留测试内存，不进入截图、异常正文或控制台。
    const credential = parsePlatform('McpCredential', await (await issuedResponse).json());
    const collections = parsePlatform(
      'KnowledgePage',
      await (
        await page.request.get(
          '/api/v1/knowledge?page=1&keyword=' + encodeURIComponent('供应链合成知识库'),
        )
      ).json(),
    );
    expect(collections.items).toHaveLength(1);
    const mcpResponse = await page.request.post('/mcp', {
      headers: {
        Authorization: 'Bearer ' + credential.token,
        Accept: 'application/json, text/event-stream',
      },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'search_knowledge',
          arguments: { collectionId: collections.items[0]!.id, query: '合成' },
        },
      },
    });
    expect(mcpResponse.status()).toBe(200);
    const retrieval = await mcpResponse.text();
    expect(retrieval.includes('"isError":true')).toBe(false);
    expect(retrieval.includes('合成')).toBe(true);

    await expect(page.getByRole('dialog', { name: '保存接入凭证', exact: true })).toBeVisible();
    // 凭证不进入截图或日志；关闭后界面不保留其正文。
    await page.getByRole('button', { name: '我已保存', exact: true }).click();
    await expect(page.getByText('Bearer ', { exact: false })).toHaveCount(0);
    await page.goto('/workorders');
    await expect(page.getByRole('button', { name: '新建工单', exact: true }).first()).toBeVisible();
    await expect(page.getByRole('table').filter({ hasText: '采购到入库合成验收' })).toBeVisible();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      if (width === 380)
        await expect
          .poll(async () => (await page.locator('.sidebar').boundingBox())?.width ?? 999)
          .toBeLessThanOrEqual(73);
      await page.screenshot({
        path: `test-results/platform/workorders-table-${width}.png`,
        fullPage: false,
        animations: 'disabled',
      });
    }
    if (acp) expect(acp.requests()).toBeGreaterThan(0);
  } finally {
    if (daemon && daemon.exitCode === null) {
      daemon.kill('SIGTERM');
      await new Promise<void>((done) => {
        daemon!.once('close', () => done());
        setTimeout(() => {
          daemon!.kill('SIGKILL');
          done();
        }, 15000).unref();
      });
    }
    if (acp) {
      await acp.close();
    }
    rmSync(root, { recursive: true, force: true });
  }
});

// 验证首屏创建失败保留输入、离开保护和恢复；只注入失败，保存与重新读取仍走真实服务端。
test('工单首屏创建失败保留输入、离开确认与重载恢复', async ({ page }) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(15000);
  await login(page);
  const system = parsePlatform(
    'CatalogSystem',
    await post(page, '/api/v1/systems', { name: '首屏创建合成系统', description: '' }),
  );
  const actor = parsePlatform(
    'Session',
    await (await page.request.get('/api/v1/auth/session')).json(),
  );
  const source = parsePlatform(
    'Source',
    await post(page, '/api/v1/sources', {
      name: '首屏创建合成仓库',
      kind: 'REPOSITORY',
      locator: 'https://example.invalid/first-screen.git',
      branch: 'main',
      enabled: true,
      systemIds: [system.id],
    }),
  );
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  expect(
    (
      await page.request.put(`/api/v1/sources/${source.id}/grants/true`, {
        headers: { [csrf.headerName]: csrf.token },
        data: { memberId: actor.id, revision: source.revision },
      })
    ).status(),
  ).toBe(204);
  const pair = parsePlatform('Pairing', await post(page, '/api/v1/devices/pairings', {}));
  const paired = await page.request.post('/runtime/v1/pair', {
    data: { code: pair.code, name: '首屏创建设备', os: 'darwin', arch: 'arm64', version: '1' },
  });
  expect(paired.status()).toBe(201);
  const device = await paired.json();
  expect(
    (
      await page.request.post('/runtime/v1/inventory', {
        headers: { Authorization: 'Bearer ' + device.token },
        data: {
          agents: ['claude', 'codex', 'opencode', 'codebuddy'].map((id) => ({
            id,
            state: ['codex', 'opencode'].includes(id) ? 'FOUND' : 'NOT_FOUND',
            version: id === 'codex' ? '0.162.1' : id === 'opencode' ? '1.18.31' : '',
          })),
        },
      })
    ).status(),
  ).toBe(200);
  await page.getByRole('button', { name: '新建工单', exact: true }).first().click();
  const dialog = page.getByRole('region', { name: '新建逆向工单', exact: true });
  await expect(page).toHaveURL(/workorders\?mode=new/);
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dialog.getByLabel('工单名称', { exact: true }).fill('网络恢复合成草稿');
  await dialog.getByLabel('业务范围', { exact: true }).fill('验证首屏创建和失败恢复');
  await dialog
    .getByRole('searchbox', { name: '搜索工单来源', exact: true })
    .fill('首屏创建合成仓库');
  await dialog.getByRole('searchbox', { name: '搜索工单来源', exact: true }).press('Enter');
  await expect(
    dialog
      .locator('.workorder-source-table')
      .getByRole('row')
      .filter({ hasText: source.name })
      .getByRole('checkbox'),
  ).toBeEnabled();
  await dialog
    .locator('.workorder-source-table')
    .getByRole('row')
    .filter({ hasText: source.name })
    .getByRole('checkbox')
    .check();
  await dialog.getByRole('combobox', { name: '执行设备', exact: true }).click();
  await page.getByTitle(/^首屏创建设备 · (在线|离线)$/).click();
  await dialog.getByRole('combobox', { name: '执行 CLI', exact: true }).click();
  await expect(
    page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: 'OpenCode' }),
  ).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: '协议', exact: true })).toHaveCount(0);
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: 'Codex' })
    .click();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await capture(page, `workorder-create-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/v1/workorders/*', (route) =>
    route.request().method() === 'PUT' ? route.abort('failed') : route.continue(),
  );
  await dialog.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: '无法连接平台' })).toBeVisible();
  await expect(dialog.getByLabel('工单名称', { exact: true })).toHaveValue('网络恢复合成草稿');
  await dialog.getByRole('button', { name: '返回列表', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '继续编辑', exact: true }).click();
  await page.unroute('**/api/v1/workorders/*');
  await dialog.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page).toHaveURL(/workorders\?workorder=/);
  await page.reload();
  await expect(page.getByLabel('工单名称', { exact: true })).toHaveValue('网络恢复合成草稿');
});

// 仅验证任务选择与恢复；安全清单使用合成探测数据，不启动任何真实CLI。
/** @param page 当前准备页面 @param name 完整设备名 @returns 使用原生方向键遍历当前设备选项，虚拟列表中不可见项也可正常选择；找不到时使测试失败 */
async function chooseDevice(page: Page, name: string): Promise<void> {
  const input = page.getByRole('combobox', { name: '执行设备', exact: true });
  await input.focus();
  if ((await input.getAttribute('aria-expanded')) !== 'true') await input.press('ArrowDown');
  const count = (await (await page.request.get('/api/v1/devices')).json()).length;
  for (let index = 0; index <= count; index++) {
    const active = page
      .locator('.ant-select-dropdown')
      .filter({ has: page.locator('[id="' + (await input.getAttribute('aria-controls')) + '"]') })
      .locator('.ant-select-item-option-active');
    if ((await active.textContent())?.startsWith(name + ' · ')) {
      await input.press('Enter');
      await input.press('Escape');
      await expect(input).toHaveAttribute('aria-expanded', 'false');
      return;
    }
    await input.press('ArrowDown');
  }
  throw new Error('设备列表未找到合成验收设备');
}
test('工单CLI选择按设备切换、失败重试并持久化Codex', async ({ page }) => {
  await login(page);
  const devices: string[] = [];
  for (const name of ['CLI选择设备A', 'CLI选择设备B']) {
    const pair = parsePlatform('Pairing', await post(page, '/api/v1/devices/pairings', {}));
    const response = await page.request.post('/runtime/v1/pair', {
      data: { code: pair.code, name, os: 'test', arch: 'test', version: '1' },
    });
    expect(response.status()).toBe(201);
    const device = await response.json();
    devices.push(device.id);
    expect(
      (
        await page.request.post('/runtime/v1/inventory', {
          headers: { Authorization: 'Bearer ' + device.token },
          data: {
            agents: ['claude', 'codex', 'opencode', 'codebuddy'].map((id) => ({
              id,
              state: name.endsWith('A') && ['claude', 'codex'].includes(id) ? 'FOUND' : 'NOT_FOUND',
              version:
                name.endsWith('A') && id === 'claude'
                  ? '2.1.270'
                  : name.endsWith('A') && id === 'codex'
                    ? '0.162.1'
                    : '',
            })),
          },
        })
      ).status(),
    ).toBe(200);
  }
  const system = parsePlatform(
    'CatalogSystem',
    await post(page, '/api/v1/systems', { name: 'CLI选择合成系统', description: '' }),
  );
  const actor = parsePlatform(
    'Session',
    await (await page.request.get('/api/v1/auth/session')).json(),
  );
  const source = parsePlatform(
    'Source',
    await post(page, '/api/v1/sources', {
      name: 'CLI选择合成仓库',
      kind: 'REPOSITORY',
      locator: 'https://example.invalid/cli-select.git',
      branch: 'main',
      enabled: true,
      systemIds: [system.id],
    }),
  );
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  expect(
    (
      await page.request.put(`/api/v1/sources/${source.id}/grants/true`, {
        headers: { [csrf.headerName]: csrf.token },
        data: { memberId: actor.id, revision: source.revision },
      })
    ).status(),
  ).toBe(204);
  await page.getByRole('button', { name: '新建工单', exact: true }).first().click();
  const dialog = page.getByRole('region', { name: '新建逆向工单', exact: true });
  await dialog.getByLabel('工单名称', { exact: true }).fill('CLI持久化合成草稿');
  await dialog.getByLabel('业务范围', { exact: true }).fill('验证设备和CLI切换');
  await dialog.getByRole('searchbox', { name: '搜索工单来源', exact: true }).fill(source.name);
  await dialog.getByRole('searchbox', { name: '搜索工单来源', exact: true }).press('Enter');
  await expect(
    dialog
      .locator('.workorder-source-table')
      .getByRole('row')
      .filter({ hasText: source.name })
      .getByRole('checkbox'),
  ).toBeEnabled();
  await dialog
    .locator('.workorder-source-table')
    .getByRole('row')
    .filter({ hasText: source.name })
    .getByRole('checkbox')
    .check();
  const agent = dialog.getByRole('combobox', { name: '执行 CLI', exact: true });
  await expect(agent).toBeDisabled();
  await chooseDevice(page, 'CLI选择设备A');
  await expect(agent).toBeEnabled();
  await expect(agent).toBeEnabled();
  await agent.focus();
  await agent.press('ArrowDown');
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: 'Codex' })
    .click();
  await expect(
    page.locator('.ant-select-selection-item').filter({ hasText: 'Codex' }),
  ).toBeVisible();
  await chooseDevice(page, 'CLI选择设备B');
  await expect(page.locator('.ant-select-selection-item').filter({ hasText: 'Codex' })).toHaveCount(
    0,
  );
  await expect(agent).toBeEnabled();
  await agent.focus();
  await agent.press('ArrowDown');
  await expect(page.getByText('未发现可执行 CLI', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.route(
    '**/api/v1/devices/' + devices[0] + '/runtimes',
    (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }),
    { times: 1 },
  );
  await chooseDevice(page, 'CLI选择设备A');
  await expect(page.getByText('清单读取失败', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '刷新执行 CLI', exact: true }).click();
  await expect(agent).toBeEnabled();
  await expect(agent).toBeEnabled();
  await agent.focus();
  await agent.press('ArrowDown');
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: 'Codex' })
    .click();
  await dialog.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page).toHaveURL(/workorders\?workorder=/);
  const url = new URL(page.url()),
    id = url.searchParams.get('workorder');
  const saved = parsePlatform(
    'Workorder',
    await (await page.request.get('/api/v1/workorders/' + id)).json(),
  );
  expect(saved.definition.agentId).toBe('codex');
  await page.reload();
  await expect(
    page.locator('.ant-select-selection-item').filter({ hasText: 'Codex' }),
  ).toBeVisible();
});
