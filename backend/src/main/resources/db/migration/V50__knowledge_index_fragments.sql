-- 每个业务条目保留独立片段向量；旧完整索引保留，显式重建后才激活新索引。
DO $$ BEGIN
    IF to_regclass(format('%I.%I', current_schema(), 'c2k_knowledge_index_value')) IS NOT NULL THEN
        ALTER TABLE c2k_knowledge_index_value ADD COLUMN fragment integer NOT NULL DEFAULT 0;
        ALTER TABLE c2k_knowledge_index_value DROP CONSTRAINT c2k_knowledge_index_value_pkey;
        ALTER TABLE c2k_knowledge_index_value ADD PRIMARY KEY(index_id, entry_key, fragment);
    END IF;
END $$;
ALTER TABLE c2k_knowledge_vector_index ADD COLUMN processed_entries integer NOT NULL DEFAULT 0;
ALTER TABLE c2k_knowledge_vector_index ADD COLUMN total_entries integer NOT NULL DEFAULT 0;
ALTER TABLE c2k_knowledge_vector_index ADD COLUMN fragment_count integer NOT NULL DEFAULT 0;
ALTER TABLE c2k_knowledge_vector_index ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
-- 历史完成任务沿用真实创建时间；片段数由已保存向量回填，不伪造本次迁移为完成时间。
UPDATE c2k_knowledge_vector_index SET updated_at = created_at;
DO $$ BEGIN
    IF to_regclass(format('%I.%I', current_schema(), 'c2k_knowledge_index_value')) IS NOT NULL THEN
        UPDATE c2k_knowledge_vector_index i
        SET fragment_count = (SELECT count(*) FROM c2k_knowledge_index_value v WHERE v.index_id = i.id),
            processed_entries = (SELECT count(DISTINCT entry_key) FROM c2k_knowledge_index_value v WHERE v.index_id = i.id),
            total_entries = (SELECT count(*) FROM c2k_knowledge_entry e WHERE e.release_id = i.release_id)
        WHERE i.state = 'READY';
    END IF;
END $$;
