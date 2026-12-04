-- 本次范围不改变来源默认配置；历史任务空数组继续按完整提交读取。
ALTER TABLE c2k_task_source ADD COLUMN paths jsonb NOT NULL DEFAULT '[]';
-- 历史短期就绪快照补默认范围；不修改原来源、任务分支或授权。
UPDATE c2k_runtime_readiness SET sources_json = (
    SELECT COALESCE(jsonb_agg(value || jsonb_build_object('paths', COALESCE(value->'paths','[]'::jsonb))), '[]'::jsonb)::text
    FROM jsonb_array_elements(sources_json::jsonb)
);
