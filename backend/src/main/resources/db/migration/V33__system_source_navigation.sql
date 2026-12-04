-- 仅更新沿用旧默认名称的系统入口；自定义名称、顺序、可见性及资源授权不变。
UPDATE c2k_menu_setting
SET title = '系统与来源',
    revision = revision + 1
WHERE path = '/systems'
  AND title = '系统目录';
