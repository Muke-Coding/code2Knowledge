-- CLI属于不可变执行选择；历史任务仅沿用设备原有配置，禁止猜测为Claude，模型身份仍仅保留在设备。
ALTER TABLE c2k_analysis_spec
    ADD COLUMN agent_id varchar(16) NOT NULL DEFAULT 'legacy'
        CHECK (agent_id IN ('claude', 'codex', 'opencode', 'legacy'));

ALTER TABLE c2k_runtime_readiness
    ADD COLUMN agent_id varchar(16) NOT NULL DEFAULT 'legacy'
        CHECK (agent_id IN ('claude', 'codex', 'opencode', 'legacy'));
