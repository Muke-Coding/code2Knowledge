-- 每尝试至多六个固定阶段；不存任意设备文字，序号由数据库产生，重放不重复插入。
CREATE TABLE c2k_execution_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    attempt_id varchar(36) NOT NULL REFERENCES c2k_task_attempt(id),
    stage varchar(20) NOT NULL CHECK (stage IN ('RECEIVED','SOURCES','MATERIALS','MODEL','VALIDATION','UPLOAD')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (attempt_id, stage)
);
