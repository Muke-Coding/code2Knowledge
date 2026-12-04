-- MCP接入逻辑删除：保留授权范围与审计，查询和认证立即排除墓碑。
ALTER TABLE c2k_mcp_endpoint ADD COLUMN deleted_at timestamptz;
INSERT INTO c2k_permission(code,name,description)
VALUES ('knowledge.mcp.delete','删除知识MCP接入','逻辑删除接入并立即失效凭证；保留范围和审计记录，不授予知识内容权限。');
-- 仅管理员模板与既有内置管理员获得新增动作，自定义角色须显式授权。
INSERT INTO c2k_role_permission(role_id,permission_code)
SELECT id,'knowledge.mcp.delete'
FROM c2k_role
WHERE id = 'ADMIN' OR (tenant_id IS NOT NULL AND built_in AND builtin_key = 'ADMIN')
ON CONFLICT DO NOTHING;
