-- 以真实Agent输出替代旧固定阶段；历史阶段无正文，不迁移为虚构输出。
DROP TABLE c2k_execution_event;

-- 每尝试最多8192片，每片最多4096原始字节；唯一序号使网络重传幂等。
CREATE TABLE c2k_agent_output (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    attempt_id varchar(36) NOT NULL REFERENCES c2k_task_attempt(id),
    sequence integer NOT NULL CHECK (sequence BETWEEN 1 AND 8192),
    stream varchar(6) NOT NULL CHECK (stream IN ('stdout', 'stderr')),
    data varchar(5464) NOT NULL CHECK (octet_length(decode(data, 'base64')) BETWEEN 1 AND 4096),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (attempt_id, sequence)
);
