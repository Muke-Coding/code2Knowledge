-- 独立MCP消费身份，不映射为浏览器管理员会话；数据库只保存随机令牌摘要。
INSERT INTO c2k_permission(code,name,description) VALUES ('knowledge.mcp.manage','管理知识MCP接入','配置独立消费身份、集合范围和工具白名单，签发、轮换或撤销MCP令牌；不继承创建者的全资源权限。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'knowledge.mcp.manage' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
CREATE TABLE c2k_mcp_endpoint (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    name varchar(120) NOT NULL,
    token_hash varchar(64) NOT NULL UNIQUE,
    tools jsonb NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    revision integer NOT NULL DEFAULT 0,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(tenant_id,id)
);
CREATE TABLE c2k_mcp_collection (
    tenant_id varchar(36) NOT NULL,
    endpoint_id varchar(36) NOT NULL,
    collection_id varchar(36) NOT NULL,
    PRIMARY KEY(endpoint_id,collection_id),
    FOREIGN KEY(tenant_id,endpoint_id) REFERENCES c2k_mcp_endpoint(tenant_id,id),
    FOREIGN KEY(tenant_id,collection_id) REFERENCES c2k_knowledge_collection(tenant_id,id)
);
