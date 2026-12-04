-- 每个尝试独立累计规范化日志字节，避免有效设备越过8MiB上限；与产物额度无关。
ALTER TABLE c2k_task_attempt
    ADD COLUMN execution_log_bytes bigint NOT NULL DEFAULT 0 CHECK (execution_log_bytes >= 0);

-- 历史原始日志保持不变，按实际Base64解码字节回填；历史超限记录仍可读取，新片段不得继续增长。
UPDATE c2k_task_attempt AS attempt
SET execution_log_bytes = totals.bytes
FROM (
    SELECT attempt_id, SUM(octet_length(decode(data, 'base64'))) AS bytes
    FROM c2k_agent_output
    GROUP BY attempt_id
) AS totals
WHERE attempt.id = totals.attempt_id;
