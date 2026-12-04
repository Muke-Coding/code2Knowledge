/** 多来源逆向真实浏览器与运行时验收；双Git及PRD/ERD、本地合成Claude协议替身，禁止冒充真实模型质量验收。 */
import { navigateWorkspace } from '../platform-navigation.js';
import { test, expect, type Page } from '../platform-test.js';
import { submitLogin } from '../platform-login.js';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parsePlatform } from '@c2k/contracts';
/** @param page 已登录页面 @param title 注册页面名称 @returns 通过工作台原生二级菜单切换，不绕过导航权限 */
async function navigate(page: Page, title: string): Promise<void> {
  await navigateWorkspace(page, title);
}
/** @param page 独立页面 @returns 真实管理员登录后直接进入逆向页，不伪造会话 */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await navigateWorkspace(page, '系统目录');
  await navigate(page, '逆向任务');
  await expect(page.getByRole('heading', { name: '逆向任务', exact: false })).toBeVisible();
}
/** @param page 当前页面 @param name 合成截图名 @returns 检查页面无横溢出并保存实际浏览器截图 */
async function capture(page: Page, name: string): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: `test-results/platform/${name}.png`,
    fullPage: true,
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
for (const width of [380, 900, 1440]) {
  test(`${width}px逆向空态、明确资料选择、必填错误及脏表单保护`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await login(page);
    await expect(page.getByText('暂无逆向任务')).toBeVisible();
    await expect(page.locator('.ant-pagination')).toHaveCount(0);
    await capture(page, `analyses-empty-${width}`);
    await page.getByRole('button', { name: '创建逆向', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '创建逆向', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('任务名称', { exact: true })).toBeFocused();
    await expect(dialog.getByRole('radio', { name: '添加资料', exact: true })).not.toBeChecked();
    await expect(dialog.getByRole('radio', { name: '仅代码', exact: true })).not.toBeChecked();
    await expect(dialog.getByRole('button', { name: '创建任务', exact: true })).toBeEnabled();
    await dialog.getByRole('button', { name: '创建任务', exact: true }).click();
    await expect(dialog.getByText('请明确是否添加资料')).toBeVisible();
    await capture(page, `analysis-form-${width}`);
    await dialog.getByLabel('任务名称', { exact: true }).fill('未提交合成输入');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '放弃未提交的逆向任务？' })).toBeVisible();
    await page.getByRole('button', { name: '继续填写', exact: true }).click();
    await expect(dialog.getByLabel('任务名称', { exact: true })).toHaveValue('未提交合成输入');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '放弃输入', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });
}
test('双仓库和PRD/ERD经真实daemon及平台校验回传候选，页面保留尝试和未审核边界', async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  const root = mkdtempSync(join(tmpdir(), 'c2k-analysis-ui-')),
    home = join(root, 'device');
  let daemon: ReturnType<typeof spawn> | undefined;
  try {
    const system = parsePlatform(
      'CatalogSystem',
      await post(page, '/api/v1/systems', { name: '多来源逆向合成系统', description: '' }),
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
          name: '逆向合成-' + alias,
          kind: document ? 'DOCUMENT' : 'REPOSITORY',
          locator: document
            ? 'analysis-design-spec'
            : `https://example.invalid/analysis-${alias}.git`,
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
        ['connect', '--server', 'http://127.0.0.1:15173', '--name', '多来源合成执行设备'],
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
        mkdirSync(join(docs, 'analysis-design-spec'));
        writeFileSync(join(docs, 'analysis-design-spec/PRD.md'), '# 合成PRD\n仅验证资料传输');
        writeFileSync(join(docs, 'analysis-design-spec/ERD.md'), '# 合成ERD\n仅验证资料传输');
        expect(
          await cli(['bind-documents', '--id', source.id, '--revision', '0', '--root', docs], home),
        ).toBe(0);
      }
    }
    const executable = join(root, 'claude-synthetic');
    writeFileSync(
      executable,
      `#!${process.execPath}\nif(process.argv.includes('--version')){console.log('2.1.270 (Claude Code)');process.exit(0)}require('node:fs').writeFileSync(${JSON.stringify(join(root, 'model-called'))},'called');let p='';process.stdin.on('data',x=>p+=x);process.stdin.on('end',()=>{const x=JSON.parse(p.slice(p.indexOf('{"product":'),p.indexOf('\\nSkill固定规范：')));if(x.sourceContext.sources.length!==4||!p.includes('合成PRD')||!p.includes('合成ERD'))process.exit(2);const files=x.templates.map(f=>({...f,content:f.content.replaceAll('需补充','合成结果，业务未验证').replaceAll('尚未分析','未验收业务语义').replace(/(preconditions|steps|data_changes|async_events|failures|compensation): \\[\\]/g,'$1: [合成场景未验证]')}));console.log(JSON.stringify({subtype:'success',is_error:false,structured_output:{files}}));});\n`,
      { mode: 0o700 },
    );
    const secret = join(root, 'model.key');
    writeFileSync(secret, 'synthetic-only-key', { mode: 0o600 });
    const profile = join(root, 'profile.json');
    writeFileSync(
      profile,
      JSON.stringify({
        executable,
        version: '2.1.270',
        endpoint: 'http://127.0.0.1:1',
        model: 'synthetic-only',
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

    await page.getByRole('button', { name: '创建逆向', exact: true }).click();
    const form = page.getByRole('dialog', { name: '创建逆向', exact: true });
    await form.getByLabel('任务名称', { exact: true }).fill('多来源合成闭环');
    await form.getByLabel('产品标识', { exact: true }).fill('fixture');
    await form.getByLabel('业务域标识', { exact: true }).fill('refund');
    await form.getByLabel('业务范围', { exact: true }).fill('验证多仓库和资料，不代表真实推理');
    await form.getByRole('radio', { name: '添加资料', exact: true }).check();
    await form.getByRole('searchbox', { name: '搜索逆向来源' }).fill('逆向合成-');
    await form.getByRole('searchbox', { name: '搜索逆向来源' }).press('Enter');
    for (const source of sources) {
      const row = form.getByRole('row').filter({ hasText: source.name }).first();
      await expect(row.getByRole('checkbox')).toBeEnabled();
      await row.getByRole('checkbox').check();
      await form
        .getByRole('textbox', { name: source.name + '材料标识', exact: true })
        .fill('alias_' + source.id.slice(0, 8));
    }
    await form.getByRole('combobox', { name: '执行设备' }).click();
    await page.getByTitle(/^多来源合成执行设备 · (在线|离线)$/).click();
    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
    await expect(form.getByText('请选择自己的有效设备', { exact: true })).not.toBeVisible();
    await form.getByRole('combobox', { name: '执行 CLI', exact: true }).click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: 'Claude Code' })
      .click();
    await capture(page, 'analysis-selected-1440');
    await form.getByRole('button', { name: '检查运行时', exact: true }).click();
    await expect(form.getByText('等待设备检查', { exact: true })).toBeVisible();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await form.getByRole('button', { name: '检查运行时', exact: true }).scrollIntoViewIfNeeded();
      await capture(page, `readiness-waiting-${width}`);
    }
    daemon = spawn(process.execPath, ['apps/runtime/dist/cli.js', 'start'], {
      env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home, C2K_LEGACY_SOURCE_BINDING: '1' },
      stdio: 'ignore',
    });
    await expect(
      form.getByText('本机配置与原料就绪；模型连通及逆向质量尚未验证', { exact: true }),
    ).toBeVisible({ timeout: 60000 });
    expect(existsSync(join(root, 'model-called'))).toBe(false);
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await form
        .getByText('本机配置与原料就绪；模型连通及逆向质量尚未验证', { exact: true })
        .scrollIntoViewIfNeeded();
      await capture(page, `readiness-complete-${width}`);
    }
    await form
      .getByRole('textbox', { name: sources[0]!.name + '材料标识', exact: true })
      .fill('updated_core');
    await expect(
      form.getByText('本机配置与原料就绪；模型连通及逆向质量尚未验证', { exact: true }),
    ).toHaveCount(0);
    await page.route('**/api/v1/readiness', async (route) => {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'READINESS_BUSY',
          message: '该设备已有检查，请等待完成或过期',
        }),
      });
    });
    await form.getByRole('button', { name: '检查运行时', exact: true }).click();
    await expect(form.getByRole('alert').filter({ hasText: '该设备已有检查' })).toBeVisible();
    await page.unroute('**/api/v1/readiness');
    await expect(form.getByRole('button', { name: '创建任务', exact: true })).toBeEnabled();
    await form.getByRole('button', { name: '创建任务', exact: true }).click();
    await expect(page.getByRole('region', { name: '逆向详情' })).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: '逆向详情', exact: true })
        .getByText('候选已接收', { exact: true })
        .first(),
    ).toBeVisible({ timeout: 60000 });
    await expect(page.getByRole('heading', { name: '尝试历史' })).toBeVisible();
    await expect(page.getByRole('link', { name: '查看知识成果' })).toBeVisible();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await capture(page, `analysis-success-${width}`);
    }
    const tasks = parsePlatform(
      'AnalysisPage',
      await (await page.request.get('/api/v1/analyses')).json(),
    );
    const task = tasks.items.find((value) => value.name === '多来源合成闭环')!;
    expect(task.state).toBe('SUCCEEDED');
    expect(task.sources).toHaveLength(3);
    const report = parsePlatform(
      'CandidateReport',
      await (await page.request.get('/api/v1/candidates/' + task.candidateId)).json(),
    );
    expect(report.mode).toBe('EXECUTED');
    expect(report.assets).toHaveLength(17);
    await page.getByRole('link', { name: '查看知识成果', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('candidate=' + task.candidateId));
    await expect(page.getByRole('region', { name: '候选版本', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: task.name, exact: true })).toBeVisible();
    await page.getByRole('link', { name: '查看生成任务', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('task=' + task.id));
    await expect(page.getByRole('region', { name: '逆向详情', exact: true })).toBeVisible();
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
    rmSync(root, { recursive: true, force: true });
  }
});
