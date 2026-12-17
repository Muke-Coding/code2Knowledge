-- 审核副本独立于原始候选；旧记录不自动升级，不在读取时改写历史发布。
CREATE TABLE c2k_review_artifact (
    review_id varchar(36) PRIMARY KEY REFERENCES c2k_review(id),
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    candidate_id varchar(36) NOT NULL REFERENCES c2k_candidate(id),
    object_id varchar(36) NOT NULL UNIQUE,
    original_digest varchar(64) NOT NULL,
    digest varchar(64) NOT NULL,
    archive_sha256 varchar(64) NOT NULL,
    archive_bytes bigint NOT NULL,
    report text NOT NULL,
    confirmation_comment varchar(2000) NOT NULL,
    generated_by varchar(36) NOT NULL,
    generated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, generated_by) REFERENCES c2k_account(tenant_id, id)
);

-- 新发布固定审核副本，旧发布继续固定原包，显式升级创建新发布而不修改旧快照。
ALTER TABLE c2k_knowledge_release ADD COLUMN review_artifact_id varchar(36) REFERENCES c2k_review_artifact(review_id);
ALTER TABLE c2k_knowledge_release DROP CONSTRAINT c2k_knowledge_release_collection_id_candidate_id_review_id_key;
CREATE UNIQUE INDEX c2k_release_review_version ON c2k_knowledge_release(collection_id,candidate_id,review_id,COALESCE(review_artifact_id,''));
