-- 仅将原授权查询可达的部门链转换为直接授权；保留历史部门、归属及授权记录供追溯。
CREATE TEMP TABLE c2k_valid_lineage ON COMMIT DROP AS
WITH RECURSIVE chain(tenant_id,member_id,id,parent_id,depth,path,enabled) AS (
    SELECT m.tenant_id,m.member_id,d.id,d.parent_id,1,ARRAY[d.id::text],d.enabled
    FROM c2k_member_department m
    JOIN c2k_account a ON a.tenant_id=m.tenant_id AND a.id=m.member_id AND a.deleted_at IS NULL
    JOIN c2k_department d ON d.tenant_id=m.tenant_id AND d.id=m.department_id
    UNION ALL
    SELECT l.tenant_id,l.member_id,d.id,d.parent_id,l.depth+1,l.path || d.id::text,d.enabled
    FROM chain l JOIN c2k_department d ON d.tenant_id=l.tenant_id AND d.id=l.parent_id
    WHERE l.depth<16 AND NOT d.id=ANY(l.path)
), valid AS (
    SELECT tenant_id,member_id FROM chain GROUP BY tenant_id,member_id
    HAVING bool_and(enabled) AND bool_or(parent_id IS NULL)
)
SELECT l.tenant_id,l.member_id,l.id,l.depth FROM chain l JOIN valid USING(tenant_id,member_id);

INSERT INTO c2k_system_grant(tenant_id,system_id,member_id,action)
SELECT DISTINCT l.tenant_id,s.id,l.member_id,'catalog.read'
FROM c2k_valid_lineage l
JOIN c2k_department_grant g ON g.tenant_id=l.tenant_id AND g.department_id=l.id
JOIN c2k_system s ON s.tenant_id=l.tenant_id AND s.id=g.resource_id AND s.deleted_at IS NULL
WHERE g.active AND g.resource_kind='SYSTEM' AND g.source_revision=0 AND (l.depth=1 OR g.include_children)
ON CONFLICT DO NOTHING;

INSERT INTO c2k_knowledge_grant(tenant_id,collection_id,subject_kind,subject_id,capability,include_children)
SELECT DISTINCT l.tenant_id,g.collection_id,'MEMBER',l.member_id,g.capability,false
FROM c2k_valid_lineage l JOIN c2k_knowledge_grant g ON g.tenant_id=l.tenant_id AND g.subject_id=l.id
WHERE g.subject_kind='DEPARTMENT' AND (l.depth=1 OR g.include_children)
ON CONFLICT DO NOTHING;

DELETE FROM c2k_menu_setting WHERE path='/departments';
DELETE FROM c2k_role_permission WHERE permission_code LIKE 'department.%';
DELETE FROM c2k_permission WHERE code LIKE 'department.%';
UPDATE c2k_permission SET description='创建本企业普通成员及初始口令；须同时持有角色分配权限，显式选择至少一个角色，不允许创建引导管理员。' WHERE code='member.create';
UPDATE c2k_permission SET description='按成员授予系统及其关联仓库范围；角色控制具体操作，已发布知识阅读另行授权。' WHERE code='catalog.grant';
UPDATE c2k_permission SET description='显式授予本企业成员或角色知识或证据读取；不授予源码分析权。' WHERE code='knowledge.grant';
