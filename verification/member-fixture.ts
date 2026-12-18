/** 浏览器测试的新成员必填角色；只创建无动作角色，不能替代真实业务授权测试。 */
import { expect, type Page } from '@playwright/test';
import { parsePlatform } from '@c2k/contracts';
/** 测试创建时的显式初始角色，不含模型或身份秘密。 */
interface InitialAssignments {
  /** 合成空动作角色UUID，至少一项。 */
  roleIds: string[];
}
/** @param page 当前真实管理员页面 @returns 明确的本企业无动作角色，既有数据不修改；不包含凭证。 */
export async function memberAssignments(page: Page): Promise<InitialAssignments> {
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  const roles = ((await (await page.request.get('/api/v1/roles')).json()) as unknown[]).map((row) =>
    parsePlatform('Role', row),
  );
  let role = roles.find((row) => row.name === '合成成员空动作角色');
  if (!role) {
    const response = await page.request.post('/api/v1/roles', {
      headers: { [csrf.headerName]: csrf.token },
      data: {
        name: '合成成员空动作角色',
        description: '仅供测试初始必选，不提供业务动作',
        permissions: [],
        revision: 0,
      },
    });
    expect(response.status()).toBe(201);
    role = parsePlatform('Role', await response.json());
  }
  return { roleIds: [role.id] };
}
/** @param page 管理员页面 @returns 在已打开的成员表单中显式选择合成空动作角色。 */
export async function selectMemberAssignments(page: Page): Promise<void> {
  const role = page.getByRole('combobox', { name: '初始角色', exact: true });
  await role.click();
  await role.fill('合成成员空动作角色');
  await role.press('ArrowDown');
  await role.press('Enter');
  await page.getByLabel('显示名称', { exact: true }).click();
}
