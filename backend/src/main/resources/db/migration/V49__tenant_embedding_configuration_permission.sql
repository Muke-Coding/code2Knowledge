-- V48只更新角色模板；已有企业角色独立维护，升级时需给已有内置管理员补齐新增模型管理动作。
-- 自定义角色不扩大权限，未来企业仍由带新动作的ADMIN模板创建；重复执行不会重复授权。
INSERT INTO c2k_role_permission(role_id,permission_code)
SELECT id,'embedding.configure'
FROM c2k_role
WHERE tenant_id IS NOT NULL
  AND built_in
  AND builtin_key = 'ADMIN'
ON CONFLICT DO NOTHING;
