-- 工号保留前导零；旧账户默认本地认证，墓碑继续占用工号。
ALTER TABLE c2k_account ADD COLUMN ldap_uid varchar(32) UNIQUE,
    ADD CONSTRAINT lyf_member_identity CHECK (ldap_uid IS NULL OR (role = 'MEMBER' AND ldap_uid ~ '^[0-9]{3,32}$'));
