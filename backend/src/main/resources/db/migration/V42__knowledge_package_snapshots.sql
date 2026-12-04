-- 集合发布由完整快照承载；包独立更新，历史条目与审核保持不可变。
CREATE TABLE c2k_knowledge_package (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL,
    collection_id varchar(36) NOT NULL,
    name varchar(120) NOT NULL,
    lineage_key varchar(100) NOT NULL,
    FOREIGN KEY(tenant_id,collection_id) REFERENCES c2k_knowledge_collection(tenant_id,id),
    UNIQUE(collection_id,lineage_key),
    UNIQUE(collection_id,id)
);
ALTER TABLE c2k_knowledge_release ADD COLUMN package_id varchar(36);
ALTER TABLE c2k_knowledge_release ADD COLUMN base_release_id varchar(36);
ALTER TABLE c2k_knowledge_entry ADD COLUMN package_id varchar(36) NOT NULL DEFAULT '';
ALTER TABLE c2k_knowledge_entry ADD COLUMN origin_release_id varchar(36) NOT NULL DEFAULT '';
ALTER TABLE c2k_knowledge_entry ADD COLUMN search_text text NOT NULL DEFAULT '';
ALTER TABLE c2k_knowledge_entry ADD COLUMN content_hash varchar(64) NOT NULL DEFAULT '';
-- 历史版本保持原来的单包语义，不凭相似名称合并；后续发布可显式选择该包更新。
INSERT INTO c2k_knowledge_package(id,tenant_id,collection_id,name,lineage_key)
SELECT r.id,r.tenant_id,r.collection_id,'历史知识包','legacy:'||r.id FROM c2k_knowledge_release r;
UPDATE c2k_knowledge_release SET package_id=id;
UPDATE c2k_knowledge_entry SET package_id=release_id,origin_release_id=release_id,search_text=title||E'\n'||body;
CREATE TABLE c2k_knowledge_snapshot_package (
    release_id varchar(36) NOT NULL REFERENCES c2k_knowledge_release(id),
    package_id varchar(36) NOT NULL REFERENCES c2k_knowledge_package(id),
    origin_release_id varchar(36) NOT NULL REFERENCES c2k_knowledge_release(id),
    PRIMARY KEY(release_id,package_id)
);
INSERT INTO c2k_knowledge_snapshot_package SELECT id,package_id,id FROM c2k_knowledge_release WHERE state='READY';
ALTER TABLE c2k_knowledge_release ADD FOREIGN KEY(collection_id,package_id) REFERENCES c2k_knowledge_package(collection_id,id);
CREATE INDEX c2k_knowledge_package_entry ON c2k_knowledge_entry(release_id,package_id,knowledge_id);
-- 模型索引独立于知识发布；旧索引在重建期间继续存在，失败不改变激活指针。
CREATE TABLE c2k_knowledge_vector_index (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    release_id varchar(36) NOT NULL REFERENCES c2k_knowledge_release(id),
    actor_id varchar(36) NOT NULL REFERENCES c2k_account(id),
    model_key varchar(120) NOT NULL,
    state varchar(16) NOT NULL CHECK(state IN ('QUEUED','BUILDING','READY','FAILED')),
    message varchar(300) NOT NULL DEFAULT '',
    lease_id varchar(36),
    lease_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX c2k_vector_one_build ON c2k_knowledge_vector_index(release_id) WHERE state IN ('QUEUED','BUILDING');
ALTER TABLE c2k_knowledge_release ADD COLUMN active_index_id varchar(36) REFERENCES c2k_knowledge_vector_index(id);
CREATE TABLE c2k_knowledge_vector_cache (
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    model_key varchar(120) NOT NULL,
    content_hash varchar(64) NOT NULL,
    embedding text NOT NULL,
    PRIMARY KEY(tenant_id,model_key,content_hash)
);
DO $$ BEGIN
    IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='vector') THEN
        CREATE TABLE c2k_knowledge_index_value (
            index_id varchar(36) NOT NULL REFERENCES c2k_knowledge_vector_index(id),
            entry_key varchar(500) NOT NULL,
            embedding vector NOT NULL,
            PRIMARY KEY(index_id,entry_key)
        );
    END IF;
END $$;
