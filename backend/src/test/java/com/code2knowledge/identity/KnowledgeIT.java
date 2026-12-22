package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.candidate.service.CandidateObjectStore;
import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** 独立发布知识集成验收；真实数据库、对象IO与后台构建，候选夹具直接建数，不冒充模型产物质量或上传校验。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class KnowledgeIT {
    /** 真实投影与租约SQL，仅用于授权后固定版本断言。 */
    @Autowired private com.code2knowledge.knowledge.mapper.KnowledgeMapper mapper;

    /** 测试独立模型任务，仅在本测试期间指向回环合成服务，finally恢复。 */
    @Autowired private com.code2knowledge.knowledge.config.EmbeddingProperties embeddingConfig;

    /** 真实快照查询，用于验证跨包歧义与租约失败关闭。 */
    @Autowired private com.code2knowledge.knowledge.service.KnowledgeQueryService knowledgeQueries;

    /** 索引行锁端口，用于验证已完成索引不再接受旧租约。 */
    @Autowired private com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper snapshots;

    /** 真实HTTP安全链。 */
    @Autowired private MockMvc mvc;

    /** 合成JSON编解码。 */
    @Autowired private ObjectMapper json;

    /** 仅测试造数和断言。 */
    @Autowired private JdbcTemplate database;

    /** 真实不可变私有对象存储。 */
    @Autowired private CandidateObjectStore objects;

    /** 夹具也通过生产共享内核校验，禁止以不完整的合成包绕过审核契约。 */
    @Autowired private com.code2knowledge.candidate.service.SkillValidationService validator;

    /** 审核副本生成器，直接建数夹具仍需生成与发布绑定的真实对象。 */
    @Autowired private com.code2knowledge.review.service.ReviewArtifactService reviewedArtifacts;

    /** 仅测试夹具持久化审核副本，正式权限另由HTTP用例覆盖。 */
    @Autowired private com.code2knowledge.review.mapper.ReviewArtifactMapper artifactMapper;

    /** 原始候选读取仅用于合成夹具。 */
    @Autowired private com.code2knowledge.review.mapper.ReviewMapper reviewMapper;

    /**
     * @param review 已由测试标记CONFIRMED的合成审核UUID @throws Exception 生成真实审核对象失败；不替代HTTP审核授权验收
     */
    private void reviewed(String review) throws Exception {
        Map<String, Object> row =
                database.queryForMap(
                        "SELECT tenant_id,candidate_id,reviewer_id FROM c2k_review WHERE id=?",
                        review);
        String tenant = (String) row.get("tenant_id");
        if (artifactMapper.get(tenant, review) != null) return;
        com.code2knowledge.review.domain.entity.ReviewArtifactDO artifact =
                reviewedArtifacts.generate(
                        reviewMapper.candidate(tenant, (String) row.get("candidate_id")),
                        review,
                        (String) row.get("reviewer_id"),
                        "合成整包业务确认");
        artifact.setGeneratedBy((String) row.get("reviewer_id"));
        artifact.setConfirmationComment("合成整包业务确认");
        artifactMapper.insert(artifact);
    }

    /**
     * @param username 合成成员登录名
     * @return 私有会话
     * @throws Exception HTTP或身份断言失败
     */
    private MockHttpSession login(String username) throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.93.0."
                                                                    + (username.equals("admin")
                                                                            ? 1
                                                                            : 2));
                                                    return request;
                                                })
                                        .param("username", username)
                                        .param("password", "Test-Only-Password-2026"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    /**
     * @param bytes 合成文件字节
     * @return 小写SHA256
     * @throws Exception 标准算法不可用
     */
    private String hash(byte[] bytes) throws Exception {
        StringBuilder value = new StringBuilder();
        for (byte item : MessageDigest.getInstance("SHA-256").digest(bytes))
            value.append(String.format("%02x", item & 255));
        return value.toString();
    }

    /**
     * @param session 管理会话
     * @param collection 集合UUID
     * @param target 被授权成员
     * @param capability 独立能力
     * @param allow 是否授予
     * @param revision 当前控制版本
     * @throws Exception HTTP断言失败
     */
    private void grant(
            MockHttpSession session,
            String collection,
            String target,
            String capability,
            boolean allow,
            int revision)
            throws Exception {
        mvc.perform(
                        put("/api/v1/knowledge/" + collection + "/grants")
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        json.writeValueAsString(
                                                Map.of(
                                                        "subjectKind",
                                                        "MEMBER",
                                                        "subjectId",
                                                        target,
                                                        "capability",
                                                        capability,
                                                        "allow",
                                                        allow,
                                                        "includeChildren",
                                                        false,
                                                        "revision",
                                                        revision))))
                .andExpect(status().isNoContent());
    }

    /**
     * @param tenant 合成企业
     * @param owner 引导管理员
     * @return 绑定PENDING审核的候选UUID和审核UUID
     * @throws Exception 夹具对象写入或SQL失败
     */
    private String[] candidate(String tenant, String owner) throws Exception {
        String device = UUID.randomUUID().toString(),
                candidate = UUID.randomUUID().toString(),
                review = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at) VALUES(?,?,?,0,'合成发布设备','test','test','1',?,now()+interval '1 hour')",
                device,
                tenant,
                owner,
                UUID.randomUUID().toString().replace("-", ""));
        String metadata =
                "  schema_version: '2.0'\n  product: fixture\n  domain: refund\n  systems: [fixture-core]\n  generated_at: '2026-11-20T11:18:23.321Z'\n  review_status: pending\n  owner: null\n  lifecycle: current\n  sources:\n    - {kind: code, repository: fixture-core, commit: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, worktree_status: clean}\n";
        java.util.Map<String, String> files = new java.util.TreeMap<>();
        files.put(
                "domains/rules.yaml",
                "meta:\n"
                        + metadata
                        + "  knowledge_id: K:fixture:refund:business_rules\n  knowledge_type: business_rules\nrules:\n  - id: RULE:refund:positive\n    name: 退款金额为正\n    desc: 非正数金额拒绝退款\n    claim_type: business_rule\n    severity: high\n    status: UNVERIFIED\n    review_status: pending\n    lifecycle: current\n    applicability: {conditions: [], versions: [], limitations: [仅为合成验收记录]}\n    evidence:\n      - {kind: code, repository: fixture-core, commit: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, path: refund.js, symbol: refund, lines: [1, 1], supports: 非正数金额拒绝退款, snippet: PROTECTED_CODE_FRAGMENT}\nentry_points:\n  - {capability_id: CAP:one, node_id: NODE:a}\n  - {capability_id: CAP:one, node_id: NODE:b}\n  - {node_id: NODE:a, capability_id: CAP:one}\n");
        files.put(
                "graph/empty.yaml",
                "meta:\n"
                        + metadata
                        + "  knowledge_id: K:fixture:refund:code_graph\n  knowledge_type: code_graph\nnodes: [{id: NODE:a, type: BusinessDomain, name: 合成节点甲}, {id: NODE:b, type: BusinessDomain, name: 合成节点乙}]\nedges: []\ncapabilities:\n  - id: CAP:one\n    name: 合成能力\n    claim_type: business_rule\n    status: UNVERIFIED\n    review_status: pending\n    lifecycle: current\n    evidence: []\n    applicability: {conditions: [], versions: [], limitations: [仅为合成目录引用]}\n");
        files.put(
                "mappings/empty.yaml",
                "meta:\n"
                        + metadata
                        + "  knowledge_id: K:fixture:refund:code_mappings\n  knowledge_type: code_mappings\ncapability_mappings: []\n");
        files.put("ontology/schema.yaml", "meta: {knowledge_type: type_constraint}\n");
        files.put("rules/maintenance.yaml", "meta: {knowledge_type: maintenance}\n");
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(buffer)) {
            for (Map.Entry<String, String> file : files.entrySet()) {
                zip.putNextEntry(new ZipEntry(file.getKey()));
                zip.write(file.getValue().getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        byte[] archive = buffer.toByteArray();
        JsonNode manifest = validator.validate(archive);
        String report = json.writeValueAsString(manifest);
        database.update(
                "INSERT INTO c2k_candidate(id,tenant_id,owner_id,device_id,request_id,digest,archive_sha256,archive_bytes,report) VALUES(?,?,?,?,?,?,?,?,?)",
                candidate,
                tenant,
                owner,
                device,
                UUID.randomUUID().toString(),
                manifest.path("digest").asText(),
                hash(archive),
                archive.length,
                report);
        objects.put(tenant, candidate, archive);
        database.update(
                "INSERT INTO c2k_review(id,tenant_id,candidate_id,digest,submitter_id,reviewer_id,method,request_id) VALUES(?,?,?,?,?,?,'SELF',?)",
                review,
                tenant,
                candidate,
                manifest.path("digest").asText(),
                owner,
                owner,
                UUID.randomUUID().toString());
        return new String[] {candidate, review};
    }

    /**
     * 未审核不能发布；后台原子激活，独立知识读者无需来源分析，片段隔离、即时撤权、停止和回滚通过真实接口验证。
     *
     * @throws Exception 任一断言或IO失败
     */
    @Test
    void publicationIndependentAclEvidenceRevocationAndRollback() throws Exception {
        MockHttpSession admin = login("admin");
        String
                owner =
                        database.queryForObject(
                                "SELECT id FROM c2k_account WHERE username='admin'", String.class),
                tenant =
                        database.queryForObject(
                                "SELECT tenant_id FROM c2k_account WHERE id=?",
                                String.class,
                                owner);
        String collection =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/systems")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(
                                                                "{\"name\":\"合成退款-"
                                                                        + UUID.randomUUID()
                                                                        + "\"}"))
                                        .andExpect(status().isCreated())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .get("id")
                        .asText();
        String scopedSystem = collection;
        collection = managedCollection(admin, collection);
        String[] fixture = candidate(tenant, owner);
        prepareOwnership(collection, fixture[1]);
        String request = json.writeValueAsString(Map.of("reviewId", fixture[1], "revision", 0));
        mvc.perform(
                        post("/api/v1/knowledge/" + collection + "/releases")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(request))
                .andExpect(status().isConflict());
        database.update(
                "UPDATE c2k_review SET state='CONFIRMED',revision=1,comment='合成审核通过',decided_at=now() WHERE id=?",
                fixture[1]);
        reviewed(fixture[1]);
        String release =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/knowledge/"
                                                                + collection
                                                                + "/releases")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(request))
                                        .andExpect(status().isOk())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .get("id")
                        .asText();
        String state = "";
        for (int count = 0; count < 100; count++) {
            state =
                    database.queryForObject(
                            "SELECT state FROM c2k_knowledge_release WHERE id=?",
                            String.class,
                            release);
            if (state.equals("READY") || state.equals("FAILED")) break;
            Thread.sleep(100);
        }
        assertEquals("READY", state);
        assertEquals(
                release,
                database.queryForObject(
                        "SELECT active_release_id FROM c2k_knowledge_collection WHERE id=?",
                        String.class,
                        collection));
        assertEquals(
                2,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_entry WHERE release_id=? AND kind='entry_points'",
                        Integer.class,
                        release));
        String[] broken = candidate(tenant, owner);
        prepareOwnership(collection, broken[1]);
        database.update("UPDATE c2k_review SET state='CONFIRMED',revision=1 WHERE id=?", broken[1]);
        reviewed(broken[1]);
        database.update(
                "UPDATE c2k_review_artifact SET report=? WHERE candidate_id=?",
                "{\"assets\":[{\"path\":\"domains/missing.yaml\",\"bytes\":1,\"sha256\":\""
                        + "a".repeat(64)
                        + "\"}]}",
                broken[0]);
        String badRelease =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/knowledge/"
                                                                + collection
                                                                + "/releases")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(
                                                                json.writeValueAsString(
                                                                        Map.of(
                                                                                "reviewId",
                                                                                broken[1],
                                                                                "revision",
                                                                                1))))
                                        .andExpect(status().isOk())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .get("id")
                        .asText();
        for (int count = 0; count < 100; count++) {
            if ("FAILED"
                    .equals(
                            database.queryForObject(
                                    "SELECT state FROM c2k_knowledge_release WHERE id=?",
                                    String.class,
                                    badRelease))) break;
            Thread.sleep(100);
        }
        assertEquals(
                "FAILED",
                database.queryForObject(
                        "SELECT state FROM c2k_knowledge_release WHERE id=?",
                        String.class,
                        badRelease));
        assertEquals(
                release,
                database.queryForObject(
                        "SELECT active_release_id FROM c2k_knowledge_collection WHERE id=?",
                        String.class,
                        collection));
        assertTrue(
                database.queryForObject(
                                "SELECT message FROM c2k_knowledge_release WHERE id=?",
                                String.class,
                                badRelease)
                        .contains("ASSET_READ_FAILED"));
        assertEquals(
                0,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_entry WHERE release_id=?",
                        Integer.class,
                        badRelease));
        String lease = UUID.randomUUID().toString();
        database.update(
                "UPDATE c2k_knowledge_release SET state='BUILDING',lease_id=?,lease_until=now()+interval '1 second' WHERE id=?",
                lease,
                badRelease);
        assertEquals(0, mapper.renew(badRelease, UUID.randomUUID().toString()));
        assertEquals(1, mapper.renew(badRelease, lease));
        assertTrue(
                database.queryForObject(
                        "SELECT lease_until > now()+interval '150 seconds' FROM c2k_knowledge_release WHERE id=?",
                        Boolean.class,
                        badRelease));
        database.update(
                "UPDATE c2k_knowledge_release SET lease_until=now()-interval '1 second' WHERE id=?",
                badRelease);
        assertEquals(0, mapper.renew(badRelease, lease));
        database.update("UPDATE c2k_knowledge_release SET state='FAILED' WHERE id=?", badRelease);
        String member = UUID.randomUUID().toString(), username = "knowledge-" + member;
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'知识读者',password_hash,'MEMBER' FROM c2k_account WHERE id=?",
                member,
                username,
                owner);
        String role = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_role(id,tenant_id,name,description) VALUES(?,?,?,'只读知识，无源码分析')",
                role,
                tenant,
                role);
        database.update(
                "INSERT INTO c2k_role_permission(role_id,permission_code) VALUES(?,'knowledge.read'),(?,'knowledge.evidence.read')",
                role,
                role);
        database.update(
                "INSERT INTO c2k_member_role(tenant_id,member_id,role_id) VALUES(?,?,?)",
                tenant,
                member,
                role);
        MockHttpSession reader = login(username);
        mvc.perform(get("/api/v1/embedding-settings/models").session(reader))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/embedding-settings").session(reader))
                .andExpect(status().isForbidden());
        mvc.perform(
                        put("/api/v1/embedding-settings")
                                .session(reader)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{}"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(reader))
                .andExpect(status().isNotFound());
        String deniedSystems =
                mvc.perform(get("/api/v1/knowledge/systems").session(reader))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(deniedSystems.contains(scopedSystem));
        String deniedGlobal =
                mvc.perform(get("/api/v1/knowledge/search").session(reader).param("keyword", "退款"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(deniedGlobal.contains(release));
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/export")
                                .session(reader)
                                .param("release", release))
                .andExpect(status().isNotFound());
        grant(admin, collection, member, "KNOWLEDGE", true, 1);
        String found =
                mvc.perform(
                                get("/api/v1/knowledge/" + collection + "/search")
                                        .param("keyword", "退款")
                                        .param("mode", "keyword")
                                        .session(reader))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(found.contains("PROTECTED_CODE_FRAGMENT"));
        assertTrue(found.contains("退款金额为正"));
        // 普通知识读者没有候选/源码分析资格，仍能阅读已发布目录；正文与源文件模式均不能回流证据。
        JsonNode publishedFiles =
                json.readTree(
                        mvc.perform(
                                        get("/api/v1/knowledge/" + collection + "/files")
                                                .session(reader))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getResponse()
                                .getContentAsString());
        assertEquals(3, publishedFiles.size());
        String publishedPack = publishedFiles.get(0).path("packageId").asText();
        String publishedContent =
                mvc.perform(
                                get("/api/v1/knowledge/" + collection + "/file")
                                        .session(reader)
                                        .param("packageId", publishedPack)
                                        .param("path", "domains/rules.yaml")
                                        .param("release", release))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertTrue(publishedContent.contains("退款金额为正"));
        assertFalse(publishedContent.contains("PROTECTED_CODE_FRAGMENT"));
        // 无源码权限的知识读者可导出相同安全投影；ZIP不得包含独立证据正文。
        byte[] exported =
                mvc.perform(
                                get("/api/v1/knowledge/" + collection + "/export")
                                        .session(reader)
                                        .param("release", release))
                        .andExpect(status().isOk())
                        .andExpect(header().string("Content-Type", "application/zip"))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andReturn()
                        .getResponse()
                        .getContentAsByteArray();
        try (java.util.zip.ZipInputStream zip =
                new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(exported))) {
            assertEquals(publishedPack + "/domains/rules.yaml", zip.getNextEntry().getName());
            String projected =
                    new String(zip.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            assertTrue(projected.contains("退款金额为正"));
            assertFalse(projected.contains("PROTECTED_CODE_FRAGMENT"));
            int count = 1;
            while (zip.getNextEntry() != null) {
                assertFalse(
                        new String(zip.readAllBytes(), StandardCharsets.UTF_8)
                                .contains("PROTECTED_CODE_FRAGMENT"));
                count++;
            }
            assertEquals(3, count);
        }
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/export")
                                .session(reader)
                                .param("release", UUID.randomUUID().toString()))
                .andExpect(status().isConflict());

        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/file")
                                .session(reader)
                                .param("packageId", publishedPack)
                                .param("path", "domains/rules.yaml")
                                .param("release", UUID.randomUUID().toString()))
                .andExpect(status().isConflict());
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/file")
                                .session(reader)
                                .param("packageId", publishedPack)
                                .param("path", "../private")
                                .param("release", release))
                .andExpect(status().isNotFound());
        String allowedSystems =
                mvc.perform(get("/api/v1/knowledge/systems").session(reader))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertTrue(allowedSystems.contains(scopedSystem));
        for (JsonNode option : json.readTree(allowedSystems)) {
            assertEquals(2, option.size());
            assertTrue(option.hasNonNull("id"));
            assertTrue(option.hasNonNull("name"));
        }
        String allowedGlobal =
                mvc.perform(get("/api/v1/knowledge/search").session(reader).param("keyword", "退款"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        for (JsonNode hit : json.readTree(allowedGlobal))
            assertEquals(collection, hit.path("collectionId").asText());
        assertTrue(allowedGlobal.contains(release));
        for (String system : java.util.List.of(scopedSystem, UUID.randomUUID().toString())) {
            String hits =
                    mvc.perform(
                                    get("/api/v1/knowledge/search")
                                            .session(reader)
                                            .param("keyword", "退款")
                                            .param("systemId", system))
                            .andExpect(status().isOk())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            assertEquals(system.equals(scopedSystem), hits.contains(release));
            String libraries =
                    mvc.perform(get("/api/v1/knowledge").session(reader).param("systemId", system))
                            .andExpect(status().isOk())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            assertEquals(
                    system.equals(scopedSystem) ? 1 : 0,
                    json.readTree(libraries).path("total").asInt());
        }
        String key = json.readTree(found).get(0).get("entryKey").asText();
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/evidence")
                                .param("key", key)
                                .param("release", UUID.randomUUID().toString())
                                .session(admin))
                .andExpect(status().isConflict());
        database.update(
                "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence) VALUES(?,'mapping#one','RULE:refund:positive','rule_mappings','退款映射','mappings/refund.yaml','{\"item\":{\"rule_id\":\"RULE:refund:positive\",\"graph_nodes\":[\"FUNC:refund\"]}}','')",
                release);
        assertEquals(1, mapper.trace(release, "RULE:refund:positive").size());
        assertTrue(mapper.trace(release, "RULE:refund").isEmpty());
        assertEquals(1, mapper.vectorAvailable());
        database.update(
                "INSERT INTO c2k_knowledge_embedding(release_id,entry_key,model_key,embedding) VALUES(?,?,?,'[1,0]'::vector)",
                release,
                key,
                "synthetic:2");
        assertEquals(1, mapper.semantic(release, "[1,0]", "synthetic:2", "", 0).size());
        assertTrue(mapper.semantic(release, "[1,0]", "other:2", "", 0).isEmpty());
        assertTrue(mapper.semantic(release, "[1,0]", "synthetic:2", "flows", 0).isEmpty());
        assertEquals(1, mapper.indexed(release, "synthetic:2"));
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/search")
                                .param("mode", "semantic")
                                .param("keyword", "退款")
                                .session(reader))
                .andExpect(status().isServiceUnavailable());

        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/evidence")
                                .param("key", key)
                                .session(reader))
                .andExpect(status().isNotFound());
        String mcpRequest =
                json.writeValueAsString(
                        Map.of(
                                "name",
                                "合成独立消费",
                                "collectionIds",
                                List.of(collection),
                                "tools",
                                List.of("search_knowledge")));
        mvc.perform(
                        post("/api/v1/mcp-endpoints")
                                .session(admin)
                                .contentType("application/json")
                                .content(mcpRequest))
                .andExpect(status().isForbidden());
        mvc.perform(
                        post("/api/v1/mcp-endpoints")
                                .session(reader)
                                .with(csrf())
                                .contentType("application/json")
                                .content(mcpRequest))
                .andExpect(status().isForbidden());
        String credentialResponse =
                mvc.perform(
                                post("/api/v1/mcp-endpoints")
                                        .session(admin)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(mcpRequest))
                        .andExpect(status().isOk())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        JsonNode credential = json.readTree(credentialResponse);
        String endpoint = credential.path("id").asText(), token = credential.path("token").asText();
        assertTrue(token.startsWith("c2k_mcp_"));
        String endpoints =
                mvc.perform(get("/api/v1/mcp-endpoints").session(admin))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(endpoints.contains(token));
        assertFalse(endpoints.contains("tokenHash"));
        mvc.perform(
                        post("/api/v1/mcp-endpoints/" + endpoint + "/rotate")
                                .param("revision", "1")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(
                        post("/api/v1/mcp-endpoints/" + endpoint + "/rotate")
                                .param("revision", "0")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isOk());
        assertEquals(
                0,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_mcp_endpoint WHERE token_hash=?",
                        Integer.class,
                        com.code2knowledge.mcp.service.McpAccessService.hash(token)));
        mvc.perform(
                        delete("/api/v1/mcp-endpoints/" + endpoint)
                                .param("revision", "1")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(
                        post("/api/v1/mcp-endpoints/" + endpoint + "/rotate")
                                .param("revision", "2")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isConflict());
        grant(admin, collection, member, "EVIDENCE", true, 2);
        String evidence =
                mvc.perform(
                                get("/api/v1/knowledge/" + collection + "/evidence")
                                        .param("key", key)
                                        .session(reader))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertTrue(evidence.contains("PROTECTED_CODE_FRAGMENT"));
        grant(admin, collection, member, "KNOWLEDGE", false, 3);
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(reader))
                .andExpect(status().isNotFound());
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/evidence")
                                .param("key", key)
                                .session(reader))
                .andExpect(status().isNotFound());
        // 角色可提供独立知识范围；角色移除后历史部门授权不能恢复访问。
        database.update(
                "INSERT INTO c2k_knowledge_grant(tenant_id,collection_id,subject_kind,subject_id,capability) VALUES(?,?,'ROLE',?,'KNOWLEDGE')",
                tenant,
                collection,
                role);
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(reader))
                .andExpect(status().isOk());
        database.update(
                "DELETE FROM c2k_member_role WHERE member_id=? AND role_id=?", member, role);
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(reader))
                .andExpect(status().isForbidden());
        database.update(
                "INSERT INTO c2k_member_role(tenant_id,member_id,role_id) VALUES(?,?,?)",
                tenant,
                member,
                role);
        database.update(
                "DELETE FROM c2k_knowledge_grant WHERE collection_id=? AND subject_kind='ROLE'",
                collection);
        String parent = UUID.randomUUID().toString(), child = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_department(id,tenant_id,name) VALUES(?,?,?)",
                parent,
                tenant,
                parent);
        database.update(
                "INSERT INTO c2k_department(id,tenant_id,parent_id,name) VALUES(?,?,?,?)",
                child,
                tenant,
                parent,
                child);
        database.update(
                "INSERT INTO c2k_member_department(tenant_id,member_id,department_id) VALUES(?,?,?)",
                tenant,
                member,
                child);
        database.update(
                "INSERT INTO c2k_knowledge_grant(tenant_id,collection_id,subject_kind,subject_id,capability,include_children) VALUES(?,?,'DEPARTMENT',?,'KNOWLEDGE',false)",
                tenant,
                collection,
                parent);
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(reader))
                .andExpect(status().isNotFound());
        database.update(
                "UPDATE c2k_knowledge_grant SET include_children=true WHERE collection_id=? AND subject_kind='DEPARTMENT'",
                collection);
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(reader))
                .andExpect(status().isNotFound());
        database.update("UPDATE c2k_department SET enabled=false WHERE id=?", parent);
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(reader))
                .andExpect(status().isNotFound());
        String otherTenant = UUID.randomUUID().toString(),
                privateCollection = UUID.randomUUID().toString();
        database.update("INSERT INTO c2k_tenant(id,name) VALUES(?,?)", otherTenant, otherTenant);
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                privateCollection,
                otherTenant,
                privateCollection);
        mvc.perform(get("/api/v1/knowledge/" + privateCollection).session(admin))
                .andExpect(status().isNotFound());
        mvc.perform(
                        put("/api/v1/knowledge/" + collection + "/active")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"releaseId\":\"\",\"revision\":4}"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(admin))
                .andExpect(status().isConflict());
        mvc.perform(
                        put("/api/v1/knowledge/" + collection + "/active")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        json.writeValueAsString(
                                                Map.of("releaseId", release, "revision", 5))))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/knowledge/" + collection + "/search").session(admin))
                .andExpect(status().isOk());
    }

    /**
     * @param admin 合成管理员会话 @param system 已由HTTP创建的系统UUID
     * @return 系统自动生成的知识容器UUID @throws Exception HTTP或JSON断言失败
     */
    private String managedCollection(MockHttpSession admin, String system) throws Exception {
        return json.readTree(
                        mvc.perform(get("/api/v1/knowledge/system/" + system).session(admin))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getResponse()
                                .getContentAsString())
                .path("id")
                .asText();
    }

    /**
     * 为直接造数的发布夹具显式建立系统归属；已有目标永不改写，跨系统发布仍由正式HTTP拒绝。
     *
     * @param collection 合成知识容器UUID @param review 合成审核UUID
     */
    private void prepareOwnership(String collection, String review) {
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_knowledge_collection WHERE id=?",
                        String.class,
                        collection);
        String system =
                database.queryForObject(
                        "SELECT system_id FROM c2k_knowledge_collection WHERE id=?",
                        String.class,
                        collection);
        if (system == null) {
            system = UUID.randomUUID().toString();
            database.update(
                    "INSERT INTO c2k_system(id,tenant_id,name,description) VALUES(?,?,?,'')",
                    system,
                    tenant,
                    "合成发布系统-" + system);
            database.update(
                    "UPDATE c2k_knowledge_collection SET system_id=? WHERE id=?",
                    system,
                    collection);
        }
        database.update(
                "UPDATE c2k_candidate SET target_system_id=? WHERE id=(SELECT candidate_id FROM c2k_review WHERE id=?) AND target_system_id IS NULL",
                system,
                review);
    }

    /**
     * @param admin 测试管理员会话
     * @param collection 已创建集合
     * @param review 已确认审核
     * @param pack 显式更新包UUID，空值新增
     * @param revision 集合当前控制版本
     * @return 后台已READY的完整快照UUID
     * @throws Exception HTTP、构建或断言失败
     */
    private String publishReady(
            MockHttpSession admin, String collection, String review, String pack, int revision)
            throws Exception {
        prepareOwnership(collection, review);
        String response =
                mvc.perform(
                                post("/api/v1/knowledge/" + collection + "/releases")
                                        .session(admin)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(
                                                json.writeValueAsString(
                                                        Map.of(
                                                                "reviewId",
                                                                review,
                                                                "packageId",
                                                                pack,
                                                                "revision",
                                                                revision))))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String id = json.readTree(response).path("id").asText();
        for (int i = 0; i < 100; i++) {
            String state =
                    database.queryForObject(
                            "SELECT state FROM c2k_knowledge_release WHERE id=?", String.class, id);
            if ("READY".equals(state) || "FAILED".equals(state)) break;
            Thread.sleep(100);
        }
        assertEquals(
                "READY",
                database.queryForObject(
                        "SELECT state FROM c2k_knowledge_release WHERE id=?", String.class, id));
        return id;
    }

    /**
     * @param tenant 合成企业UUID
     * @param owner 合成工单所有者UUID
     * @param candidate 已存在且属于同企业的候选UUID
     * @return 引用候选对应任务的工单UUID；直接建数不代表真实Agent验收
     */
    private String attachWorkorder(String tenant, String owner, String candidate) {
        String source = UUID.randomUUID().toString();
        String task = UUID.randomUUID().toString();
        String workorder = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) VALUES(?,?,?,'REPOSITORY',?,'main')",
                source,
                tenant,
                source,
                "https://example.invalid/" + source + ".git");
        database.update(
                "INSERT INTO c2k_task(id,tenant_id,owner_id,source_id,source_name,source_revision,branch,device_id,device_name,name,request_id,task_kind) SELECT ?,tenant_id,owner_id,?,?,0,'main',device_id,'发布合成设备',?,?, 'ANALYSIS' FROM c2k_candidate WHERE id=?",
                task,
                source,
                source,
                workorder,
                workorder,
                candidate);
        database.update("UPDATE c2k_candidate SET task_id=? WHERE id=?", task, candidate);
        database.update(
                "INSERT INTO c2k_workorder(id,tenant_id,owner_id,definition,current_task_id) VALUES(?,?,?,?::jsonb,?)",
                workorder,
                tenant,
                owner,
                "{\"name\":\"" + workorder + "\"}",
                task);
        database.update(
                "INSERT INTO c2k_workorder_execution(workorder_id,task_id,definition_revision) VALUES(?,?,0)",
                workorder,
                task);
        return workorder;
    }

    /**
     * @param session 合成工单所有者会话
     * @param workorder 合成工单UUID
     * @param expected 预期发布状态；列表与刷新详情须一致
     * @throws Exception HTTP、JSON或状态断言失败
     */
    private void assertPublicationState(MockHttpSession session, String workorder, String expected)
            throws Exception {
        mvc.perform(get("/api/v1/workorders/" + workorder).session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publicationState").value(expected));
        mvc.perform(get("/api/v1/workorders").param("keyword", workorder).session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].publicationState").value(expected));
    }

    /**
     * 发布失败不完成工单，原发布可重试；READY与工单完成投影一致，同集合重放幂等且跨集合重发被拒绝，停止发布不重新打开工单。
     *
     * @throws Exception HTTP、真实对象构建或数据库断言失败
     */
    @Test
    void workorderCompletesOnlyAfterSuccessfulPublication() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String collection = UUID.randomUUID().toString();
        String other = UUID.randomUUID().toString();
        for (String id : List.of(collection, other))
            database.update(
                    "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                    id,
                    tenant,
                    id);
        String[] fixture = candidate(tenant, owner);
        String workorder = attachWorkorder(tenant, owner, fixture[0]);
        prepareOwnership(collection, fixture[1]);
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", fixture[1]);
        reviewed(fixture[1]);
        assertPublicationState(admin, workorder, "NONE");
        String original =
                database.queryForObject(
                        "SELECT report FROM c2k_review_artifact WHERE candidate_id=?",
                        String.class,
                        fixture[0]);
        database.update(
                "UPDATE c2k_review_artifact SET report=? WHERE candidate_id=?",
                "{\"assets\":[{\"path\":\"domains/missing.yaml\",\"bytes\":1,\"sha256\":\""
                        + "a".repeat(64)
                        + "\"}]}",
                fixture[0]);
        String request = json.writeValueAsString(Map.of("reviewId", fixture[1], "revision", 0));
        String failed =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/knowledge/"
                                                                + collection
                                                                + "/releases")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(request))
                                        .andExpect(status().isOk())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .path("id")
                        .asText();
        for (int i = 0; i < 100; i++) {
            if ("FAILED"
                    .equals(
                            database.queryForObject(
                                    "SELECT state FROM c2k_knowledge_release WHERE id=?",
                                    String.class,
                                    failed))) break;
            Thread.sleep(100);
        }
        assertPublicationState(admin, workorder, "FAILED");
        database.update(
                "UPDATE c2k_review_artifact SET report=? WHERE candidate_id=?",
                original,
                fixture[0]);
        String ready = publishReady(admin, collection, fixture[1], "", 0);
        assertEquals(failed, ready);
        assertPublicationState(admin, workorder, "READY");
        mvc.perform(
                        post("/api/v1/knowledge/" + collection + "/releases")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(request))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(ready));
        mvc.perform(
                        post("/api/v1/knowledge/" + other + "/releases")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(request))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SYSTEM_MISMATCH"));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_release WHERE candidate_id=?",
                        Integer.class,
                        fixture[0]));
        mvc.perform(
                        put("/api/v1/knowledge/" + collection + "/active")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"releaseId\":\"\",\"revision\":1}"))
                .andExpect(status().isOk());
        assertPublicationState(admin, workorder, "READY");
        // 重新激活后清理工单，独立验证删除不会停止已发布知识。
        mvc.perform(
                        put("/api/v1/knowledge/" + collection + "/active")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"releaseId\":\"" + ready + "\",\"revision\":2}"))
                .andExpect(status().isOk());
        mvc.perform(
                        delete("/api/v1/workorders/" + workorder)
                                .param("revision", "0")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/workorders/" + workorder).session(admin))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/workorders").param("keyword", workorder).session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/v1/knowledge/" + collection).session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeReleaseId").value(ready));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_workorder_execution WHERE workorder_id=?",
                        Integer.class,
                        workorder));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_review WHERE id=?", Integer.class, fixture[1]));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_release WHERE id=? AND state='READY'",
                        Integer.class,
                        ready));
        mvc.perform(get("/api/v1/workorders/" + workorder).session(admin))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/workorders/" + workorder)).andExpect(status().isUnauthorized());
    }

    /**
     * 未提交事务隔离后台调度，逐态验证工单列表和详情投影；失败与在途不视为完成，已完成历史优先，其他所有者不能读取状态。
     *
     * @throws Exception HTTP或测试专用建数断言失败
     */
    @Test
    @org.springframework.transaction.annotation.Transactional
    void workorderPublicationProjectionAndOwnership() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String[] fixture = candidate(tenant, owner);
        String workorder = attachWorkorder(tenant, owner, fixture[0]);
        String collection = UUID.randomUUID().toString();
        String release = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant,
                collection);
        database.update(
                "INSERT INTO c2k_knowledge_release(id,tenant_id,collection_id,candidate_id,review_id,digest,state,expected_revision,actor_id) SELECT ?,?,?,candidate_id,id,digest,'QUEUED',0,? FROM c2k_review WHERE id=?",
                release,
                tenant,
                collection,
                owner,
                fixture[1]);
        // 排除待审核这一独立阻断条件，确保在途发布分支本身能够拒绝删除。
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", fixture[1]);
        reviewed(fixture[1]);
        for (String state : List.of("QUEUED", "BUILDING", "FAILED", "READY")) {
            database.update("UPDATE c2k_knowledge_release SET state=? WHERE id=?", state, release);
            assertPublicationState(admin, workorder, state);
            assertEquals(state, mapper.workorderPublicationState(tenant, fixture[0]));
            // 只做阻断查询，不在此循环删除；发布完成和失败的历史引用允许保留后清理工单。
            assertEquals(
                    List.of("QUEUED", "BUILDING").contains(state) ? 1 : 0,
                    database.queryForObject(
                            "SELECT count(*) FROM c2k_knowledge_release WHERE candidate_id=? AND state IN ('QUEUED','BUILDING')",
                            Integer.class,
                            fixture[0]));
            if (List.of("QUEUED", "BUILDING").contains(state)) {
                mvc.perform(
                                delete("/api/v1/workorders/" + workorder)
                                        .param("revision", "0")
                                        .session(admin)
                                        .with(csrf()))
                        .andExpect(status().isConflict())
                        .andExpect(jsonPath("$.code").value("RESOURCE_IN_USE"));
            }
        }
        String otherCollection = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                otherCollection,
                tenant,
                otherCollection);
        database.update(
                "INSERT INTO c2k_knowledge_release(id,tenant_id,collection_id,candidate_id,review_id,digest,state,expected_revision,actor_id) SELECT ?,?,?,candidate_id,id,digest,'FAILED',0,? FROM c2k_review WHERE id=?",
                UUID.randomUUID().toString(),
                tenant,
                otherCollection,
                owner,
                fixture[1]);
        assertPublicationState(admin, workorder, "READY");
        assertEquals(
                "NONE", mapper.workorderPublicationState(UUID.randomUUID().toString(), fixture[0]));
        String otherOwner = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'隔离成员',password_hash,'MEMBER' FROM c2k_account WHERE id=?",
                otherOwner,
                "publication-" + otherOwner,
                owner);
        database.update("UPDATE c2k_workorder SET owner_id=? WHERE id=?", otherOwner, workorder);
        mvc.perform(get("/api/v1/workorders/" + workorder).session(admin))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/workorders").param("keyword", workorder).session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1));
    }

    /**
     * 两个集合并发发布同一工单时企业写锁只允许一份构建，其余请求明确冲突；线程池在finally回收。
     *
     * @throws Exception 并发、HTTP或数据库断言失败
     */
    @Test
    void concurrentWorkorderPublicationHasSingleDestination() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String[] fixture = candidate(tenant, owner);
        attachWorkorder(tenant, owner, fixture[0]);
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", fixture[1]);
        reviewed(fixture[1]);
        List<String> collections =
                List.of(UUID.randomUUID().toString(), UUID.randomUUID().toString());
        for (String id : collections)
            database.update(
                    "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                    id,
                    tenant,
                    id);
        prepareOwnership(collections.get(0), fixture[1]);
        String request = json.writeValueAsString(Map.of("reviewId", fixture[1], "revision", 0));
        java.util.concurrent.ExecutorService pool =
                java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            List<java.util.concurrent.Callable<Integer>> calls = new java.util.ArrayList<>();
            for (String collection : collections)
                calls.add(
                        () ->
                                mvc.perform(
                                                post("/api/v1/knowledge/"
                                                                + collection
                                                                + "/releases")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(request))
                                        .andReturn()
                                        .getResponse()
                                        .getStatus());
            List<java.util.concurrent.Future<Integer>> results = pool.invokeAll(calls);
            List<Integer> statuses = new java.util.ArrayList<>();
            for (java.util.concurrent.Future<Integer> result : results) statuses.add(result.get());
            java.util.Collections.sort(statuses);
            assertEquals(List.of(200, 409), statuses);
            assertEquals(
                    1,
                    database.queryForObject(
                            "SELECT count(*) FROM c2k_knowledge_release WHERE candidate_id=?",
                            Integer.class,
                            fixture[0]));
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(5, java.util.concurrent.TimeUnit.SECONDS));
        }
    }

    /**
     * 多包新增与替换保持其他包，重复业务ID按包隔离；向量独立构建、缓存复用、配置切换失败不影响发布和原索引。
     *
     * @throws Exception 本地HTTP、数据库或断言失败；合成向量不证明模型语义质量
     */
    @Test
    void packageSnapshotsAndIndependentVectors() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String collection = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant,
                collection);
        String[] a = candidate(tenant, owner);
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", a[1]);
        reviewed(a[1]);
        String first = publishReady(admin, collection, a[1], "", 0);
        String pack =
                database.queryForObject(
                        "SELECT package_id FROM c2k_knowledge_release WHERE id=?",
                        String.class,
                        first);
        String[] b = candidate(tenant, owner);
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", b[1]);
        reviewed(b[1]);
        String second = publishReady(admin, collection, b[1], "", 1);
        assertEquals(
                2,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_snapshot_package WHERE release_id=?",
                        Integer.class,
                        second));
        assertEquals(
                6,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_entry WHERE release_id=?",
                        Integer.class,
                        second));
        String[] c = candidate(tenant, owner);
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", c[1]);
        reviewed(c[1]);
        String third = publishReady(admin, collection, c[1], pack, 2);
        assertEquals(
                6,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_entry WHERE release_id=?",
                        Integer.class,
                        third));
        assertEquals(
                second,
                database.queryForObject(
                        "SELECT origin_release_id FROM c2k_knowledge_snapshot_package WHERE release_id=? AND package_id!=?",
                        String.class,
                        third,
                        pack));
        assertEquals(
                3,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_entry WHERE release_id=?",
                        Integer.class,
                        first));
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/search")
                                .session(admin)
                                .param("keyword", "退款 金额")
                                .param("mode", "keyword")
                                .param("packageId", pack))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));
        mvc.perform(get("/api/v1/knowledge/search").session(admin).param("keyword", "退款"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].collectionId").isNotEmpty());
        // 后续包更新后，目录仍按各包原发布追溯；旧目录版本拒绝与新快照混合。
        JsonNode fileRows =
                json.readTree(
                        mvc.perform(
                                        get("/api/v1/knowledge/" + collection + "/files")
                                                .session(admin))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getResponse()
                                .getContentAsString());
        assertEquals(6, fileRows.size());
        for (JsonNode fileRow : fileRows)
            mvc.perform(
                            get("/api/v1/knowledge/" + collection + "/file")
                                    .session(admin)
                                    .param("packageId", fileRow.path("packageId").asText())
                                    .param("path", fileRow.path("path").asText())
                                    .param("release", third))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.content").isNotEmpty());
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/file")
                                .session(admin)
                                .param("packageId", pack)
                                .param("path", "domains/rules.yaml")
                                .param("release", first))
                .andExpect(status().isConflict());
        String otherTenant = UUID.randomUUID().toString(),
                otherOwner = UUID.randomUUID().toString(),
                otherCollection = UUID.randomUUID().toString(),
                otherRelease = UUID.randomUUID().toString();
        database.update("INSERT INTO c2k_tenant(id,name) VALUES(?,?)", otherTenant, otherTenant);
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,?,?,?,password_hash,'ADMIN' FROM c2k_account WHERE id=?",
                otherOwner,
                otherTenant,
                otherOwner,
                "隔离管理员",
                owner);
        String[] foreign = candidate(otherTenant, otherOwner);
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                otherCollection,
                otherTenant,
                "隔离集合");
        database.update(
                "INSERT INTO c2k_knowledge_release(id,tenant_id,collection_id,candidate_id,review_id,digest,state,expected_revision,actor_id) SELECT ?,?,?,candidate_id,id,digest,'READY',0,? FROM c2k_review WHERE id=?",
                otherRelease,
                otherTenant,
                otherCollection,
                otherOwner,
                foreign[1]);
        database.update(
                "UPDATE c2k_knowledge_collection SET active_release_id=? WHERE id=?",
                otherRelease,
                otherCollection);
        database.update(
                "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence,search_text) VALUES(?,'foreign','foreign','rules','退款不应泄露','domains/rules.yaml','{}','','退款')",
                otherRelease);
        String global =
                mvc.perform(get("/api/v1/knowledge/search").session(admin).param("keyword", "退款"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(global.contains(otherRelease));
        assertFalse(global.contains("退款不应泄露"));
        assertThrows(
                com.code2knowledge.common.exception.ApiException.class,
                () -> knowledgeQueries.trace(tenant, collection, "CAP:one"));
        assertEquals(2, knowledgeQueries.trace(tenant, collection, "CAP:one", pack).size());
        assertTrue(
                knowledgeQueries.trace(tenant, collection, "CAP:one", pack).stream()
                        .allMatch(row -> pack.equals(row.getPackageId())));
        mvc.perform(
                        get("/api/v1/knowledge/" + collection + "/search")
                                .session(admin)
                                .param("mode", "keyword")
                                .param("keyword", "退款")
                                .param("packageId", pack))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));
        java.util.concurrent.CountDownLatch modelEntered =
                new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch modelRelease =
                new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.atomic.AtomicBoolean holdFirst =
                new java.util.concurrent.atomic.AtomicBoolean(true);
        com.sun.net.httpserver.HttpServer server =
                com.sun.net.httpserver.HttpServer.create(
                        new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        java.util.concurrent.atomic.AtomicInteger calls =
                new java.util.concurrent.atomic.AtomicInteger();
        server.createContext(
                "/embeddings",
                exchange -> {
                    try {
                        if (holdFirst.compareAndSet(true, false)) {
                            // 合成慢模型只阻塞索引线程；finally释放，防止测试遗留等待。
                            modelEntered.countDown();
                            try {
                                modelRelease.await(30, java.util.concurrent.TimeUnit.SECONDS);
                            } catch (InterruptedException interrupted) {
                                Thread.currentThread().interrupt();
                            }
                        }
                        JsonNode request = json.readTree(exchange.getRequestBody());
                        com.fasterxml.jackson.databind.node.ObjectNode response =
                                json.createObjectNode();
                        com.fasterxml.jackson.databind.node.ArrayNode data =
                                response.putArray("data");
                        for (int n = 0; n < request.path("input").size(); n++) {
                            com.fasterxml.jackson.databind.node.ObjectNode item = data.addObject();
                            item.put("index", n);
                            item.putArray("embedding").add(1).add(n + 1);
                        }
                        calls.incrementAndGet();
                        byte[] bytes = json.writeValueAsBytes(response);
                        exchange.sendResponseHeaders(200, bytes.length);
                        exchange.getResponseBody().write(bytes);
                    } finally {
                        exchange.close();
                    }
                });
        server.start();
        com.code2knowledge.knowledge.config.EmbeddingProperties config = embeddingConfig;
        try {
            config.setEnabled(true);
            config.setAuthenticationRequired(false);
            config.setModel("fixture");
            config.setDimensions(2);
            config.setEndpoint("http://127.0.0.1:" + server.getAddress().getPort() + "/embeddings");
            mvc.perform(
                            post("/api/v1/knowledge/" + collection + "/index")
                                    .session(admin)
                                    .with(csrf()))
                    .andExpect(status().isOk());
            assertTrue(modelEntered.await(5, java.util.concurrent.TimeUnit.SECONDS));
            try {
                config.setEnabled(false);
                String independent = UUID.randomUUID().toString();
                database.update(
                        "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                        independent,
                        tenant,
                        independent);
                String[] next = candidate(tenant, owner);
                database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", next[1]);
                reviewed(next[1]);
                publishReady(admin, independent, next[1], "", 0);
                assertEquals(1L, modelRelease.getCount(), "发布必须在模型仍阻塞时完成");
            } finally {
                config.setEnabled(true);
                modelRelease.countDown();
            }
            for (int n = 0; n < 100; n++) {
                if (database.queryForObject(
                        "SELECT active_index_id IS NOT NULL FROM c2k_knowledge_release WHERE id=?",
                        Boolean.class,
                        third)) break;
                Thread.sleep(100);
            }
            String index =
                    database.queryForObject(
                            "SELECT active_index_id FROM c2k_knowledge_release WHERE id=?",
                            String.class,
                            third);
            assertNotNull(index);
            assertNull(snapshots.lockIndex(index, "stale-worker"));
            mvc.perform(
                            get("/api/v1/knowledge/" + collection + "/search")
                                    .session(admin)
                                    .param("keyword", "退款规则")
                                    .param("mode", "semantic"))
                    .andExpect(status().isOk());
            int before = calls.get();
            mvc.perform(
                            post("/api/v1/knowledge/" + collection + "/index")
                                    .session(admin)
                                    .with(csrf()))
                    .andExpect(status().isOk());
            for (int n = 0; n < 100; n++) {
                if (database.queryForObject(
                                "SELECT count(*) FROM c2k_knowledge_vector_index WHERE release_id=? AND state='READY'",
                                Integer.class,
                                third)
                        == 2) break;
                Thread.sleep(100);
            }
            assertEquals(before, calls.get());
            String stable =
                    database.queryForObject(
                            "SELECT active_index_id FROM c2k_knowledge_release WHERE id=?",
                            String.class,
                            third);
            // 双路完整候选超过旧60条窗口时，跨页仍不重复、不丢条目。
            for (int n = 0; n < 80; n++) {
                String key = "pagination:" + n;
                database.update(
                        "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence,package_id,origin_release_id,search_text) VALUES(?,?,?,'rules',?,'domains/page.yaml','{}','',?,?,?)",
                        third,
                        key,
                        key,
                        "退款分页" + n,
                        pack,
                        third,
                        "退款");
                database.update(
                        "INSERT INTO c2k_knowledge_index_value(index_id,entry_key,embedding) VALUES(?,?,CAST(? AS vector))",
                        stable,
                        key,
                        "[1," + (0.4 + n / 100.0) + "]");
            }
            // 同一条目追加多个命中片段，检索必须先聚合条目，不能重复或凭片段数抬高RRF排名。
            database.update(
                    "INSERT INTO c2k_knowledge_index_value(index_id,entry_key,fragment,embedding) VALUES(?,?,1,'[1,0.4]'::vector), (?,?,2,'[1,0.4]'::vector)",
                    stable,
                    "pagination:0",
                    stable,
                    "pagination:0");
            List<com.code2knowledge.knowledge.domain.vo.KnowledgeEntryVO> semanticRows =
                    knowledgeQueries.semantic(tenant, collection, 1, "退款", "", "");
            assertEquals(
                    semanticRows.size(),
                    semanticRows.stream().map(row -> row.getEntryKey()).distinct().count());
            java.util.Set<String> seen = new java.util.HashSet<>();
            for (int page = 1; page <= 5; page++) {
                String body =
                        mvc.perform(
                                        get("/api/v1/knowledge/" + collection + "/search")
                                                .session(admin)
                                                .param("keyword", "退款")
                                                .param("mode", "hybrid")
                                                .param("page", String.valueOf(page)))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getResponse()
                                .getContentAsString();
                for (JsonNode row : json.readTree(body))
                    assertTrue(seen.add(row.path("entryKey").asText()), "融合翻页不应重复");
            }
            assertEquals(86, seen.size());
            config.setEndpoint("http://127.0.0.1:" + server.getAddress().getPort() + "/missing");
            mvc.perform(
                            post("/api/v1/knowledge/" + collection + "/index")
                                    .session(admin)
                                    .with(csrf()))
                    .andExpect(status().isOk());
            for (int n = 0; n < 100; n++) {
                if (database.queryForObject(
                                "SELECT count(*) FROM c2k_knowledge_vector_index WHERE release_id=? AND state='FAILED'",
                                Integer.class,
                                third)
                        > 0) break;
                Thread.sleep(100);
            }
            assertEquals(
                    stable,
                    database.queryForObject(
                            "SELECT active_index_id FROM c2k_knowledge_release WHERE id=?",
                            String.class,
                            third));
            assertEquals(
                    "READY",
                    database.queryForObject(
                            "SELECT state FROM c2k_knowledge_release WHERE id=?",
                            String.class,
                            third));
            // 模型端点失效必须明确拒绝默认混合查询；同一知识库仍支持独立关键词检索。
            mvc.perform(
                            get("/api/v1/knowledge/" + collection + "/search")
                                    .session(admin)
                                    .param("keyword", "退款"))
                    .andExpect(status().isServiceUnavailable());
            mvc.perform(
                            get("/api/v1/knowledge/" + collection + "/search")
                                    .session(admin)
                                    .param("mode", "keyword")
                                    .param("keyword", "退款"))
                    .andExpect(status().isOk());
        } finally {
            modelRelease.countDown();
            config.setEnabled(false);
            config.setAuthenticationRequired(true);
            config.setEndpoint("");
            config.setModel("");
            config.setDimensions(0);
            server.stop(0);
        }
    }

    /**
     * 模型设置必须经过真实HTTP安全链，管理员可读、未登录401、无CSRF403；无效端点不能被关闭配置绕过。
     *
     * @throws Exception 安全链或响应断言失败
     */
    @Test
    void embeddingSettingsHttpBoundary() throws Exception {
        mvc.perform(get("/api/v1/embedding-settings/models")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/embedding-settings")).andExpect(status().isUnauthorized());
        MockHttpSession admin = login("admin");
        mvc.perform(get("/api/v1/embedding-settings/models").session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3));
        JsonNode settings =
                json.readTree(
                        mvc.perform(get("/api/v1/embedding-settings").session(admin))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getResponse()
                                .getContentAsString());
        mvc.perform(
                        put("/api/v1/embedding-settings")
                                .session(admin)
                                .contentType("application/json")
                                .content("{}"))
                .andExpect(status().isForbidden());
        java.util.Map<String, Object> input = new java.util.LinkedHashMap<>();
        input.put("revision", settings.path("revision").asInt());
        input.put("provider", "openai-compatible");
        input.put("endpoint", "https://fixture-user@example.test/v1");
        input.put("model", "fixture");
        input.put("dimensions", 2);
        input.put("enabled", false);
        mvc.perform(
                        put("/api/v1/embedding-settings")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(json.writeValueAsString(input)))
                .andExpect(status().isBadRequest());
    }

    /**
     * @throws Exception 整包审核经真实HTTP生成副本，预览/发布/导出统一confirmed，原对象不变且重复决定不新增对象
     */
    @Test
    void confirmedArtifactIsImmutableAndUsedAcrossPublication() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String[] fixture = candidate(tenant, owner);
        byte[] original = objects.get(tenant, fixture[0]);
        String decision = "{\"revision\":0,\"decision\":\"CONFIRMED\",\"comment\":\"确认本包全部业务条目\"}";
        mvc.perform(
                        post("/api/v1/reviews/" + fixture[1] + "/decide")
                                .session(admin)
                                .contentType("application/json")
                                .content(decision))
                .andExpect(status().isForbidden());
        for (int replay = 0; replay < 2; replay++)
            mvc.perform(
                            post("/api/v1/reviews/" + fixture[1] + "/decide")
                                    .session(admin)
                                    .with(csrf())
                                    .contentType("application/json")
                                    .content(decision))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.state").value("CONFIRMED"))
                    .andExpect(jsonPath("$.artifactReady").value(true));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_review_artifact WHERE review_id=?",
                        Integer.class,
                        fixture[1]));
        assertArrayEquals(original, objects.get(tenant, fixture[0]));
        String preview =
                mvc.perform(
                                get("/api/v1/candidates/" + fixture[0] + "/content")
                                        .param("path", "domains/rules.yaml")
                                        .session(admin))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertTrue(json.readTree(preview).path("content").asText().contains("confirmed"));
        String collection =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/systems")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(
                                                                "{\"name\":\"审核版本-"
                                                                        + UUID.randomUUID()
                                                                        + "\"}"))
                                        .andExpect(status().isCreated())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .path("id")
                        .asText();
        collection = managedCollection(admin, collection);
        String release = publishReady(admin, collection, fixture[1], "", 0);
        assertEquals(
                fixture[1],
                database.queryForObject(
                        "SELECT review_artifact_id FROM c2k_knowledge_release WHERE id=?",
                        String.class,
                        release));
        String body =
                database.queryForObject(
                        "SELECT body FROM c2k_knowledge_entry WHERE release_id=? AND kind='rules'",
                        String.class,
                        release);
        assertTrue(body.contains("confirmed"));
        byte[] exported =
                mvc.perform(
                                get("/api/v1/knowledge/" + collection + "/export")
                                        .param("release", release)
                                        .session(admin))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsByteArray();
        try (java.util.zip.ZipInputStream zip =
                new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(exported))) {
            assertNotNull(zip.getNextEntry());
            String text = new String(zip.readAllBytes(), StandardCharsets.UTF_8);
            assertTrue(text.contains("confirmed"));
            assertFalse(text.contains("PROTECTED_CODE_FRAGMENT"));
        }
    }

    /**
     * @throws Exception 原对象损坏时审核保持待审，不得出现确认成功却没有审核副本；驳回不产生副本
     */
    @Test
    void corruptOriginalCannotConfirmAndRejectionDoesNotCreateArtifact() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String[] fixture = candidate(tenant, owner);
        objects.discard(tenant, fixture[0]);
        objects.put(tenant, fixture[0], new byte[] {1, 2, 3});
        mvc.perform(
                        post("/api/v1/reviews/" + fixture[1] + "/decide")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        "{\"revision\":0,\"decision\":\"CONFIRMED\",\"comment\":\"确认全部条目\"}"))
                .andExpect(status().isServiceUnavailable());
        assertEquals(
                "PENDING",
                database.queryForObject(
                        "SELECT state FROM c2k_review WHERE id=?", String.class, fixture[1]));
        assertNull(artifactMapper.get(tenant, fixture[1]));
        mvc.perform(
                        post("/api/v1/reviews/" + fixture[1] + "/decide")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        "{\"revision\":0,\"decision\":\"REJECTED\",\"comment\":\"原始产物损坏需重做\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.artifactReady").value(false));
    }

    /**
     * @throws Exception 历史审核必须显式确认整包；生成副本不改旧快照，显式升级创建新版本且重复请求幂等
     */
    @Test
    void historicalReviewRequiresExplicitMigrationAndNewRelease() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String[] fixture = candidate(tenant, owner);
        database.update(
                "UPDATE c2k_review SET state='CONFIRMED',revision=1,comment='旧整包审核',decided_at=now() WHERE id=?",
                fixture[1]);
        String collection = UUID.randomUUID().toString(),
                pack = UUID.randomUUID().toString(),
                legacy = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant,
                "旧审核迁移-" + collection);
        prepareOwnership(collection, fixture[1]);
        database.update(
                "INSERT INTO c2k_knowledge_package(id,tenant_id,collection_id,name,lineage_key) VALUES(?,?,?,?,?)",
                pack,
                tenant,
                collection,
                "旧知识包",
                "candidate:" + fixture[0]);
        database.update(
                "INSERT INTO c2k_knowledge_release(id,tenant_id,collection_id,candidate_id,review_id,digest,state,expected_revision,actor_id,package_id) SELECT ?,?,?,candidate_id,id,digest,'QUEUED',0,?,? FROM c2k_review WHERE id=?",
                legacy,
                tenant,
                collection,
                owner,
                pack,
                fixture[1]);
        for (int i = 0;
                i < 100
                        && !"READY"
                                .equals(
                                        database.queryForObject(
                                                "SELECT state FROM c2k_knowledge_release WHERE id=?",
                                                String.class,
                                                legacy));
                i++) Thread.sleep(100);
        assertEquals(
                "READY",
                database.queryForObject(
                        "SELECT state FROM c2k_knowledge_release WHERE id=?",
                        String.class,
                        legacy));
        String request =
                json.writeValueAsString(
                        Map.of("reviewId", fixture[1], "revision", 1, "upgradeReleaseId", legacy));
        mvc.perform(
                        post("/api/v1/knowledge/" + collection + "/releases")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(request))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REVIEW_ARTIFACT_REQUIRED"));
        mvc.perform(
                        post("/api/v1/reviews/" + fixture[1] + "/artifact")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        "{\"revision\":1,\"decision\":\"CONFIRMED\",\"comment\":\"现在明确确认全部业务条目\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.artifactReady").value(true));
        assertNull(snapshots.publishedCandidate(legacy, pack).getReviewedObjectId());
        assertEquals(
                "旧整包审核",
                database.queryForObject(
                        "SELECT comment FROM c2k_review WHERE id=?", String.class, fixture[1]));
        String current =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/knowledge/"
                                                                + collection
                                                                + "/releases")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(request))
                                        .andExpect(status().isOk())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .path("id")
                        .asText();
        assertNotEquals(legacy, current);
        for (int i = 0;
                i < 100
                        && !"READY"
                                .equals(
                                        database.queryForObject(
                                                "SELECT state FROM c2k_knowledge_release WHERE id=?",
                                                String.class,
                                                current));
                i++) Thread.sleep(100);
        assertEquals(
                "READY",
                database.queryForObject(
                        "SELECT state FROM c2k_knowledge_release WHERE id=?",
                        String.class,
                        current));
        assertNotNull(snapshots.publishedCandidate(current, pack).getReviewedObjectId());
        assertNull(snapshots.publishedCandidate(legacy, pack).getReviewedObjectId());
        mvc.perform(
                        post("/api/v1/knowledge/" + collection + "/releases")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(request))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(current));
    }

    /** 已发布历史任务可按真实提交检查；重复请求不重复建单，旧客户端无法领取新协议。 @throws Exception 数据库、对象或HTTP失败 */
    @Test
    void incrementalFromPublishedTask() throws Exception {
        runIncremental(false);
    }

    /** 增量草稿由人工确认后才可派发。 @throws Exception 请求失败 */
    @Test
    void incrementalDraft() throws Exception {
        runIncremental(true);
    }

    /**
     * 验证两种派发路径共用的发布事务。
     *
     * @param draft 是否先生成待确认工单
     * @throws Exception 请求失败
     */
    private void runIncremental(boolean draft) throws Exception {
        var admin = login("admin");
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE id=?", String.class, owner);
        String collection = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant,
                collection);
        String[] f = candidate(tenant, owner);
        attachWorkorder(tenant, owner, f[0]);
        prepareOwnership(collection, f[1]);
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", f[1]);
        reviewed(f[1]);
        String task =
                database.queryForObject(
                        "SELECT task_id FROM c2k_candidate WHERE id=?", String.class, f[0]);
        String device =
                database.queryForObject(
                        "SELECT device_id FROM c2k_task WHERE id=?", String.class, task);
        String token =
                java.util.Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                MessageDigest.getInstance("SHA-256")
                                        .digest(device.getBytes(StandardCharsets.UTF_8)));
        database.update(
                "UPDATE c2k_device SET token_hash=?,owner_version=(SELECT auth_version FROM c2k_account WHERE id=?) WHERE id=?",
                hash(token.getBytes(StandardCharsets.UTF_8)),
                owner,
                device);
        database.update(
                "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) SELECT t.tenant_id,t.source_id,c.system_id FROM c2k_task t JOIN c2k_knowledge_collection c ON c.id=? WHERE t.id=?",
                collection,
                task);
        database.update(
                "INSERT INTO c2k_task_source(task_id,source_id,source_revision,alias,kind,branch,locator,paths) SELECT t.id,s.id,s.revision,'fixture-core','REPOSITORY','main',s.locator,'[]'::jsonb FROM c2k_task t JOIN c2k_source s ON s.id=t.source_id WHERE t.id=?",
                task);
        database.update(
                "INSERT INTO c2k_analysis_spec(task_id,product,domain_name,scope,documents_choice,agent_id) VALUES(?,'fixture','refund','退款规则','NONE','codex')",
                task);
        database.update(
                "INSERT INTO c2k_candidate_source(candidate_id,tenant_id,source_id,source_revision,repository,commit_id) SELECT ?,?,source_id,source_revision,alias,? FROM c2k_task_source WHERE task_id=?",
                f[0],
                tenant,
                "a".repeat(40),
                task);
        String release = publishReady(admin, collection, f[1], "", 0);
        String pack =
                database.queryForObject(
                        "SELECT package_id FROM c2k_knowledge_release WHERE id=?",
                        String.class,
                        release);
        String path = "/api/v1/incremental/" + collection;
        String check = UUID.randomUUID().toString();
        var in =
                new java.util.HashMap<String, String>(
                        Map.of(
                                "packageId",
                                pack,
                                "deviceId",
                                device,
                                "agentId",
                                "codex",
                                "mode",
                                "CHECK",
                                "requestId",
                                check));
        mvc.perform(get(path + "/status").session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].state").value("UNCHECKED"));
        mvc.perform(
                        post(path + "/run")
                                .session(admin)
                                .contentType("application/json")
                                .content(json.writeValueAsBytes(in)))
                .andExpect(status().isForbidden());
        mvc.perform(
                        post(path + "/run")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(json.writeValueAsBytes(in)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("CHECKING"));
        var lease =
                json.readTree(
                        mvc.perform(
                                        post("/runtime/v1/incremental/claim")
                                                .header("Authorization", "Bearer " + token))
                                .andExpect(status().isOk())
                                .andExpect(jsonPath("$.base.fixture-core").value("a".repeat(40)))
                                .andReturn()
                                .getResponse()
                                .getContentAsByteArray());
        String result =
                json.writeValueAsString(
                        Map.of(
                                "requestId",
                                check,
                                "leaseId",
                                lease.path("leaseId").asText(),
                                "state",
                                "CHANGED",
                                "targets",
                                Map.of("fixture-core", "b".repeat(40)),
                                "changedFiles",
                                1));
        for (int expected : List.of(200, 409))
            mvc.perform(
                            post("/runtime/v1/incremental/result")
                                    .header("Authorization", "Bearer " + token)
                                    .contentType("application/json")
                                    .content(result))
                    .andExpect(status().is(expected));
        // 管理员可查看其他成员检查结果，但普通成员仍按所有者过滤。
        String inspectionOwner = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'检查所有者',password_hash,'MEMBER' FROM c2k_account WHERE id=?",
                inspectionOwner,
                "inspection-" + inspectionOwner,
                owner);
        database.update(
                "UPDATE c2k_incremental SET owner_id=? WHERE request_id=?", inspectionOwner, check);
        mvc.perform(get(path + "/status").session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].state").value("CHANGED"));
        database.update("UPDATE c2k_incremental SET owner_id=? WHERE request_id=?", owner, check);
        in.put("mode", draft ? "DRAFT" : "UPDATE");
        in.put("requestId", UUID.randomUUID().toString());
        if (draft) {
            var response =
                    mvc.perform(
                                    post(path + "/run")
                                            .session(admin)
                                            .with(csrf())
                                            .contentType("application/json")
                                            .content(json.writeValueAsBytes(in)))
                            .andExpect(status().isOk())
                            .andExpect(jsonPath("$.state").value("DRAFT"))
                            .andReturn();
            mvc.perform(get(path + "/status").session(admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$[0].state").value("DRAFT"));
            String url =
                    "/api/v1/workorders/"
                            + json.readTree(response.getResponse().getContentAsByteArray())
                                    .path("workorderId")
                                    .asText();
            var saved =
                    mvc.perform(get(url).session(admin))
                            .andExpect(status().isOk())
                            .andExpect(jsonPath("$.updateMode").value("UPDATE"))
                            .andReturn();
            int revision =
                    json.readTree(saved.getResponse().getContentAsByteArray())
                            .path("revision")
                            .asInt();
            mvc.perform(
                            post(url + "/execute")
                                    .session(admin)
                                    .with(csrf())
                                    .contentType("application/json")
                                    .content(json.writeValueAsBytes(Map.of("revision", revision))))
                    .andExpect(status().isOk());
        } else
            for (int i = 0; i < 2; i++)
                mvc.perform(
                                post(path + "/run")
                                        .session(admin)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsBytes(in)))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.state").value("RUNNING"));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_incremental WHERE package_id=? AND task_id IS NOT NULL",
                        Integer.class,
                        pack));
        for (boolean enabled : List.of(false, true))
            mvc.perform(
                            post("/runtime/v1/analyses/claim")
                                    .header("Authorization", "Bearer " + token)
                                    .contentType("application/json")
                                    .content(
                                            json.writeValueAsBytes(
                                                    Map.of(
                                                            "version",
                                                            "4",
                                                            "incremental",
                                                            enabled))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.available").value(enabled));
        assertEquals(
                release,
                database.queryForObject(
                        "SELECT active_release_id FROM c2k_knowledge_collection WHERE id=?",
                        String.class,
                        collection));
        String nextTask =
                database.queryForObject(
                        "SELECT task_id FROM c2k_incremental WHERE request_id=?",
                        String.class,
                        in.get("requestId"));
        String[] next = candidate(tenant, owner);
        database.update("UPDATE c2k_candidate SET task_id=? WHERE id=?", nextTask, next[0]);
        prepareOwnership(collection, next[1]);
        database.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", next[1]);
        reviewed(next[1]);
        mvc.perform(get("/api/v1/incremental/diff/" + next[0]).session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.packageId").value(pack));
        var server =
                com.sun.net.httpserver.HttpServer.create(
                        new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        var faulty = new java.util.concurrent.atomic.AtomicBoolean(true);
        server.createContext(
                "/embeddings",
                exchange -> {
                    try {
                        if (faulty.get()) {
                            exchange.sendResponseHeaders(400, -1);
                            return;
                        }
                        var data = json.createArrayNode();
                        int count = json.readTree(exchange.getRequestBody()).path("input").size();
                        for (int n = 0; n < count; n++)
                            data.addObject().put("index", n).putArray("embedding").add(1).add(2);
                        byte[] bytes = json.writeValueAsBytes(Map.of("data", data));
                        exchange.sendResponseHeaders(200, bytes.length);
                        exchange.getResponseBody().write(bytes);
                    } finally {
                        exchange.close();
                    }
                });
        server.start();
        try {
            embeddingConfig.setEnabled(true);
            embeddingConfig.setAuthenticationRequired(false);
            embeddingConfig.setModel("incremental-fixture-" + collection);
            embeddingConfig.setDimensions(2);
            embeddingConfig.setEndpoint(
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/embeddings");
            String fail =
                    json.readTree(
                                    mvc.perform(
                                                    post("/api/v1/knowledge/"
                                                                    + collection
                                                                    + "/releases")
                                                            .session(admin)
                                                            .with(csrf())
                                                            .contentType("application/json")
                                                            .content(
                                                                    json.writeValueAsBytes(
                                                                            Map.of(
                                                                                    "reviewId",
                                                                                    next[1],
                                                                                    "revision",
                                                                                    1))))
                                            .andExpect(status().isOk())
                                            .andReturn()
                                            .getResponse()
                                            .getContentAsByteArray())
                            .path("id")
                            .asText();
            for (int i = 0; i < 120; i++) {
                if ("FAILED"
                        .equals(
                                database.queryForObject(
                                        "SELECT state FROM c2k_knowledge_release WHERE id=?",
                                        String.class,
                                        fail))) break;
                Thread.sleep(100);
            }
            assertEquals(
                    "FAILED",
                    database.queryForObject(
                            "SELECT state FROM c2k_knowledge_release WHERE id=?",
                            String.class,
                            fail));
            assertEquals(
                    release,
                    database.queryForObject(
                            "SELECT active_release_id FROM c2k_knowledge_collection WHERE id=?",
                            String.class,
                            collection));
            faulty.set(false);
            assertEquals(fail, publishReady(admin, collection, next[1], "", 1));
            assertEquals(
                    pack,
                    database.queryForObject(
                            "SELECT package_id FROM c2k_knowledge_release WHERE id=? AND active_index_id IS NOT NULL",
                            String.class,
                            fail));
            assertEquals(1, snapshots.packages(tenant, collection).size());
        } finally {
            server.stop(0);
            embeddingConfig.setEnabled(false);
            embeddingConfig.setAuthenticationRequired(true);
            embeddingConfig.setEndpoint("");
            embeddingConfig.setModel("");
            embeddingConfig.setDimensions(0);
        }
    }
}
