-- 已有角色仅管理员默认获得编辑资格，资源可见性仍独立校验。
INSERT INTO c2k_permission(code,name,description) VALUES ('catalog.update','编辑系统','修改可见系统的名称和说明。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'catalog.update' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
