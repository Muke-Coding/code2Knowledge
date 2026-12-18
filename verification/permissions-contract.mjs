/** 权限源契约门禁与生成入口；统一菜单、动作、依赖、Java常量和升级脚本，禁止手改生成结果。 */
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const raw = readFileSync(new URL('packages/contracts/src/permissions.json', root), 'utf8');
const catalog = JSON.parse(raw);
const codes = new Set(catalog.permissions.map((item) => item.code));
assert.equal(codes.size, catalog.permissions.length, '动作码不得重复');
for (const menu of catalog.menus) assert(codes.has(menu.permission), '菜单须引用已注册动作');
for (const [code, deps] of Object.entries(catalog.dependencies)) {
  assert(codes.has(code));
  for (const dep of deps) assert(codes.has(dep));
}
for (const code of catalog.baseline) assert(codes.has(code));
/**
 * 将受版本控制的源契约转义为SQL字面量，仅处理仓库内静态说明，不接受用户输入。
 * @param {string} value 协议码或中文说明，不为空。
 * @returns {string} PostgreSQL字符串字面量。
 */
function literal(value) {
  return `'${value.replaceAll("'", "''")}'`;
}
let constants =
  'package com.code2knowledge.authorization.constant;\n\n/** 自动生成的细分动作常量；源permissions.json，菜单不代替资源授权，禁止直接修改。 */\npublic final class PermissionCodes {\n';
for (const item of catalog.permissions)
  constants += `    /** ${item.name}：${item.description} */\n    public static final String ${item.code.toUpperCase().replaceAll('.', '_')} = "${item.code}";\n`;
constants += '    /** 禁止实例化协议常量容器。 */\n    private PermissionCodes() { }\n}\n';
const historical = JSON.parse(
  readFileSync(new URL('verification/permissions-v11.snapshot.json', root), 'utf8'),
);
let sql =
  '-- 自动生成：源permissions.json，使用node verification/permissions-contract.mjs --write维护；未发布迁移方可重生成。\n';
for (const item of historical.permissions)
  sql += `INSERT INTO c2k_permission(code,name,description) VALUES (${literal(item.code)},${literal(item.name)},${literal(item.description)}) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description;\n`;
sql += '\n-- 仅升级展开历史动作，生产授权接口不保留manage别名。\n';
for (const [old, replacements] of Object.entries(historical.legacy))
  for (const code of replacements)
    sql += `INSERT INTO c2k_role_permission(role_id,permission_code) SELECT role_id, ${literal(code)} FROM c2k_role_permission WHERE permission_code=${literal(old)} ON CONFLICT DO NOTHING;\n`;
for (const old of Object.keys(historical.legacy).filter(
  (code) => !new Set(historical.permissions.map((item) => item.code)).has(code),
))
  sql += `DELETE FROM c2k_role_permission WHERE permission_code=${literal(old)};\nDELETE FROM c2k_permission WHERE code=${literal(old)};\n`;
sql += `\n-- 旧成员基础能力改为可撤销的企业角色；新成员无隐式动作，原资源标识和范围不变。\nCREATE TEMP TABLE c2k_baseline_migration AS SELECT id AS tenant_id, gen_random_uuid()::varchar(36) AS role_id FROM c2k_tenant;\nINSERT INTO c2k_role(id,tenant_id,name,description)\nSELECT role_id, tenant_id, '历史基础访问-' || role_id, '升级保留原基础访问；可显式撤销，不含来源分析或审核权。' FROM c2k_baseline_migration;\n`;
for (const code of historical.baseline)
  sql += `INSERT INTO c2k_role_permission(role_id,permission_code) SELECT role_id, ${literal(code)} FROM c2k_baseline_migration;\n`;
