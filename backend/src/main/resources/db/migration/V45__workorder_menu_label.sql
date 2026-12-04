-- 仅更新旧默认菜单名称，保留客户自定义名称、排序与可见性。
UPDATE c2k_menu_setting
SET title = '逆向工单', revision = revision + 1
WHERE path = '/workorders'
  AND title = '逆向工作单';

-- 同步权限目录的展示文案，动作编码及授权关系不变。
UPDATE c2k_permission
SET name = '删除工单',
    description = '按版本删除本人无在途任务、待审核或发布引用的工单；保留历史执行与审核记录。'
WHERE code = 'workorder.delete';
