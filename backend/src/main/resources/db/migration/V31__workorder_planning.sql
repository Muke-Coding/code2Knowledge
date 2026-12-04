-- 工作单规划使用既有任务租约、设备容量和来源快照；只新增任务类别与结构化建议。
ALTER TABLE c2k_task ADD COLUMN task_kind varchar(16) NOT NULL DEFAULT 'PREFLIGHT'
    CHECK (task_kind IN ('PREFLIGHT', 'ANALYSIS', 'PLANNING'));
UPDATE c2k_task SET task_kind = 'ANALYSIS'
WHERE EXISTS (SELECT 1 FROM c2k_analysis_spec a WHERE a.task_id = c2k_task.id);

CREATE INDEX c2k_task_kind_device ON c2k_task(task_kind, tenant_id, device_id, created_at, id);

CREATE TABLE c2k_workorder_plan_request (
    task_id varchar(36) PRIMARY KEY REFERENCES c2k_task(id),
    goal varchar(2000) NOT NULL,
    agent_id varchar(16) NOT NULL CHECK (agent_id IN ('claude', 'codex', 'opencode')),
    proposals jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (length(goal) BETWEEN 1 AND 2000)
);
CREATE INDEX c2k_workorder_plan_request_updated ON c2k_workorder_plan_request(updated_at DESC, task_id);