sql += `INSERT INTO c2k_member_role(tenant_id,member_id,role_id)\nSELECT a.tenant_id,a.id,b.role_id FROM c2k_account a JOIN c2k_baseline_migration b ON b.tenant_id=a.tenant_id WHERE a.role='MEMBER';\nDELETE FROM c2k_role_permission WHERE role_id='MEMBER';\nUPDATE c2k_role SET description='已启用成员基础身份；业务动作必须由显式角色授予，资源范围另行授权。' WHERE id='MEMBER';\nDROP TABLE c2k_baseline_migration;\n`;
for (const code of historical.baseline)
  sql += `INSERT INTO c2k_role_permission VALUES ('ADMIN',${literal(code)}) ON CONFLICT DO NOTHING;\n`;
// 递归闭包一次补齐历史角色的读取依赖；UNION去重，即使误写循环也会终止，不新增任何资源范围。
sql +=
  '\n-- 历史角色补齐已确认前置；不授予资源范围。\nWITH RECURSIVE dependency(code,required) AS (VALUES\n';
sql += Object.entries(historical.dependencies)
  .flatMap(([code, deps]) =>
    deps.map((dep) => `    (${literal(code)}::varchar,${literal(dep)}::varchar)`),
  )
  .join(',\n');
sql += `\n), expanded(role_id,permission_code) AS (\n    SELECT role_id,permission_code::varchar FROM c2k_role_permission\n    UNION\n    SELECT e.role_id,d.required FROM expanded e JOIN dependency d ON d.code=e.permission_code\n)\nINSERT INTO c2k_role_permission(role_id,permission_code)\nSELECT role_id,permission_code FROM expanded ON CONFLICT DO NOTHING;\n`;
for (const [path, output] of [
  ['backend/src/main/resources/permission-catalog.json', raw],
  [
    'backend/src/main/java/com/code2knowledge/authorization/constant/PermissionCodes.java',
    constants,
  ],
  ['backend/src/main/resources/db/migration/V11__granular_permissions.sql', sql],
]) {
  const target = new URL(path, root);
  if (process.argv.includes('--write')) writeFileSync(target, output);
  else assert.equal(readFileSync(target, 'utf8'), output, `${path}与权限源契约不一致`);
}

// 已发布V11/V13固定历史输入；后续新增动作须独立迁移并显式纳入校验，禁止生成器改写旧迁移。
const additions = JSON.parse(
  readFileSync(new URL('verification/permissions-v13.snapshot.json', root), 'utf8'),
);
const migrationCodes = new Set(
  [...historical.permissions, ...additions]
    .map((item) => item.code)
    .concat(
      'resource.read.all',
      'device.delete',
      'knowledge.read',
      'knowledge.publish',
      'knowledge.grant',
      'knowledge.evidence.read',
      'knowledge.mcp.manage',
      'knowledge.mcp.delete',
      'member.delete',
      'catalog.update',
      'catalog.delete',
      'source.delete',
      'workorder.delete',
      'candidate.delete',
      'knowledge.delete',
      'embedding.configure',
      'mainbot.use',
    ),
);
for (const code of codes)
  assert(migrationCodes.has(code), '新增动作须新增独立迁移与契约校验，禁止改写已发布迁移');
const update = catalog.permissions.find((item) => item.code === 'catalog.update');
const updateSql = readFileSync(
  new URL('backend/src/main/resources/db/migration/V55__catalog_update.sql', root),
  'utf8',
);
assert(
  updateSql.includes(
    `VALUES (${literal(update.code)},${literal(update.name)},${literal(update.description)})`,
  ),
);
const resource = catalog.permissions.find((item) => item.code === 'resource.read.all');
assert(resource, 'V16全资源动作不能从当前契约遗漏');
const resourceSql = `INSERT INTO c2k_permission(code,name,description) VALUES (${literal(resource.code)},${literal(resource.name)},${literal(resource.description)});`;
const resourceMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V16__editable_builtin_roles.sql', root),
  'utf8',
);
assert(resourceMigration.includes(resourceSql), 'V16权限增量与源契约不一致');
for (const code of ['role.read', 'role.update']) {
  const item = catalog.permissions.find((permission) => permission.code === code);
  assert(
    resourceMigration.includes(
      `UPDATE c2k_permission SET description=${literal(item.description)} WHERE code=${literal(code)};`,
    ),
    'V16内置角色说明与源契约不一致',
  );
}
const migration = new URL(
  'backend/src/main/resources/db/migration/V13__departments_and_navigation.sql',
  root,
);
const marker = '-- 权限增量由permissions.json生成；历史V11保持不变。\n';
const text = readFileSync(migration, 'utf8');
const boundary = text.indexOf(marker);
assert(boundary >= 0, 'V13缺少权限生成边界');
const generated = additions
  .map(
    (item) =>
      `INSERT INTO c2k_permission(code,name,description) VALUES(${literal(item.code)},${literal(item.name)},${literal(item.description)});\nINSERT INTO c2k_role_permission(role_id,permission_code) VALUES('ADMIN',${literal(item.code)});\n`,
  )
  .join('');
