-- 统一剩余角色动作的系统资源授权说明，并明确系统关联变更的额外授权要求。
UPDATE c2k_permission
SET description = '按版本修改来源定位、分支和系统绑定；已有执行快照不再匹配新版本，来源范围按当前系统授权判断。更换已有来源的关联系统同时需要系统资源授权管理权限。'
WHERE code = 'source.update';

UPDATE c2k_permission
SET description = '选择本人设备及当前系统授权范围内的来源创建预检任务；运行时领取和回传重查授权。'
WHERE code = 'task.create';

UPDATE c2k_permission
SET description = '按版本重试本人失败或取消的预检任务；仍须当前创建资格、系统资源授权及设备可用。'
WHERE code = 'task.retry';

UPDATE c2k_permission
SET description = '选择本人设备及当前系统授权范围内的来源创建逆向任务；运行时领取和回传重查授权。'
WHERE code = 'analysis.create';

UPDATE c2k_permission
SET description = '按版本重试本人失败或取消的逆向任务；仍须当前创建资格、系统资源授权及设备可用。'
WHERE code = 'analysis.retry';

UPDATE c2k_permission
SET description = '仅审核显式提交给自己且全部来源所属系统授权有效的候选，自审无例外。'
WHERE code = 'review.decide';
