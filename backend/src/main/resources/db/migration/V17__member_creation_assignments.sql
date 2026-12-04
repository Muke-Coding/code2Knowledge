-- 创建入口现在原子接收必填部门和角色；仅同步动作说明，不给既有角色附送分配权限或改动历史成员。
UPDATE c2k_permission
SET description='创建本企业普通成员及初始口令；须同时持有部门分配和角色分配权限，显式选择主部门及至少一个角色，不允许创建引导管理员。'
WHERE code='member.create';
