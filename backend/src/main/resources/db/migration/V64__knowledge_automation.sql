-- 无配置即手动。策略所有者是保存时的真实身份，设备和认证版本不随管理员切换而转移。
CREATE TABLE c2k_update_policy (
    system_id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL,
    owner_id varchar(36) NOT NULL,
    owner_version integer NOT NULL,
    revision integer NOT NULL DEFAULT 1,
    trigger_kind varchar(16) NOT NULL CHECK (trigger_kind IN ('MANUAL', 'DAILY', 'WEBHOOK')),
    action_kind varchar(16) NOT NULL CHECK (action_kind IN ('NOTIFY', 'DRAFT', 'RUN')),
    check_time varchar(5) NOT NULL,
    device_id varchar(36) NOT NULL,
    agent_id varchar(16) NOT NULL,
    secret_digest varchar(64) NOT NULL DEFAULT '',
    state text NOT NULL,
    next_at timestamptz,
    retry_at timestamptz NOT NULL DEFAULT now(),
    suspended boolean NOT NULL DEFAULT false,
    FOREIGN KEY (tenant_id, system_id) REFERENCES c2k_system(tenant_id,id),
    FOREIGN KEY (tenant_id, owner_id) REFERENCES c2k_account(tenant_id,id)
);
-- 重复推送只记录事件摘要；不保存提交说明、代码、令牌或原始请求。
CREATE TABLE c2k_update_signal (
    system_id varchar(36) NOT NULL REFERENCES c2k_update_policy(system_id),
    event_digest varchar(64) NOT NULL,
    source_id varchar(36) NOT NULL,
    branch varchar(200) NOT NULL,
    pending boolean NOT NULL DEFAULT true,
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(system_id,event_digest)
);
CREATE INDEX c2k_update_signal_pending ON c2k_update_signal(system_id,source_id) WHERE pending;
-- 同一系统的检查和后续动作逐包推进，服务重启可继续。后续推送只设置 next_at，不覆盖在途基准。
CREATE TABLE c2k_update_queue (
    system_id varchar(36) NOT NULL REFERENCES c2k_update_policy(system_id),
    package_id varchar(36) NOT NULL,
    origin_release_id varchar(36) NOT NULL,
    request_id varchar(36) NOT NULL,
    checking boolean NOT NULL DEFAULT false,
    PRIMARY KEY(system_id,package_id)
);
