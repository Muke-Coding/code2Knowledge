-- 默认显示配置升级；保留自定义名称、排序及显隐，不修改权限或资源标识。
UPDATE c2k_menu_setting SET revision = revision + 1, group_title = '知识中心' WHERE group_key = 'knowledge';
UPDATE c2k_menu_setting SET revision = revision + 1, group_title = '逆向任务' WHERE group_key = 'runtime';
UPDATE c2k_menu_setting SET group_key = 'review', group_title = '审核中心', revision = revision + 1 WHERE path = '/reviews' AND group_key = 'knowledge';
UPDATE c2k_menu_setting SET revision = revision + 1, title = '代码与资料' WHERE path = '/sources' AND title = '来源管理';
UPDATE c2k_menu_setting SET revision = revision + 1, title = '知识成果' WHERE path = '/candidates' AND title = '候选知识';
UPDATE c2k_menu_setting SET revision = revision + 1, title = '审核中心' WHERE path = '/reviews' AND title = '候选审核';
UPDATE c2k_menu_setting SET revision = revision + 1, title = '检查记录' WHERE path = '/tasks' AND title = '预检任务';
