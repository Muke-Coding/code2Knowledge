-- 系统是唯一业务归属；旧发布对象、ACL、索引与GitLab标识原样保留。
ALTER TABLE c2k_knowledge_collection ADD COLUMN system_id varchar(36);
ALTER TABLE c2k_knowledge_collection ADD CONSTRAINT c2k_knowledge_system_fk
    FOREIGN KEY(tenant_id,system_id) REFERENCES c2k_system(tenant_id,id);
CREATE UNIQUE INDEX c2k_knowledge_system_unique ON c2k_knowledge_collection(tenant_id,system_id)
    WHERE deleted_at IS NULL AND system_id IS NOT NULL;
-- 名称由系统维护，旧集合允许同名，不再作为知识身份。
DROP INDEX IF EXISTS c2k_knowledge_live_name;
DROP INDEX IF EXISTS c2k_knowledge_name_live;
ALTER TABLE c2k_knowledge_collection DROP CONSTRAINT IF EXISTS c2k_knowledge_collection_tenant_id_name_key;

-- 仅当全部发布原料有唯一共同系统且该系统只对应一份旧集合时自动关联。
WITH origins AS (
    SELECT DISTINCT c.tenant_id,c.id,cs.source_id
    FROM c2k_knowledge_collection c
    JOIN c2k_knowledge_release r ON r.collection_id=c.id AND r.tenant_id=c.tenant_id
    JOIN c2k_candidate_source cs ON cs.candidate_id=r.candidate_id AND cs.tenant_id=r.tenant_id
    WHERE c.deleted_at IS NULL
), matches AS (
    SELECT o.tenant_id,o.id,b.system_id
    FROM origins o JOIN c2k_source_system b ON b.source_id=o.source_id AND b.tenant_id=o.tenant_id
    JOIN c2k_system s ON s.id=b.system_id AND s.tenant_id=b.tenant_id AND s.deleted_at IS NULL
    GROUP BY o.tenant_id,o.id,b.system_id
    HAVING count(DISTINCT o.source_id)=(SELECT count(*) FROM origins all_o WHERE all_o.id=o.id)
), unique_matches AS (
    SELECT tenant_id,id,min(system_id) AS system_id FROM matches GROUP BY tenant_id,id HAVING count(*)=1
), safe AS (
    SELECT * FROM unique_matches u WHERE (SELECT count(*) FROM unique_matches v WHERE v.tenant_id=u.tenant_id AND v.system_id=u.system_id)=1
)
UPDATE c2k_knowledge_collection c SET system_id=safe.system_id,name=s.name
FROM safe JOIN c2k_system s ON s.tenant_id=safe.tenant_id AND s.id=safe.system_id
WHERE c.id=safe.id AND c.tenant_id=safe.tenant_id;

-- 系统自动拥有空知识库，不添加任何内容权限；使用独立UUID防止碰撞历史集合ID。
INSERT INTO c2k_knowledge_collection(id,tenant_id,name,system_id)
SELECT gen_random_uuid()::text,s.tenant_id,s.name,s.id FROM c2k_system s
WHERE s.deleted_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM c2k_knowledge_collection c WHERE c.tenant_id=s.tenant_id AND c.system_id=s.id AND c.deleted_at IS NULL
);

-- 导入的目标系统独立固定，不把原料的所有系统关联误作用户选择。
ALTER TABLE c2k_candidate ADD COLUMN target_system_id varchar(36);
ALTER TABLE c2k_candidate ADD CONSTRAINT c2k_candidate_target_system_fk
    FOREIGN KEY(tenant_id,target_system_id) REFERENCES c2k_system(tenant_id,id);

-- 历史工单仅在全部原料恰有唯一共同系统时回填，不从第一个仓库猜测。
WITH roots AS (
    SELECT w.tenant_id,w.id,item->>'sourceId' AS source_id
    FROM c2k_workorder w,
         jsonb_array_elements(CASE WHEN jsonb_typeof(w.definition->'sources')='array' THEN w.definition->'sources' ELSE '[]'::jsonb END) item
    WHERE NULLIF(w.definition->>'systemId','') IS NULL
), matches AS (
    SELECT r.tenant_id,r.id,b.system_id FROM roots r
    JOIN c2k_source_system b ON b.tenant_id=r.tenant_id AND b.source_id=r.source_id
    JOIN c2k_system s ON s.id=b.system_id AND s.tenant_id=b.tenant_id AND s.deleted_at IS NULL
    GROUP BY r.tenant_id,r.id,b.system_id
    HAVING count(DISTINCT r.source_id)=(SELECT count(DISTINCT x.source_id) FROM roots x WHERE x.id=r.id)
), unique_matches AS (
    SELECT tenant_id,id,min(system_id) AS system_id FROM matches GROUP BY tenant_id,id HAVING count(*)=1
)
UPDATE c2k_workorder w SET definition=jsonb_set(w.definition,'{systemId}',to_jsonb(m.system_id))
FROM unique_matches m WHERE w.tenant_id=m.tenant_id AND w.id=m.id;

WITH matches AS (
    SELECT c.tenant_id,c.id,b.system_id
    FROM c2k_candidate c JOIN c2k_candidate_source cs ON cs.tenant_id=c.tenant_id AND cs.candidate_id=c.id
    JOIN c2k_source_system b ON b.tenant_id=cs.tenant_id AND b.source_id=cs.source_id
    JOIN c2k_system s ON s.id=b.system_id AND s.tenant_id=b.tenant_id AND s.deleted_at IS NULL
    GROUP BY c.tenant_id,c.id,b.system_id
    HAVING count(DISTINCT cs.source_id)=(SELECT count(DISTINCT x.source_id) FROM c2k_candidate_source x WHERE x.candidate_id=c.id)
), unique_matches AS (
    SELECT tenant_id,id,min(system_id) AS system_id FROM matches GROUP BY tenant_id,id HAVING count(*)=1
)
UPDATE c2k_candidate c SET target_system_id=m.system_id
FROM unique_matches m WHERE c.tenant_id=m.tenant_id AND c.id=m.id;

-- 权限动作保持原码，仅更新已变更业务边界的说明，不更改任何角色授权。
UPDATE c2k_permission SET description='向所属系统知识库发布已确认成果、回滚或停止发布；不自动授予他人阅读权。' WHERE code='knowledge.publish';
UPDATE c2k_permission SET description='按版本删除未关联系统且已停止发布、无构建中的历史知识库；系统知识库随系统管理，发布历史保留。' WHERE code='knowledge.delete';
