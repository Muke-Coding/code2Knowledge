-- 逻辑删除保留外键、执行、审核和审计；不提供恢复或物理清除接口。
ALTER TABLE c2k_account ADD COLUMN deleted_at timestamptz;
ALTER TABLE c2k_system ADD COLUMN deleted_at timestamptz;
ALTER TABLE c2k_source ADD COLUMN deleted_at timestamptz;
ALTER TABLE c2k_workorder ADD COLUMN deleted_at timestamptz;
ALTER TABLE c2k_candidate ADD COLUMN deleted_at timestamptz;
ALTER TABLE c2k_knowledge_collection ADD COLUMN deleted_at timestamptz;

-- 业务资源允许删除后重新登记，旧UUID和ACL永不复用；登录名仍保持全局唯一防止身份混淆。
ALTER TABLE c2k_system DROP CONSTRAINT c2k_system_tenant_id_name_key;
CREATE UNIQUE INDEX c2k_system_live_name ON c2k_system(tenant_id,name) WHERE deleted_at IS NULL;
ALTER TABLE c2k_source DROP CONSTRAINT c2k_source_tenant_id_kind_locator_key;
CREATE UNIQUE INDEX c2k_source_live_locator ON c2k_source(tenant_id,kind,locator) WHERE deleted_at IS NULL;
ALTER TABLE c2k_knowledge_collection DROP CONSTRAINT c2k_knowledge_collection_tenant_id_name_key;
CREATE UNIQUE INDEX c2k_knowledge_live_name ON c2k_knowledge_collection(tenant_id,name) WHERE deleted_at IS NULL;

-- 删除动作只增加至管理员模板与现存企业内置管理员，不提升普通角色或资源范围。
INSERT INTO c2k_permission(code,name,description) VALUES ('member.delete','删除成员','逻辑删除本企业普通成员并失效会话与设备身份；禁止删除本人、初始管理员及存在在途任务或待审核的成员。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'member.delete' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('catalog.delete','删除系统','逻辑删除本企业无有效来源关联的系统目录；保留历史快照与审计，不级联删除来源。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'catalog.delete' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('source.delete','删除来源','按版本逻辑删除本企业无在途任务的来源并使分析授权失效；保留历史任务与产物。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'source.delete' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('workorder.delete','删除工作单','按版本删除本人无在途任务、待审核或发布引用的工作单；保留历史执行与审核记录。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'workorder.delete' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('candidate.delete','删除候选','删除当前可读且无待审核、发布引用或在途任务的候选；保留历史审核与审计，不提供原包物理清除。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'candidate.delete' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('knowledge.delete','删除知识集合','按版本删除已停止发布且无构建中的知识集合；后续阅读及MCP访问立即失效，发布历史保留。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'knowledge.delete' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
