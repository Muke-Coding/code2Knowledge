-- 运行时操作独立于Agent stdout/stderr，按同一尝试序号呈现在执行日志中。
ALTER TABLE c2k_agent_output DROP CONSTRAINT c2k_agent_output_stream_check;
ALTER TABLE c2k_agent_output ALTER COLUMN stream TYPE varchar(7);
ALTER TABLE c2k_agent_output ADD CONSTRAINT c2k_agent_output_stream_check
    CHECK (stream IN ('stdout', 'stderr', 'runtime'));
