-- 发布知识与来源授权完全分离；新动作通过版本增量加入模板和企业管理员，不增加普通成员权限。
INSERT INTO c2k_permission(code,name,description) VALUES ('knowledge.read','阅读已发布知识','读取独立授权知识集合与已激活版本，无需来源分析权。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'knowledge.read' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('knowledge.publish','管理知识发布','创建知识集合、从已确认候选发布、回滚或停止发布；不自动授予他人阅读权。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'knowledge.publish' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('knowledge.grant','授权知识阅读','显式授予本企业成员、角色或部门知识或证据读取；不授予源码分析权。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'knowledge.grant' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;
INSERT INTO c2k_permission(code,name,description) VALUES ('knowledge.evidence.read','阅读已发布证据','在知识集合另行证据授权范围内读取必要证据片段，不允许原始仓库或原包下载。');
INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'knowledge.evidence.read' FROM c2k_role WHERE id='ADMIN' OR builtin_key='ADMIN' ON CONFLICT DO NOTHING;

CREATE TABLE c2k_knowledge_collection (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    name varchar(120) NOT NULL,
    active_release_id varchar(36),
    revision integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(tenant_id, name),
    UNIQUE(tenant_id, id)
);
CREATE TABLE c2k_knowledge_grant (
    tenant_id varchar(36) NOT NULL,
    collection_id varchar(36) NOT NULL,
    subject_kind varchar(16) NOT NULL CHECK(subject_kind IN ('MEMBER','ROLE','DEPARTMENT')),
    subject_id varchar(36) NOT NULL,
    capability varchar(16) NOT NULL CHECK(capability IN ('KNOWLEDGE','EVIDENCE')),
    include_children boolean NOT NULL DEFAULT false,
    PRIMARY KEY(collection_id, subject_kind, subject_id, capability),
    FOREIGN KEY(tenant_id, collection_id) REFERENCES c2k_knowledge_collection(tenant_id, id),
    CHECK(subject_kind='DEPARTMENT' OR NOT include_children)
);
CREATE TABLE c2k_knowledge_release (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL,
    collection_id varchar(36) NOT NULL,
    candidate_id varchar(36) NOT NULL REFERENCES c2k_candidate(id),
    review_id varchar(36) NOT NULL REFERENCES c2k_review(id),
    digest varchar(64) NOT NULL,
    state varchar(16) NOT NULL CHECK(state IN ('QUEUED','BUILDING','READY','FAILED')),
    expected_revision integer NOT NULL,
    lease_id varchar(36),
    lease_until timestamptz,
    message varchar(300) NOT NULL DEFAULT '',
    actor_id varchar(36) NOT NULL REFERENCES c2k_account(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY(tenant_id, collection_id) REFERENCES c2k_knowledge_collection(tenant_id, id),
    UNIQUE(collection_id, candidate_id, review_id),
    UNIQUE(collection_id, id)
);
ALTER TABLE c2k_knowledge_collection ADD CONSTRAINT c2k_active_release
    FOREIGN KEY(id, active_release_id) REFERENCES c2k_knowledge_release(collection_id, id);
CREATE UNIQUE INDEX c2k_knowledge_one_build ON c2k_knowledge_release(collection_id)
    WHERE state IN ('QUEUED','BUILDING');
CREATE TABLE c2k_knowledge_entry (
    release_id varchar(36) NOT NULL REFERENCES c2k_knowledge_release(id),
    entry_key varchar(500) NOT NULL,
    knowledge_id varchar(300) NOT NULL,
    kind varchar(40) NOT NULL,
    title varchar(500) NOT NULL,
    asset_path varchar(500) NOT NULL,
    body text NOT NULL,
    evidence text NOT NULL,
    PRIMARY KEY(release_id, entry_key)
);
CREATE INDEX c2k_knowledge_job ON c2k_knowledge_release(state, created_at);
