-- 日志与业务结果独立；保留单请求大小校验，不以累计日志量终止长任务。
ALTER TABLE c2k_agent_output DROP CONSTRAINT c2k_agent_output_sequence_check;
ALTER TABLE c2k_agent_output ADD CONSTRAINT c2k_agent_output_sequence_check CHECK (sequence > 0);
ALTER TABLE c2k_task_attempt ALTER COLUMN execution_log_bytes TYPE bigint;
