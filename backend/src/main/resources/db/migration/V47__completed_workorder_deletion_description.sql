-- 已完成工单允许逻辑删除，仅同步动作说明，不改变已授予权限。
UPDATE c2k_permission
SET description = '按版本逻辑删除本人无在途任务、待审核或发布构建的工单；已发布知识及执行、审核、发布记录保留。'
WHERE code = 'workorder.delete';
