-- 智能助手只添加入口动作；具体业务仍逐工具核验原动作和资源范围。
INSERT INTO c2k_permission(code,name,description) VALUES
('mainbot.use','使用智能助手','使用本人设备上的智能助手规划和处理已授权系统；具体读写仍需原业务动作和资源权限，写操作须人工确认。');
INSERT INTO c2k_role_permission(role_id,permission_code)
SELECT id,'mainbot.use' FROM c2k_role WHERE id IN ('ADMIN','OPERATOR') OR builtin_key IN ('ADMIN','OPERATOR') ON CONFLICT DO NOTHING;

CREATE TABLE c2k_mainbot_session (
 id varchar(36) PRIMARY KEY,
 tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
 owner_id varchar(36) NOT NULL REFERENCES c2k_account(id),
 owner_version integer NOT NULL,
 system_id varchar(36) NOT NULL,
 device_id varchar(36) NOT NULL,
 agent_id varchar(16) NOT NULL CHECK(agent_id IN ('claude','codex')),
 title varchar(120) NOT NULL,
 state varchar(16) NOT NULL DEFAULT 'IDLE' CHECK(state IN ('IDLE','QUEUED','RUNNING','FAILED','CANCELLED')),
 error text NOT NULL DEFAULT '',
 sources jsonb NOT NULL DEFAULT '[]',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(tenant_id,system_id) REFERENCES c2k_system(tenant_id,id)
);
CREATE INDEX c2k_mainbot_owner ON c2k_mainbot_session(tenant_id,owner_id,updated_at DESC);
CREATE TABLE c2k_mainbot_turn (
 id varchar(36) PRIMARY KEY,
 session_id varchar(36) NOT NULL REFERENCES c2k_mainbot_session(id),
 tenant_id varchar(36) NOT NULL,
 owner_id varchar(36) NOT NULL,
 device_id varchar(36) NOT NULL,
 state varchar(16) NOT NULL DEFAULT 'QUEUED',
 claim_hash varchar(64) NOT NULL DEFAULT '',
 lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX c2k_mainbot_single_turn ON c2k_mainbot_turn(session_id) WHERE state IN ('QUEUED','RUNNING');
CREATE TABLE c2k_mainbot_message (
 seq bigserial PRIMARY KEY,
 id varchar(36) NOT NULL UNIQUE,
 session_id varchar(36) NOT NULL REFERENCES c2k_mainbot_session(id),
 turn_id varchar(36) REFERENCES c2k_mainbot_turn(id),
 role varchar(16) NOT NULL,
 kind varchar(16) NOT NULL,
 content text NOT NULL,
 tool_name varchar(80) NOT NULL DEFAULT '',
 tool_call_id text NOT NULL DEFAULT '',
 state varchar(16) NOT NULL DEFAULT 'done',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX c2k_mainbot_messages ON c2k_mainbot_message(session_id,seq);
CREATE TABLE c2k_mainbot_action (
 id varchar(36) PRIMARY KEY,
 session_id varchar(36) NOT NULL REFERENCES c2k_mainbot_session(id),
 tool_name varchar(80) NOT NULL,
 arguments jsonb NOT NULL,
 status varchar(16) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SUCCEEDED','REJECTED','FAILED')),
 result jsonb NOT NULL DEFAULT '{}',
 error text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE c2k_mainbot_tool_receipt (
 id varchar(36) PRIMARY KEY,
 turn_id varchar(36) NOT NULL REFERENCES c2k_mainbot_turn(id),
 name varchar(80) NOT NULL,
 arguments jsonb NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
