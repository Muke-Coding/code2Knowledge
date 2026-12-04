-- 私有化平台嵌入设置是部署级配置；仅显式持有动作的管理员操作，不授予任何知识正文范围。
INSERT INTO c2k_permission(code,name,description)
VALUES ('embedding.configure','配置检索模型','管理本私有化平台的嵌入模型与凭证，测试会发送固定测试文本；启用后业务知识可发送到所配置服务，外部服务须明确授权。');

INSERT INTO c2k_role_permission(role_id,permission_code)
SELECT id,'embedding.configure' FROM c2k_role WHERE id = 'ADMIN';
