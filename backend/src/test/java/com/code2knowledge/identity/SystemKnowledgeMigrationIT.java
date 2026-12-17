package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Connection;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.context.ActiveProfiles;

/** V55真实历史结构升级V56验收；独立schema隔离调度与业务数据，finally物理清理仅测试schema。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
class SystemKnowledgeMigrationIT {
    /** 与验收实例相同PostgreSQL，密码不读取或输出。 */
    @Autowired private DataSource dataSource;

    /** 合成工单JSON。 */
    @Autowired private ObjectMapper json;

    /**
     * @return 独立夹具UUID，不为空
     */
    private String id() {
        return UUID.randomUUID().toString();
    }

    /**
     * @param db V55独立schema @param tenant 合成企业 @param owner 合成所有者
     * @param collection 旧集合UUID @param sources 旧成果完整原料列表
     * @return 候选UUID；旧发布READY且绑定旧对象摘要，不触发后台任务
     */
    private String published(
            JdbcTemplate db, String tenant, String owner, String collection, List<String> sources) {
        String candidate = id(), review = id(), release = id();
        db.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant,
                collection);
        db.update(
                "INSERT INTO c2k_candidate(id,tenant_id,owner_id,request_id,digest,archive_sha256,archive_bytes,report) VALUES(?,?,?,?,?,?,1,'{}')",
                candidate,
                tenant,
                owner,
                id(),
                "a".repeat(64),
                "b".repeat(64));
        for (String source : sources)
            db.update(
                    "INSERT INTO c2k_candidate_source(candidate_id,tenant_id,source_id,source_revision,repository,commit_id) VALUES(?,?,?,0,?,?)",
                    candidate,
                    tenant,
                    source,
                    source,
                    "c".repeat(40));
        db.update(
                "INSERT INTO c2k_review(id,tenant_id,candidate_id,digest,submitter_id,reviewer_id,method,request_id,state) VALUES(?,?,?,?,?,?,'SELF',?,'CONFIRMED')",
                review,
                tenant,
                candidate,
                "a".repeat(64),
                owner,
                owner,
                id());
        db.update(
                "INSERT INTO c2k_knowledge_release(id,tenant_id,collection_id,candidate_id,review_id,digest,state,expected_revision,actor_id) VALUES(?,?,?,?,?,?,'READY',0,?)",
                release,
                tenant,
                collection,
                candidate,
                review,
                "a".repeat(64),
                owner);
        db.update(
                "UPDATE c2k_knowledge_collection SET active_release_id=? WHERE id=?",
                release,
                collection);
        return candidate;
    }

    /**
     * @throws Exception 真实V55建数迁移后，唯一交集关联、多义和同系统多库保留、ACL/发布对象不变及空系统自动容器均须成立
     */
    @Test
    void migrationBindsOnlyUnambiguousHistoryWithoutMergingAcl() throws Exception {
        String schema = "c2k_ownership_" + id().replace("-", "");
        try (Connection connection = dataSource.getConnection()) {
            connection.createStatement().execute("CREATE SCHEMA " + schema);
            try {
                connection.createStatement().execute("SET search_path TO " + schema + ",public");
                SingleConnectionDataSource isolated =
                        new SingleConnectionDataSource(connection, true);
                Flyway.configure()
                        .dataSource(isolated)
                        .schemas(schema)
                        .defaultSchema(schema)
                        .target("55")
                        .load()
                        .migrate();
                JdbcTemplate db = new JdbcTemplate(isolated);
                String tenant = id(), owner = id();
                db.update("INSERT INTO c2k_tenant(id,name) VALUES(?,?)", tenant, tenant);
                db.update(
                        "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) VALUES(?,?,?,'历史成员','synthetic-unused','MEMBER')",
                        owner,
                        tenant,
                        owner);
                String a = id(), b = id(), c = id(), d = id(), empty = id();
                for (String system : List.of(a, b, c, d, empty))
                    db.update(
                            "INSERT INTO c2k_system(id,tenant_id,name) VALUES(?,?,?)",
                            system,
                            tenant,
                            "系统-" + system);
                String shared = id(), unique = id(), ambiguous = id(), duplicated = id();
                for (String source : List.of(shared, unique, ambiguous, duplicated))
                    db.update(
                            "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) VALUES(?,?,?,'REPOSITORY',?,'main')",
                            source,
                            tenant,
                            source,
                            "https://example.invalid/" + source + ".git");
                for (String system : List.of(a, b))
                    db.update(
                            "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                            tenant,
                            shared,
                            system);
                db.update(
                        "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                        tenant,
                        unique,
                        a);
                for (String system : List.of(b, c))
                    db.update(
                            "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                            tenant,
                            ambiguous,
                            system);
                db.update(
                        "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                        tenant,
                        duplicated,
                        d);
                String safe = id(), unclear = id(), first = id(), second = id();
                String safeCandidate = published(db, tenant, owner, safe, List.of(shared, unique));
                String unclearCandidate = published(db, tenant, owner, unclear, List.of(ambiguous));
                published(db, tenant, owner, first, List.of(duplicated));
                published(db, tenant, owner, second, List.of(duplicated));
                String release =
                        db.queryForObject(
                                "SELECT active_release_id FROM c2k_knowledge_collection WHERE id=?",
                                String.class,
                                safe);
                db.update(
                        "INSERT INTO c2k_knowledge_grant(tenant_id,collection_id,subject_kind,subject_id,capability) VALUES(?,?,'MEMBER',?,'KNOWLEDGE')",
                        tenant,
                        safe,
                        owner);
                // 旧集合与空系统同名，升级仍应允许系统自己的空容器，不因名称冲突丢失旧集合。
                db.update(
                        "UPDATE c2k_knowledge_collection SET name=? WHERE id=?",
                        "系统-" + empty,
                        unclear);
                String workorder = id(), ambiguousWorkorder = id();
                for (String work : List.of(workorder, ambiguousWorkorder)) {
                    List<String> sources =
                            work.equals(workorder) ? List.of(shared, unique) : List.of(ambiguous);
                    db.update(
                            "INSERT INTO c2k_workorder(id,tenant_id,owner_id,definition) VALUES(?,?,?,?::jsonb)",
                            work,
                            tenant,
                            owner,
                            json.writeValueAsString(
                                    Map.of(
                                            "sources",
                                            sources.stream()
                                                    .map(source -> Map.of("sourceId", source))
                                                    .toList())));
                }
                Flyway.configure()
                        .dataSource(isolated)
                        .schemas(schema)
                        .defaultSchema(schema)
                        .load()
                        .migrate();
                assertEquals(
                        a,
                        db.queryForObject(
                                "SELECT system_id FROM c2k_knowledge_collection WHERE id=?",
                                String.class,
                                safe));
                assertEquals(
                        release,
                        db.queryForObject(
                                "SELECT active_release_id FROM c2k_knowledge_collection WHERE id=?",
                                String.class,
                                safe));
                assertEquals(
                        1,
                        db.queryForObject(
                                "SELECT count(*) FROM c2k_knowledge_grant WHERE collection_id=? AND subject_id=? AND capability='KNOWLEDGE'",
                                Integer.class,
                                safe,
                                owner));
                for (String old : List.of(unclear, first, second))
                    assertNull(
                            db.queryForObject(
                                    "SELECT system_id FROM c2k_knowledge_collection WHERE id=?",
                                    String.class,
                                    old));
                for (String system : List.of(a, b, c, d, empty))
                    assertEquals(
                            1,
                            db.queryForObject(
                                    "SELECT count(*) FROM c2k_knowledge_collection WHERE system_id=? AND deleted_at IS NULL",
                                    Integer.class,
                                    system));
                assertEquals(
                        a,
                        db.queryForObject(
                                "SELECT target_system_id FROM c2k_candidate WHERE id=?",
                                String.class,
                                safeCandidate));
                assertNull(
                        db.queryForObject(
                                "SELECT target_system_id FROM c2k_candidate WHERE id=?",
                                String.class,
                                unclearCandidate));
                assertEquals(
                        a,
                        db.queryForObject(
                                "SELECT definition->>'systemId' FROM c2k_workorder WHERE id=?",
                                String.class,
                                workorder));
                assertNull(
                        db.queryForObject(
                                "SELECT definition->>'systemId' FROM c2k_workorder WHERE id=?",
                                String.class,
                                ambiguousWorkorder));
                assertEquals(
                        1,
                        db.queryForObject(
                                "SELECT count(*) FROM c2k_knowledge_grant", Integer.class));
            } finally {
                connection.createStatement().execute("SET search_path TO public");
                connection.createStatement().execute("DROP SCHEMA " + schema + " CASCADE");
            }
        }
    }
}
