-- 模型配置归入资源管理；保留既有名称、排序、可见性和动作权限，仅迁移原系统设置分组覆盖。
UPDATE c2k_menu_setting
SET group_key = 'resources', group_title = '资源管理', revision = revision + 1
WHERE path = '/models'
  AND group_key = 'enterprise';
