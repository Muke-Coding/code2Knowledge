-- 工作单只持久化业务输入及既有执行引用，不保存源码、模型设置或设备许可。
CREATE TABLE c2k_workorder (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    owner_id varchar(36) NOT NULL REFERENCES c2k_account(id),
    definition jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 0,
    current_task_id varchar(36) REFERENCES c2k_task(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX c2k_workorder_owner ON c2k_workorder(tenant_id, owner_id, updated_at DESC, id);
CREATE TABLE c2k_workorder_execution (
    workorder_id varchar(36) NOT NULL REFERENCES c2k_workorder(id),
    task_id varchar(36) NOT NULL UNIQUE REFERENCES c2k_task(id),
    definition_revision integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(workorder_id, task_id)
);
