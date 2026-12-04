/** 仓库Excel新增验收：模板可填写、上传只预览、显式提交、失败保留，以及创建动作权限过滤。 */
import { expect, test } from '@playwright/test';
import write from '../../apps/web/node_modules/write-excel-file/node/index.js';
import { readSheet } from '../../apps/web/node_modules/read-excel-file/node/index.js';
import { parseSourceRows, sourceExcelHeaders } from '../../apps/web/src/source-excel';

for (const width of [380, 900, 1440]) {
  test(`Excel模板、预览和提交 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    const writes: unknown[] = [];
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/v1/auth/csrf')
        return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-token' } });
      if (path === '/api/v1/auth/session')
        return route.fulfill({
          json: {
            id: 'admin',
            username: 'admin',
            displayName: '管理员',
            tenantName: '测试企业',
            role: 'ADMIN',
            permissions: ['catalog.read', 'source.read', 'source.create'],
            navigation: [
              {
                path: '/systems',
                title: '系统管理',
                group: 'resources',
                groupTitle: '资源管理',
                groupOrder: 0,
                permission: 'catalog.read',
                visible: true,
              },
            ],
          },
        });
      if (path === '/api/v1/systems/product')
        return route.fulfill({ json: { id: 'product', name: '商品中心', description: '' } });
      if (path === '/api/v1/systems')
        return route.fulfill({ json: [{ id: 'product', name: '商品中心', description: '' }] });
      if (path === '/api/v1/sources/import') {
        writes.push(route.request().postDataJSON());
        if (writes.length === 1)
          return route.fulfill({
            status: 409,
            json: { code: 'IMPORT_CONFLICT', message: '已有相同定位但配置不同的仓库' },
          });
        return route.fulfill({ json: { createdCount: 1, reusedCount: 0, sourceIds: ['repo'] } });
      }
      if (path === '/api/v1/sources')
        return route.fulfill({ json: { items: [], total: 0, page: 1 } });
      return route.fulfill({ json: [] });
    });
    await page.goto('/systems?system=product');
    await expect(page.getByRole('button', { name: '新增仓库', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '批量新增', exact: true }).click();
    const modal = page.getByRole('dialog');
    const pending = page.waitForEvent('download');
    await modal.getByRole('button', { name: '下载模板', exact: true }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe('仓库批量新增模板.xlsx');
    expect((await readSheet((await download.path())!, 1))[0]).toEqual(sourceExcelHeaders);
    const file = await write([
      sourceExcelHeaders,
      ['商品服务', '代码仓库', 'https://git.example.invalid/product.git', 'main', '启用', ''],
    ]).toBuffer();
    await modal.locator('input[type=file]').setInputFiles({
      name: '仓库.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: file,
    });
    await expect(modal.getByText('商品服务', { exact: true })).toBeVisible();
    expect(writes).toHaveLength(0);
    await modal.getByRole('button', { name: '新增 1 条', exact: true }).click();
    await expect(page.getByText('已有相同定位但配置不同的仓库', { exact: true })).toBeVisible();
    await expect(modal.getByText('商品服务', { exact: true })).toBeVisible();
    await modal.getByRole('button', { name: '新增 1 条', exact: true }).click();
    await expect(page.getByText('新增 1 条，复用 0 条', { exact: true })).toBeVisible();
    expect(writes[1]).toEqual([
      {
        name: '商品服务',
        kind: 'REPOSITORY',
        locator: 'https://git.example.invalid/product.git',
        branch: 'main',
        enabled: true,
        systemIds: ['product'],
        revision: 0,
      },
    ]);
    await modal.locator('input[type=file]').setInputFiles({
      name: '坏文件.xlsx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('invalid'),
    });
    await expect(
      page.getByText('Excel文件无法读取，请使用下载的模板重新填写。', { exact: true }),
    ).toBeVisible();
    await expect(modal.getByRole('button', { name: '新增', exact: true })).toBeDisabled();
    await modal
      .locator('input[type=file]')
      .setInputFiles({ name: '仓库.xlsx', mimeType: 'application/octet-stream', buffer: file });
    await expect(modal.getByText('商品服务', { exact: true })).toBeVisible();
    await expect(modal.getByRole('button', { name: '新增 1 条', exact: true })).toBeEnabled();
    await expect(modal.getByText('当前系统', { exact: true })).toBeVisible();
    await page
      .locator('.ant-notification-notice-close')
      .evaluateAll((buttons) => buttons.forEach((button) => (button as HTMLElement).click()));
    await expect(page.locator('.ant-notification-notice')).toHaveCount(0);
    await page.screenshot({ path: `.local/source-import-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const formula = await write([
      sourceExcelHeaders,
      [
        '商品服务',
        '代码仓库',
        'https://git.example.invalid/product.git',
        'main',
        { type: 'Formula', value: '"停用"' },
        '',
      ],
    ]).toBuffer();
    await modal
      .locator('input[type=file]')
      .setInputFiles({ name: '公式.xlsx', mimeType: 'application/octet-stream', buffer: formula });
    await expect(
      page.getByText('Excel包含公式，请将公式粘贴为文本值后重新上传。', { exact: true }),
    ).toBeVisible();
    await expect(modal.getByRole('button', { name: '新增', exact: true })).toBeDisabled();
    const credentials = await write([
      sourceExcelHeaders,
      ['错误地址', '', 'https://user:password@example.invalid/r.git', 'main'],
    ]).toBuffer();
    await modal.locator('input[type=file]').setInputFiles({
      name: '地址.xlsx',
      mimeType: 'application/octet-stream',
      buffer: credentials,
    });
    await expect(
      page.getByText('第 2 行：Git地址不能包含账号密码、查询参数或片段。', { exact: true }),
    ).toBeVisible();
    expect(writes).toHaveLength(2);
    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill({
        json: {
          id: 'reader',
          username: 'reader',
          displayName: '只读成员',
          tenantName: '测试企业',
          role: 'MEMBER',
          permissions: ['catalog.read', 'source.read'],
          navigation: [
            {
              path: '/systems',
              title: '系统管理',
              group: 'resources',
              groupTitle: '资源管理',
              groupOrder: 0,
              permission: 'catalog.read',
              visible: true,
            },
          ],
        },
      }),
    );
    await page.reload();
    await expect(page.getByRole('button', { name: '刷新仓库', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '批量新增', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '新增仓库', exact: true })).toHaveCount(0);
  });
}

test('表头、必填、重复及资料字段验证', async () => {
  expect(() => parseSourceRows([['错误表头']], 'system')).toThrow('表头不匹配');
  expect(() =>
    parseSourceRows([sourceExcelHeaders, ['仓库', '', 'https://example.invalid/r.git']], 'system'),
  ).toThrow('必须填写分支');
  const row = ['仓库', '', 'https://example.invalid/r.git', 'main'];
  expect(() => parseSourceRows([sourceExcelHeaders, row, row], 'system')).toThrow('第 3 行');
  expect(() => parseSourceRows([sourceExcelHeaders, row])).toThrow('关联系统ID');
  expect(
    parseSourceRows(
      [sourceExcelHeaders, ['资料', '运行时资料', 'docs/product', '', '停用']],
      'system',
    )[0],
  ).toMatchObject({ kind: 'DOCUMENT', branch: '', enabled: false });
});
