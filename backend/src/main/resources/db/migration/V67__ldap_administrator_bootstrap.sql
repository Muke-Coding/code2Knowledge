-- LDAP单登录的首位管理员只认领一次；不迁移归属，不改已有成员和历史权限。
CREATE TABLE c2k_ldap_admin_bootstrap (
    tenant_id varchar(36) PRIMARY KEY REFERENCES c2k_tenant(id),
    member_id varchar(36) NOT NULL REFERENCES c2k_account(id),
    claimed_at timestamptz NOT NULL DEFAULT now()
);