const expected = text.slice(0, boundary) + marker + generated;
if (process.argv.includes('--write')) writeFileSync(migration, expected);
else assert.equal(text, expected, 'V13权限增量与源契约不一致');

// 部门下线后只校验新的动作说明，不重写已发布的历史迁移。
const retirement = readFileSync(
  new URL('backend/src/main/resources/db/migration/V60__retire_departments.sql', root),
  'utf8',
);
for (const code of ['member.create', 'catalog.grant', 'knowledge.grant']) {
  const item = catalog.permissions.find((p) => p.code === code);
  assert(
    retirement.includes(
      `UPDATE c2k_permission SET description=${literal(item.description)} WHERE code=${literal(code)};`,
    ),
    'V60授权说明与源契约不一致',
  );
}
// 设备删除是独立授权增量；保留撤销的既有语义，不改写历史迁移。
const deviceDeletion = catalog.permissions.find((item) => item.code === 'device.delete');
assert(deviceDeletion, '设备删除动作不能从当前契约遗漏');
const deviceMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V18__device_registration_deletion.sql', root),
  'utf8',
);
assert(
  deviceMigration.includes(
    `INSERT INTO c2k_permission(code,name,description) VALUES (${literal(deviceDeletion.code)},${literal(deviceDeletion.name)},${literal(deviceDeletion.description)});`,
  ),
  'V18设备删除权限与源契约不一致',
);
assert.deepEqual(
  catalog.dependencies['device.delete'],
  ['device.read'],
  '删除设备必须显式具备读取动作',
);

// 发布阅读是独立动作，增量迁移必须逐项匹配源契约，不得回改历史权限脚本。
const knowledgeMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V22__published_knowledge.sql', root),
  'utf8',
);
for (const currentItem of catalog.permissions.filter(
  (permission) =>
    permission.module === 'knowledge' &&
    !['knowledge.delete', 'knowledge.grant'].includes(permission.code),
)) {
  const item =
    currentItem.code === 'knowledge.publish'
      ? {
          ...currentItem,
          description: '创建知识集合、从已确认候选发布、回滚或停止发布；不自动授予他人阅读权。',
        }
      : currentItem;
  assert(
    knowledgeMigration.includes(
      `INSERT INTO c2k_permission(code,name,description) VALUES (${literal(item.code)},${literal(item.name)},${literal(item.description)});`,
    ),
    'V22发布知识动作与源契约不一致',
  );
}

const mcpAction = catalog.permissions.find(
  (permission) => permission.code === 'knowledge.mcp.manage',
);
const mcpMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V23__scoped_mcp_access.sql', root),
  'utf8',
);
assert(
  mcpMigration.includes(
    `INSERT INTO c2k_permission(code,name,description) VALUES (${literal(mcpAction.code)},${literal(mcpAction.name)},${literal(mcpAction.description)});`,
  ),
  'V23接入动作与源契约不一致',
);

