-- 系统授权统一覆盖所属来源；旧来源授权不扩大迁移，保留表作为历史数据但运行判定不再读取。
UPDATE c2k_department_grant
SET active = false, revision = revision + 1
WHERE resource_kind = 'SOURCE' AND active;

-- 来源独立授权动作退役，现有系统成员和部门授权直接沿用为系统资源范围。
DELETE FROM c2k_role_permission WHERE permission_code = 'source.grant';
DELETE FROM c2k_permission WHERE code = 'source.grant';

-- 同步角色管理返回的动作说明，避免界面继续展示旧来源逐项授权语义。
UPDATE c2k_permission
SET name = '查看授权目录',
    description = '查看当前获授权系统目录；系统资源授权同时覆盖关联来源范围，分析仍需角色动作。'
WHERE code = 'catalog.read';

UPDATE c2k_permission
SET name = '系统资源授权',
    description = '按成员或部门授予系统及其关联来源范围；角色控制具体操作，已发布知识阅读另行授权。'
WHERE code = 'catalog.grant';

UPDATE c2k_permission
SET name = '查看授权来源',
    description = '读取系统授权范围内的来源元数据，不读取源码或资料正文。'
WHERE code = 'source.read';

UPDATE c2k_permission
SET name = '编辑来源',
    description = '按版本修改来源定位、分支和系统绑定；已有执行快照不再匹配新版本，来源范围按当前系统授权判断。'
WHERE code = 'source.update';

UPDATE c2k_permission
SET name = '启停来源',
    description = '启停本企业来源；停用立即拒绝分析，重新启用后按当前系统授权判断，已有执行快照仍须版本匹配。'
WHERE code = 'source.status';

UPDATE c2k_permission
SET name = '来源分析资格',
    description = '分析启用且任一关联系统已获授权的来源，任务版本和设备权限独立校验。'
WHERE code = 'source.analyze';
