-- 只撤销V67明确记录的首登自动管理员；保留账号、其他角色、会话和所有业务归属。
-- 有意保留认领记录用于追溯，不再由应用读写。
DELETE FROM c2k_member_role mr
USING c2k_ldap_admin_bootstrap b, c2k_role r, c2k_account a
WHERE mr.tenant_id=b.tenant_id AND mr.member_id=b.member_id
  AND r.id=mr.role_id AND r.tenant_id=b.tenant_id AND r.builtin_key='ADMIN'
  AND a.id=b.member_id AND a.tenant_id=b.tenant_id AND a.ldap_uid IS NOT NULL AND a.role!='ADMIN';

-- 自动开通的LDAP用户通常已有操作员角色；仅为仍有效且无角色的认领者补齐默认操作员。
INSERT INTO c2k_member_role(tenant_id,member_id,role_id)
SELECT b.tenant_id,b.member_id,r.id
FROM c2k_ldap_admin_bootstrap b
JOIN c2k_account a ON a.id=b.member_id AND a.tenant_id=b.tenant_id
JOIN c2k_role r ON r.tenant_id=b.tenant_id AND r.builtin_key='OPERATOR'
WHERE a.ldap_uid IS NOT NULL AND a.enabled AND a.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM c2k_member_role mr WHERE mr.tenant_id=b.tenant_id AND mr.member_id=b.member_id)
ON CONFLICT DO NOTHING;