// 删除动作采用独立升级脚本，禁止回写历史迁移或向普通角色隐式扩权。
const deletionMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V34__authorized_resource_deletion.sql', root),
  'utf8',
);
for (const code of [
  'member.delete',
  'catalog.delete',
  'source.delete',
  'workorder.delete',
  'candidate.delete',
  'knowledge.delete',
]) {
  const currentItem = catalog.permissions.find((permission) => permission.code === code);
  const item =
    code === 'knowledge.delete'
      ? {
          ...currentItem,
          description:
            '按版本删除已停止发布且无构建中的知识集合；后续阅读及MCP访问立即失效，发布历史保留。',
        }
      : code === 'workorder.delete'
        ? {
            ...currentItem,
            description:
              '按版本删除本人无在途任务、待审核或发布引用的工单；保留历史执行与审核记录。',
          }
        : currentItem;
  assert(
    deletionMigration.includes(
      `INSERT INTO c2k_permission(code,name,description) VALUES (${literal(item.code)},${literal(item.name.replaceAll('工单', '工作单'))},${literal(item.description.replaceAll('工单', '工作单'))});`,
    ),
    'V34删除权限与源契约不一致',
  );
}

// 历史迁移保持不变，新增迁移负责当前工单权限名称与说明的升级。
const workorderMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V45__workorder_menu_label.sql', root),
  'utf8',
);
for (const currentItem of catalog.permissions.filter((permission) =>
  permission.code.startsWith('workorder.'),
)) {
  const item =
    currentItem.code === 'workorder.delete'
      ? {
          ...currentItem,
          description: '按版本删除本人无在途任务、待审核或发布引用的工单；保留历史执行与审核记录。',
        }
      : currentItem;
  assert(
    workorderMigration.includes(
      `SET name = ${literal(item.name)},\n    description = ${literal(item.description)}\nWHERE code = ${literal(item.code)};`,
    ),
    'V45工单权限文案与源契约不一致',
  );
}

// 当前删除说明由追加迁移维护，历史迁移仍按发布时文本校验，避免升级校验迫使回写历史。
const completedDeletion = catalog.permissions.find((item) => item.code === 'workorder.delete');
const completedDeletionMigration = readFileSync(
  new URL(
    'backend/src/main/resources/db/migration/V47__completed_workorder_deletion_description.sql',
    root,
  ),
  'utf8',
);
assert(
  completedDeletionMigration.includes(
    `SET description = ${literal(completedDeletion.description)}\nWHERE code = 'workorder.delete';`,
  ),
  'V47工单删除说明与源契约不一致',
);

// 新平台模型管理动作由V48增量维护，不能回写已发布迁移。
const embeddingPermission = catalog.permissions.find((item) => item.code === 'embedding.configure');
const embeddingMigration = readFileSync(
  new URL(
    'backend/src/main/resources/db/migration/V48__embedding_configuration_permission.sql',
    root,
  ),
  'utf8',
);
assert(
  embeddingMigration.includes(
    `VALUES (${literal(embeddingPermission.code)},${literal(embeddingPermission.name)},${literal(embeddingPermission.description)});`,
  ),
  'V48模型管理权限与源契约不一致',
);

// 系统归属的权限说明只追加升级，历史迁移仍校验原发布语义。
const ownershipMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V56__system_knowledge_ownership.sql', root),
  'utf8',
);
for (const code of ['knowledge.publish', 'knowledge.delete']) {
  const item = catalog.permissions.find((permission) => permission.code === code);
  assert(
    ownershipMigration.includes(
      `UPDATE c2k_permission SET description=${literal(item.description)} WHERE code=${literal(code)};`,
    ),
    'V56系统知识权限说明与源契约不一致',
  );
}

// Mainbot入口独立授权；新动作通过追加迁移发布，不借助手入口赋予业务写权限。
const mainbotPermission = catalog.permissions.find((item) => item.code === 'mainbot.use');
const mainbotMigration = readFileSync(
  new URL('backend/src/main/resources/db/migration/V57__mainbot.sql', root),
  'utf8',
);
assert(
  mainbotMigration.includes(
    `(${literal(mainbotPermission.code)},${literal(mainbotPermission.name)},${literal(mainbotPermission.description)});`,
  ),
  'V57助手动作与源契约不一致',
);
assert.deepEqual(catalog.dependencies['mainbot.use'], [], '助手入口不得隐式授予其他业务动作');
