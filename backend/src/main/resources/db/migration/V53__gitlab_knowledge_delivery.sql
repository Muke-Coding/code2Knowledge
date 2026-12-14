-- GitLab只是版本协作入口，候选、发布快照、审核与索引继续使用原有契约。
CREATE TABLE c2k_gitlab_binding (
    tenant_id varchar(36) NOT NULL,
    collection_id varchar(36) NOT NULL,
    profile_id varchar(80) NOT NULL,
    project_id varchar(20) NOT NULL,
    branch varchar(240) NOT NULL,
    directory varchar(512) NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    PRIMARY KEY (tenant_id, collection_id),
    FOREIGN KEY (tenant_id, collection_id) REFERENCES c2k_knowledge_collection(tenant_id, id)
);

-- 保留删除关联之前的结果追溯；不级联删除候选、发布或审核。
CREATE TABLE c2k_gitlab_transfer (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL,
    actor_id varchar(36) NOT NULL,
    collection_id varchar(36) NOT NULL,
    binding_revision integer NOT NULL,
    profile_id varchar(80) NOT NULL,
    project_id varchar(20) NOT NULL,
    directory varchar(600) NOT NULL,
    direction varchar(6) NOT NULL CHECK (direction IN ('IMPORT','EXPORT')),
    version varchar(64) NOT NULL,
    package_id varchar(36) NOT NULL,
    candidate_id varchar(36) NOT NULL,
    remote_commit varchar(64) NOT NULL,
    remote_branch varchar(240) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, collection_id) REFERENCES c2k_knowledge_collection(tenant_id, id),
    FOREIGN KEY (tenant_id, actor_id) REFERENCES c2k_account(tenant_id, id)
);
CREATE INDEX c2k_gitlab_transfer_collection ON c2k_gitlab_transfer(tenant_id, collection_id, created_at DESC);
