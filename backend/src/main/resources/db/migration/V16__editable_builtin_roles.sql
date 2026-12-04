-- 历史全局角色保留为默认模板和基础身份标识；可编辑、可分配的内置角色独立归属企业，复合外键保持隔离。
ALTER TABLE c2k_role ADD COLUMN builtin_key varchar(16);
ALTER TABLE c2k_role DROP CONSTRAINT c2k_role_check;
ALTER TABLE c2k_role ADD CONSTRAINT c2k_role_scope_check CHECK (
    (tenant_id IS NULL AND built_in AND id IN ('ADMIN','MEMBER','OPERATOR','REVIEWER') AND builtin_key IS NULL)
    OR (tenant_id IS NOT NULL AND ((built_in AND builtin_key IN ('ADMIN','OPERATOR','REVIEWER')) OR (NOT built_in AND builtin_key IS NULL)))
);
CREATE UNIQUE INDEX c2k_role_builtin_key ON c2k_role(tenant_id,builtin_key);
INSERT INTO c2k_permission(code,name,description) VALUES ('resource.read.all','访问全部资源内容','访问本企业全部系统、来源、候选知识与审核内容；不授予跨企业访问、设备凭证或代替受派审核人决定。');
UPDATE c2k_permission SET description='读取本企业内置及自定义角色和动作目录，不允许修改分配。' WHERE code='role.read';
UPDATE c2k_permission SET description='按版本编辑本企业内置及自定义角色的名称、说明与动作，影响已分配成员；初始管理员保留管理恢复权限。' WHERE code='role.update';
UPDATE c2k_role SET name='管理员',description='默认拥有全部已实现动作与本企业资源内容；可编辑权限，初始管理员另保留管理恢复权限。' WHERE id='ADMIN';
INSERT INTO c2k_role(id,name,description,built_in) VALUES
('OPERATOR','操作员','执行已授权来源的预检、逆向、候选导入与送审，不默认拥有审核决定权。',true),
('REVIEWER','审核员','查看并审核已获来源授权的候选；不默认执行逆向或管理成员。',true);
INSERT INTO c2k_role_permission SELECT 'ADMIN',code FROM c2k_permission ON CONFLICT DO NOTHING;
INSERT INTO c2k_role_permission VALUES ('OPERATOR','catalog.read');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','source.read');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','source.analyze');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','device.read');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','device.pair');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','device.revoke');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','task.read');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','task.create');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','task.cancel');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','task.retry');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','analysis.read');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','analysis.create');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','analysis.cancel');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','analysis.retry');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','candidate.read');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','candidate.download');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','candidate.import');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','review.read');
INSERT INTO c2k_role_permission VALUES ('OPERATOR','review.submit');
INSERT INTO c2k_role_permission VALUES ('REVIEWER','catalog.read');
INSERT INTO c2k_role_permission VALUES ('REVIEWER','source.read');
INSERT INTO c2k_role_permission VALUES ('REVIEWER','source.analyze');
INSERT INTO c2k_role_permission VALUES ('REVIEWER','candidate.read');
INSERT INTO c2k_role_permission VALUES ('REVIEWER','review.read');
INSERT INTO c2k_role_permission VALUES ('REVIEWER','review.decide');

-- 迁移只新增企业内置角色，不改变旧成员附加角色或资源授权；初始管理员自动映射本企业管理员。
-- 名称冲突只调整新内置名称；循环探测直到空闲，不改旧自定义角色、成员或权限。
DO $$
DECLARE
    enterprise_row record;
    template_row record;
    role_name varchar(80);
    suffix_number integer;
BEGIN
    FOR enterprise_row IN SELECT id FROM c2k_tenant LOOP
        FOR template_row IN SELECT id,name,description FROM c2k_role WHERE tenant_id IS NULL AND id IN ('ADMIN','OPERATOR','REVIEWER') LOOP
            role_name := template_row.name;
            suffix_number := 1;
            WHILE EXISTS (SELECT 1 FROM c2k_role WHERE tenant_id=enterprise_row.id AND name=role_name) LOOP
                role_name := template_row.name || '（内置' || suffix_number || '）';
                suffix_number := suffix_number + 1;
            END LOOP;
            INSERT INTO c2k_role(id,tenant_id,name,description,built_in,builtin_key)
            VALUES(gen_random_uuid()::varchar(36),enterprise_row.id,role_name,template_row.description,true,template_row.id);
        END LOOP;
    END LOOP;
END $$;
INSERT INTO c2k_role_permission(role_id,permission_code)
SELECT local.id,p.permission_code
FROM c2k_role local JOIN c2k_role_permission p ON p.role_id=local.builtin_key
WHERE local.tenant_id IS NOT NULL AND local.built_in;
UPDATE c2k_menu_setting SET title='角色管理',revision=revision+1
WHERE path='/roles' AND title='角色与权限';
