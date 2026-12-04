-- 成果系统关联在接收时固定，防止来源后续重新归类使历史成果漂移；不复制包或扩大读取权限。
CREATE TABLE c2k_candidate_system (
    tenant_id varchar(36) NOT NULL,
    candidate_id varchar(36) NOT NULL REFERENCES c2k_candidate(id),
    system_id varchar(36) NOT NULL,
    PRIMARY KEY (tenant_id, candidate_id, system_id),
    FOREIGN KEY (tenant_id, system_id) REFERENCES c2k_system(tenant_id, id)
);

-- 历史版本只能按升级时现有来源关联补齐，不伪造此前未保存的历史归属。
INSERT INTO c2k_candidate_system (tenant_id, candidate_id, system_id)
SELECT DISTINCT c.tenant_id, c.id, b.system_id
FROM c2k_candidate c
JOIN c2k_candidate_source cs ON cs.candidate_id = c.id AND cs.tenant_id = c.tenant_id
JOIN c2k_source_system b ON b.tenant_id = cs.tenant_id AND b.source_id = cs.source_id;

CREATE INDEX c2k_candidate_system_lookup ON c2k_candidate_system (tenant_id, system_id, candidate_id);
