-- 普通PostgreSQL可保持无向量运行；安装pgvector后下次迁移周期幂等补建。
-- 仅当前schema已完成V42后运行，历史target升级测试不得因search_path误引用其他schema表。
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector')
       AND EXISTS (
           SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = current_schema() AND c.relname = 'c2k_knowledge_vector_index'
       ) THEN
        CREATE EXTENSION IF NOT EXISTS vector;
        CREATE TABLE IF NOT EXISTS c2k_knowledge_embedding (
            release_id varchar(36) NOT NULL,
            entry_key varchar(500) NOT NULL,
            model_key varchar(120) NOT NULL,
            embedding vector NOT NULL,
            PRIMARY KEY(release_id,entry_key),
            FOREIGN KEY(release_id,entry_key) REFERENCES c2k_knowledge_entry(release_id,entry_key)
        );
        CREATE TABLE IF NOT EXISTS c2k_knowledge_index_value (
            index_id varchar(36) NOT NULL REFERENCES c2k_knowledge_vector_index(id),
            entry_key varchar(500) NOT NULL,
            embedding vector NOT NULL,
            PRIMARY KEY(index_id,entry_key)
        );
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = current_schema() AND table_name = 'c2k_knowledge_vector_index'
                     AND column_name = 'processed_entries')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_schema = current_schema() AND table_name = 'c2k_knowledge_index_value'
                             AND column_name = 'fragment') THEN
            ALTER TABLE c2k_knowledge_index_value ADD COLUMN fragment integer NOT NULL DEFAULT 0;
            ALTER TABLE c2k_knowledge_index_value DROP CONSTRAINT c2k_knowledge_index_value_pkey;
            ALTER TABLE c2k_knowledge_index_value ADD PRIMARY KEY(index_id, entry_key, fragment);
        END IF;
    END IF;
END $$;
