-- 支持pgvector的部署创建扩展和发布投影；普通PG保持关键词服务可用，不伪造语义检索。
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
        CREATE EXTENSION IF NOT EXISTS vector;
        CREATE TABLE IF NOT EXISTS c2k_knowledge_embedding (
            release_id varchar(36) NOT NULL,
            entry_key varchar(500) NOT NULL,
            model_key varchar(120) NOT NULL,
            embedding vector NOT NULL,
            PRIMARY KEY (release_id,entry_key),
            FOREIGN KEY (release_id,entry_key) REFERENCES c2k_knowledge_entry(release_id,entry_key)
        );
    END IF;
END
$$;
