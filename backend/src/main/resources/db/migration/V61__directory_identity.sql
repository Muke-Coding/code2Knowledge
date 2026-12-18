-- 企业分支此前已通过 V59 建立同等约束，保留已有绑定。
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='c2k_account'::regclass AND attname='ldap_uid' AND NOT attisdropped) THEN
        -- 工号保留前导零；旧账户默认本地认证，墓碑继续占用工号。
        ALTER TABLE c2k_account ADD COLUMN ldap_uid varchar(32) UNIQUE,
            ADD CONSTRAINT directory_member_identity CHECK (ldap_uid IS NULL OR (role = 'MEMBER' AND ldap_uid ~ '^[0-9]{3,32}$'));
    END IF;
END $$;
