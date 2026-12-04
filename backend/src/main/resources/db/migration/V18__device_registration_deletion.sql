-- 删除只隐藏设备登记并使凭证失效，保留外键引用的任务、候选、检查及审计；不提供恢复入口。
ALTER TABLE c2k_device ADD COLUMN deleted boolean NOT NULL DEFAULT false;
ALTER TABLE c2k_device ADD CONSTRAINT c2k_device_deleted_revoked CHECK (NOT deleted OR revoked);

-- 新增独立删除动作，不从旧撤销动作推导；仅内置管理员/操作员默认拥有，历史自定义角色须显式授权；已撤销设备读取的内置角色不新增悬空删除动作。
INSERT INTO c2k_permission(code,name,description) VALUES ('device.delete','删除本人设备','删除本人设备登记并使凭证失效，保留历史任务与审计；不能删除其他成员设备。');
INSERT INTO c2k_role_permission(role_id,permission_code)
SELECT id,'device.delete'
FROM c2k_role
WHERE (tenant_id IS NULL AND id IN ('ADMIN','OPERATOR'))
   OR (tenant_id IS NOT NULL AND built_in AND builtin_key IN ('ADMIN','OPERATOR')
       AND EXISTS (SELECT 1 FROM c2k_role_permission p WHERE p.role_id = c2k_role.id AND p.permission_code = 'device.read'));
