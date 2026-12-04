-- 只迁移旧默认标题，保留自定义菜单名称、顺序、可见性及权限。
UPDATE c2k_menu_setting
SET title = '系统管理', revision = revision + 1
WHERE path = '/systems'
  AND title = '系统与来源';
