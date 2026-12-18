-- 不回填猜测的历史基线。已发布快照的候选仓库提交和任务范围共同定义每包基线。
CREATE TABLE c2k_incremental (
 request_id varchar(36) PRIMARY KEY, tenant_id varchar(36) NOT NULL,
 owner_id varchar(36) NOT NULL, device_id varchar(36) NOT NULL,
 collection_id varchar(36) NOT NULL, package_id varchar(36) NOT NULL REFERENCES c2k_knowledge_package(id),
 origin_release_id varchar(36) NOT NULL REFERENCES c2k_knowledge_release(id),
 mode varchar(16) NOT NULL CHECK(mode IN ('CHECK','UPDATE','CALIBRATE')),
 agent_id varchar(64) NOT NULL, state varchar(16) NOT NULL,
 lease_id varchar(36), lease_until timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checked_at timestamptz, changed_files integer NOT NULL DEFAULT 0,
 targets jsonb NOT NULL DEFAULT '{}', task_id varchar(36) UNIQUE REFERENCES c2k_task(id),
 workorder_id varchar(36) UNIQUE REFERENCES c2k_workorder(id)
);
CREATE INDEX c2k_incremental_package ON c2k_incremental(package_id,origin_release_id,created_at DESC);
CREATE INDEX c2k_incremental_pending ON c2k_incremental(device_id,created_at) WHERE state='CHECKING';
