package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** 系统统一归属真实数据库验收；独立内容授权、历史关联及引用保护不使用模型或外部企业资源。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class SystemKnowledgeIT {
    /** 实际会话与API安全链。 */
    @Autowired private MockMvc mvc;

    /** 请求及响应JSON。 */
    @Autowired private ObjectMapper json;

    /** 仅合成夹具与不可见状态断言。 */
    @Autowired private JdbcTemplate db;

    /**
     * @return 测试唯一UUID，不为空
     */
    private String id() {
        return UUID.randomUUID().toString();
    }

    /**
     * @return 引导管理员所在企业UUID，不为空
     */
    private String tenant() {
        return db.queryForObject(
                "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
    }

    /**
     * @param username 合成成员登录名 @return 登录会话 @throws Exception 身份验证失败
     */
    private MockHttpSession login(String username) throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr("10.95.0.1");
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
     * @param session 当前会话 @param request HTTP操作 @param input JSON输入 @param expected HTTP状态
     * @return JSON响应或空节点 @throws Exception 请求或断言失败
     */
    private JsonNode call(
            MockHttpSession session,
            MockHttpServletRequestBuilder request,
            Object input,
            int expected)
            throws Exception {
        String body =
                mvc.perform(
                                request.session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(input)))
                        .andExpect(status().is(expected))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return body.isEmpty() ? json.nullNode() : json.readTree(body);
    }

    /**
     * @param admin 管理员会话 @return 新建系统UUID @throws Exception 创建断言失败
     */
    private String system(MockHttpSession admin) throws Exception {
        return call(admin, post("/api/v1/systems"), Map.of("name", "统一归属-" + id()), 201)
                .path("id")
                .asText();
    }

    /**
     * @param admin 管理员会话 @param system 系统UUID @return 自动知识容器 @throws Exception 元数据断言失败
     */
    private JsonNode library(MockHttpSession admin, String system) throws Exception {
        return call(admin, get("/api/v1/knowledge/system/" + system), Map.of(), 200);
    }

    /**
     * @param actions 显式动作权限 @return 新合成成员UUID；不隐式创建任何资源授权
     */
    private String member(List<String> actions) {
        String member = id(), role = id();
        db.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'归属读者',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
                member,
                member);
        db.update(
                "INSERT INTO c2k_role(id,tenant_id,name,description) VALUES(?,?,?,'')",
                role,
                tenant(),
                role);
        for (String action : actions)
            db.update(
                    "INSERT INTO c2k_role_permission(role_id,permission_code) VALUES(?,?)",
                    role,
                    action);
        db.update(
                "INSERT INTO c2k_member_role(tenant_id,member_id,role_id) VALUES(?,?,?)",
                tenant(),
                member,
                role);
        return member;
    }

    /**
     * @throws Exception 自动容器创建及重命名同步、不重复创建、独立删除保护和空系统删除必须一致
     */
    @Test
    void provisionRenameAndEmptySystemLifecycle() throws Exception {
        MockHttpSession admin = login("admin");
        String system = system(admin);
        JsonNode library = library(admin, system);
        String collection = library.path("id").asText();
        assertEquals(system, library.path("systemId").asText());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_collection WHERE tenant_id=? AND system_id=? AND deleted_at IS NULL",
                        Integer.class,
                        tenant(),
                        system));
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_grant WHERE collection_id=?",
                        Integer.class,
                        collection));
        String name = "改名系统-" + id();
        call(
                admin,
                put("/api/v1/systems/" + system),
                Map.of("name", name, "description", "合成描述"),
                200);
        assertEquals(name, library(admin, system).path("name").asText());
        assertEquals(collection, library(admin, system).path("id").asText());
        call(admin, post("/api/v1/knowledge"), Map.of("name", "拒绝手建-" + id()), 409);
        call(
                admin,
                delete("/api/v1/knowledge/" + collection).param("revision", "0"),
                Map.of(),
                409);
        call(admin, delete("/api/v1/systems/" + system), Map.of(), 204);
        call(admin, get("/api/v1/knowledge/system/" + system), Map.of(), 404);
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_collection WHERE id=? AND deleted_at IS NOT NULL",
                        Integer.class,
                        collection));
    }

    /**
     * @throws Exception 分析范围与知识阅读独立；知识读者撤掉分析范围后仍可消费所属知识，证据未自动授权
     */
    @Test
    void analysisScopeDoesNotGrantKnowledgeAndReaderDoesNotNeedAnalysis() throws Exception {
        MockHttpSession admin = login("admin");
        String system = system(admin), collection = library(admin, system).path("id").asText();
        String member = member(List.of("catalog.read", "analysis.create", "knowledge.read"));
        MockHttpSession reader = login(member);
        call(admin, post("/api/v1/systems/" + system + "/grants"), Map.of("memberId", member), 204);
        call(reader, get("/api/v1/knowledge/system/" + system), Map.of(), 200);
        call(reader, get("/api/v1/knowledge/" + collection), Map.of(), 404);
        call(
                admin,
                put("/api/v1/knowledge/" + collection + "/grants"),
                Map.of(
                        "subjectKind",
                        "MEMBER",
                        "subjectId",
                        member,
                        "capability",
                        "KNOWLEDGE",
                        "allow",
                        true,
                        "includeChildren",
                        false,
                        "revision",
                        0),
                204);
        call(reader, get("/api/v1/knowledge/" + collection), Map.of(), 200);
        call(admin, delete("/api/v1/systems/" + system + "/grants/" + member), Map.of(), 204);
        call(reader, get("/api/v1/systems/" + system), Map.of(), 404);
        call(reader, get("/api/v1/knowledge/system/" + system), Map.of(), 200);
        call(reader, get("/api/v1/knowledge/" + collection), Map.of(), 200);
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_grant WHERE collection_id=? AND capability='EVIDENCE'",
                        Integer.class,
                        collection));
    }

    /**
     * @throws Exception 历史关联保留旧标识与ACL；占用目标和陈旧版本不得替换，失败不改变空容器
     */
    @Test
    void historicalBindingPreservesAclAndRejectsConfiguredTarget() throws Exception {
        MockHttpSession admin = login("admin");
        String system = system(admin),
                placeholder = library(admin, system).path("id").asText(),
                legacy = id();
        String member = member(List.of("knowledge.read"));
        db.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                legacy,
                tenant(),
                "旧库-" + legacy);
        call(
                admin,
                put("/api/v1/knowledge/" + legacy + "/grants"),
                Map.of(
                        "subjectKind",
                        "MEMBER",
                        "subjectId",
                        member,
                        "capability",
                        "KNOWLEDGE",
                        "allow",
                        true,
                        "includeChildren",
                        false,
                        "revision",
                        0),
                204);
        call(
                admin,
                put("/api/v1/knowledge/" + legacy + "/system"),
                Map.of("systemId", system, "revision", 0),
                409);
        JsonNode bound =
                call(
                        admin,
                        put("/api/v1/knowledge/" + legacy + "/system"),
                        Map.of("systemId", system, "revision", 1),
                        200);
        assertEquals(legacy, bound.path("id").asText());
        assertEquals(system, bound.path("systemId").asText());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_collection WHERE id=? AND deleted_at IS NOT NULL",
                        Integer.class,
                        placeholder));
        call(login(member), get("/api/v1/knowledge/" + legacy), Map.of(), 200);
        call(
                admin,
                put("/api/v1/knowledge/" + legacy + "/system"),
                Map.of("systemId", system, "revision", 2),
                409);
        String target = system(admin),
                existing = library(admin, target).path("id").asText(),
                second = id();
        call(
                admin,
                put("/api/v1/knowledge/" + existing + "/grants"),
                Map.of(
                        "subjectKind",
                        "MEMBER",
                        "subjectId",
                        member,
                        "capability",
                        "KNOWLEDGE",
                        "allow",
                        true,
                        "includeChildren",
                        false,
                        "revision",
                        0),
                204);
        db.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                second,
                tenant(),
                "另旧库-" + second);
        call(
                admin,
                put("/api/v1/knowledge/" + second + "/system"),
                Map.of("systemId", target, "revision", 0),
                409);
        assertEquals(existing, library(admin, target).path("id").asText());
        assertNull(
                db.queryForObject(
                        "SELECT system_id FROM c2k_knowledge_collection WHERE id=?",
                        String.class,
                        second));
        call(admin, delete("/api/v1/systems/" + target), Map.of(), 409);
        call(admin, delete("/api/v1/systems/" + system), Map.of(), 409);
        String mcpSystem = system(admin),
                mcpLibrary = library(admin, mcpSystem).path("id").asText(),
                endpoint = id();
        db.update(
                "INSERT INTO c2k_mcp_endpoint(id,tenant_id,name,token_hash,tools,expires_at) VALUES(?,?,?,?,'[]',now()+interval '1 hour')",
                endpoint,
                tenant(),
                endpoint,
                id());
        db.update(
                "INSERT INTO c2k_mcp_collection(tenant_id,endpoint_id,collection_id) VALUES(?,?,?)",
                tenant(),
                endpoint,
                mcpLibrary);
        call(
                admin,
                put("/api/v1/knowledge/" + second + "/system"),
                Map.of("systemId", mcpSystem, "revision", 0),
                409);
        assertEquals(mcpLibrary, library(admin, mcpSystem).path("id").asText());
        call(admin, delete("/api/v1/systems/" + mcpSystem), Map.of(), 409);
    }

    /**
     * @throws Exception 工单来源不属于系统时保存与直接执行均拒绝，事务不留下未手动保存草稿
     */
    @Test
    void workorderRejectsCrossSystemSourcesWithoutPersisting() throws Exception {
        MockHttpSession admin = login("admin");
        String a = system(admin), b = system(admin), source = id(), workorder = id();
        db.update(
                "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) VALUES(?,?,?,'REPOSITORY',?,'main')",
                source,
                tenant(),
                source,
                "https://example.invalid/" + source + ".git");
        db.update(
                "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                tenant(),
                source,
                a);
        Map<String, Object> definition =
                Map.of(
                        "systemId",
                        b,
                        "name",
                        "跨系统工单",
                        "sources",
                        List.of(
                                Map.of(
                                        "sourceId",
                                        source,
                                        "revision",
                                        0,
                                        "alias",
                                        "fixture",
                                        "paths",
                                        List.of())));
        Map<String, Object> body = Map.of("revision", 0, "definition", definition);
        call(admin, put("/api/v1/workorders/" + workorder), body, 404);
        call(admin, post("/api/v1/workorders/" + workorder + "/execute"), body, 404);
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_workorder WHERE id=?", Integer.class, workorder));
        call(admin, delete("/api/v1/systems/" + a), Map.of(), 409);
        call(admin, delete("/api/v1/systems/" + b), Map.of(), 204);
    }
}
