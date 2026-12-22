package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** Mainbot真实数据库安全与生命周期验收；合成设备只检验平台协议，不代表真实模型语义质量或Windows实机。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class MainbotIT {
    /** 实际浏览器和设备安全链。 */
    @Autowired private MockMvc mvc;

    /** JSON协议。 */
    @Autowired private ObjectMapper json;

    /** 仅合成夹具及隐藏事实断言。 */
    @Autowired private JdbcTemplate db;

    /** 只替代模型检索后端，实际身份、当前ACL、设备租约、会话和工具安全链均走真实数据库。 */
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    private com.code2knowledge.knowledge.service.KnowledgeQueryService knowledgeQueries;

    /**
     * @return 测试唯一UUID。
     */
    private String id() {
        return UUID.randomUUID().toString();
    }

    /**
     * @return 引导管理员企业。
     */
    private String tenant() {
        return db.queryForObject(
                "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
    }

    /**
     * @param username 合成登录名 @return 会话 @throws Exception 安全链失败。
     */
    private MockHttpSession login(String username) throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr("10.93.0.1");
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
     * @param session 当前会话 @param request 请求 @param input 请求JSON @param status 预期状态 @return
     *     JSON @throws Exception 断言失败。
     */
    private JsonNode call(
            MockHttpSession session,
            MockHttpServletRequestBuilder request,
            Object input,
            int status)
            throws Exception {
        String body =
                mvc.perform(
                                request.session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(input)))
                        .andExpect(status().is(status))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return body.isEmpty() ? json.nullNode() : json.readTree(body);
    }

    /**
     * @param token 合成设备令牌 @param path 固定设备端点 @param input 请求JSON @param status 预期状态 @return
     *     JSON @throws Exception 断言失败。
     */
    private JsonNode device(String token, String path, Object input, int status) throws Exception {
        return json.readTree(
                mvc.perform(
                                post(path)
                                        .header("Authorization", "Bearer " + token)
                                        .header("X-C2K-Mainbot-Version", "2")
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(input)))
                        .andExpect(status().is(status))
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    /**
     * @param actions 明确动作 @return 新成员，无资源授权。
     */
    private String member(List<String> actions) {
        String member = id(), role = id();
        db.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'助手成员',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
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
     * @param owner 设备所有者UUID @param token 合成设备专用令牌 @return 在线设备UUID。
     * @throws Exception SHA256实现不可用时测试失败。
     */
    private String provisionDevice(String owner, String token) throws Exception {
        String device = id();
        db.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at,last_seen) SELECT ?,tenant_id,id,auth_version,'助手合成设备','test','test','1',?,now()+interval '1 hour',now() FROM c2k_account WHERE id=?",
                device,
                java.util.HexFormat.of()
                        .formatHex(
                                java.security.MessageDigest.getInstance("SHA-256")
                                        .digest(
                                                token.getBytes(
                                                        java.nio.charset.StandardCharsets.UTF_8))),
                owner);
        db.update(
                "UPDATE c2k_device SET agent_inventory=? WHERE id=?",
                "[{\"id\":\"codex\",\"state\":\"FOUND\",\"version\":\"1.0.0\"},{\"id\":\"claude\",\"state\":\"FOUND\",\"version\":\"1.0.0\"}]",
                device);
        return device;
    }

    /**
     * @param admin 管理员 @return 新系统 @throws Exception 创建失败。
     */
    private String system(MockHttpSession admin) throws Exception {
        return call(admin, post("/api/v1/systems"), Map.of("name", "助手验收-" + id()), 201)
                .path("id")
                .asText();
    }

    /**
     * @param user 浏览器 @param system 固定系统 @param device 本人设备 @return 新会话UUID @throws Exception 创建失败。
     */
    private String session(MockHttpSession user, String system, String device) throws Exception {
        String session = id();
        call(
                user,
                post("/api/v1/mainbot/sessions"),
                Map.of(
                        "id",
                        session,
                        "title",
                        "分析商品中心",
                        "systemId",
                        system,
                        "deviceId",
                        device,
                        "agentId",
                        "codex"),
                200);
        return session;
    }

    /**
     * @throws Exception 刷新恢复、事件幂等、工具非法参数和完成ACK重放不得重复写入。
     */
    @Test
    void conversationLeaseEventsAndSafeToolFailure() throws Exception {
        MockHttpSession admin = login("admin");
        String system = system(admin),
                owner =
                        db.queryForObject(
                                "SELECT id FROM c2k_account WHERE username='admin'", String.class),
                token = Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[32]);
        String device = provisionDevice(owner, token),
                session = session(admin, system, device),
                turn = id();
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", turn, "content", "先分析目录"),
                200);
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", turn, "content", "先分析目录"),
                200);
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", turn, "content", "不同正文"),
                409);
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        assertTrue(lease.path("available").asBoolean());
        String claim = lease.path("claimToken").asText(),
                base = "/runtime/v1/mainbot/turns/" + turn;
        assertFalse(
                device(token, "/runtime/v1/mainbot/claim", Map.of(), 200)
                        .path("available")
                        .asBoolean());
        String event = id();
        Map<String, Object> text =
                Map.of(
                        "claimToken",
                        claim,
                        "id",
                        event,
                        "kind",
                        "message",
                        "content",
                        "已检查系统",
                        "toolName",
                        "",
                        "state",
                        "done");
        device(token, base + "/events", text, 200);
        device(token, base + "/events", text, 200);
        JsonNode failure =
                device(
                        token,
                        base + "/tools",
                        Map.of(
                                "claimToken",
                                claim,
                                "id",
                                id(),
                                "name",
                                "get_workorder",
                                "arguments",
                                Map.of("workorderId", id())),
                        200);
        assertFalse(failure.path("ok").asBoolean());
        JsonNode overview =
                device(
                        token,
                        base + "/tools",
                        Map.of(
                                "claimToken",
                                claim,
                                "id",
                                id(),
                                "name",
                                "get_system_overview",
                                "arguments",
                                Map.of()),
                        200);
        assertTrue(overview.path("ok").asBoolean());
        device(
                token,
                base + "/complete",
                Map.of("claimToken", claim, "state", "IDLE", "error", ""),
                200);
        device(
                token,
                base + "/complete",
                Map.of("claimToken", claim, "state", "IDLE", "error", ""),
                200);
        JsonNode restored = call(admin, get("/api/v1/mainbot/sessions/" + session), Map.of(), 200);
        assertEquals("IDLE", restored.path("state").asText());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_message WHERE id=?",
                        Integer.class,
                        event));
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_tool_receipt WHERE turn_id=?",
                        Integer.class,
                        turn));
        // 删除会话后，旧确认链接不能再执行写操作。
        String pending = id();
        db.update(
                "INSERT INTO c2k_mainbot_action(id,session_id,tool_name,arguments) VALUES(?,?,'create_workorders','{}')",
                pending,
                session);
        String history = "/api/v1/mainbot/sessions/" + session;
        call(admin, delete(history), Map.of(), 204);
        assertEquals(
                "REJECTED",
                db.queryForObject(
                        "SELECT status FROM c2k_mainbot_action WHERE id=?", String.class, pending));
        call(admin, post(history + "/actions/" + pending + "/confirm"), Map.of(), 404);
    }

    /**
     * @throws Exception 无系统普通会话可发送、领取和恢复，但业务工具不得退化为跨系统查询或写入。
     */
    @Test
    void generalConversationNeedsNoSystemAndCannotAccessBusinessTools() throws Exception {
        String owner = member(List.of("mainbot.use", "device.read"));
        String token =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                UUID.randomUUID()
                                        .toString()
                                        .substring(0, 32)
                                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        String device = provisionDevice(owner, token), session = id(), turn = id();
        MockHttpSession user = login(owner);
        Map<String, Object> input =
                Map.of("id", session, "title", "你是谁", "deviceId", device, "agentId", "codex");
        JsonNode created = call(user, post("/api/v1/mainbot/sessions"), input, 200);
        assertEquals("", created.path("systemId").asText());
        call(user, post("/api/v1/mainbot/sessions"), input, 200);
        Map<String, Object> blank = new HashMap<>(input);
        blank.put("systemId", "");
        call(user, post("/api/v1/mainbot/sessions"), blank, 200);
        assertNull(
                db.queryForObject(
                        "SELECT system_id FROM c2k_mainbot_session WHERE id=?",
                        String.class,
                        session));
        call(
                user,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", turn, "content", "你是谁"),
                200);
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        assertTrue(lease.path("available").asBoolean());
        assertEquals("", lease.path("systemId").asText());
        assertEquals(0, lease.path("sources").size());
        String claim = lease.path("claimToken").asText(),
                base = "/runtime/v1/mainbot/turns/" + turn;
        assertEquals(
                0,
                device(token, base + "/catalog", Map.of("claimToken", claim), 200)
                        .path("tools")
                        .size());
        for (String name :
                List.of(
                        "list_repositories",
                        "get_system_overview",
                        "search_knowledge",
                        "create_workorders")) {
            JsonNode failure =
                    device(
                            token,
                            base + "/tools",
                            Map.of(
                                    "claimToken",
                                    claim,
                                    "id",
                                    id(),
                                    "name",
                                    name,
                                    "arguments",
                                    Map.of()),
                            200);
            assertFalse(failure.path("ok").asBoolean());
            assertTrue(failure.path("error").asText().contains("请先选择系统"));
        }
        JsonNode ownDevices =
                device(
                        token,
                        base + "/tools",
                        Map.of(
                                "claimToken",
                                claim,
                                "id",
                                id(),
                                "name",
                                "list_devices",
                                "arguments",
                                Map.of()),
                        200);
        assertTrue(ownDevices.path("ok").asBoolean());
        device(
                token,
                base + "/complete",
                Map.of("claimToken", claim, "state", "IDLE", "error", ""),
                200);
        JsonNode restored = call(user, get("/api/v1/mainbot/sessions/" + session), Map.of(), 200);
        assertEquals("IDLE", restored.path("state").asText());
        assertEquals("", restored.path("systemId").asText());
        String url = "/api/v1/mainbot/sessions/" + session;
        call(login("admin"), get(url), Map.of(), 404);
        call(user, delete(url), Map.of(), 204);
        call(user, get(url), Map.of(), 404);
        call(user, post(url + "/messages"), Map.of("id", id(), "content", "继续"), 404);
        call(user, post("/api/v1/mainbot/sessions"), input, 409);
        assertFalse(
                call(user, get("/api/v1/mainbot/sessions"), Map.of(), 200)
                        .toString()
                        .contains(session));
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_action WHERE session_id=?",
                        Integer.class,
                        session));
    }

    /**
     * @throws Exception 本人隔离、源授权撤销、取消和租约到期必须阻止后续执行。
     */
    @Test
    void currentAuthorizationCancellationAndExpiration() throws Exception {
        MockHttpSession admin = login("admin");
        String system = system(admin);
        String owner = member(List.of("mainbot.use", "catalog.read", "device.read")),
                outsider = member(List.of("mainbot.use", "catalog.read", "device.read"));
        call(admin, post("/api/v1/systems/" + system + "/grants"), Map.of("memberId", owner), 204);
        String token =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                UUID.randomUUID()
                                        .toString()
                                        .substring(0, 32)
                                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        String device = provisionDevice(owner, token);
        MockHttpSession user = login(owner);
        String session = session(user, system, device), turn = id();
        call(login(outsider), get("/api/v1/mainbot/sessions/" + session), Map.of(), 404);
        // 本地admin也不能进入、删除或取消他人的私人会话。
        call(admin, get("/api/v1/mainbot/sessions/" + session), Map.of(), 404);
        call(admin, delete("/api/v1/mainbot/sessions/" + session), Map.of(), 404);
        call(admin, post("/api/v1/mainbot/sessions/" + session + "/cancel"), Map.of(), 404);
        JsonNode ownHistory = call(admin, get("/api/v1/mainbot/sessions"), Map.of(), 200);
        assertFalse(ownHistory.toString().contains(session));

        call(
                user,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", turn, "content", "检查系统"),
                200);
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        String claim = lease.path("claimToken").asText(),
                base = "/runtime/v1/mainbot/turns/" + turn;
        call(user, delete("/api/v1/mainbot/sessions/" + session), Map.of(), 409);
        call(user, post("/api/v1/mainbot/sessions/" + session + "/cancel"), Map.of(), 200);
        assertFalse(
                device(token, base + "/renew", Map.of("claimToken", claim), 200)
                        .path("valid")
                        .asBoolean());
        String second = id();
        call(
                user,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", second, "content", "重新检查"),
                200);
        lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        claim = lease.path("claimToken").asText();
        db.update(
                "UPDATE c2k_mainbot_turn SET lease_until=now()-interval '1 second' WHERE id=?",
                second);
        assertFalse(
                device(
                                token,
                                "/runtime/v1/mainbot/turns/" + second + "/renew",
                                Map.of("claimToken", claim),
                                200)
                        .path("valid")
                        .asBoolean());
        assertEquals(
                "FAILED",
                call(user, get("/api/v1/mainbot/sessions/" + session), Map.of(), 200)
                        .path("state")
                        .asText());
        call(admin, delete("/api/v1/systems/" + system + "/grants/" + owner), Map.of(), 204);
        call(user, get("/api/v1/mainbot/sessions/" + session), Map.of(), 404);
    }

    /**
     * @throws Exception 写工具只提案，人工确认前无业务写入；重复确认只创建一次。
     */
    @Test
    void immutableProposalRequiresExplicitIdempotentConfirmation() throws Exception {
        MockHttpSession admin = login("admin");
        String system = system(admin),
                owner =
                        db.queryForObject(
                                "SELECT id FROM c2k_account WHERE username='admin'", String.class),
                token =
                        Base64.getUrlEncoder()
                                .withoutPadding()
                                .encodeToString(
                                        id().substring(0, 32)
                                                .getBytes(java.nio.charset.StandardCharsets.UTF_8)),
                device = provisionDevice(owner, token),
                session = session(admin, system, device),
                turn = id();
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", turn, "content", "创建商品草稿"),
                200);
        String
                claim =
                        device(token, "/runtime/v1/mainbot/claim", Map.of(), 200)
                                .path("claimToken")
                                .asText(),
                base = "/runtime/v1/mainbot/turns/" + turn,
                action = id();
        Map<String, Object> input =
                Map.of(
                        "claimToken",
                        claim,
                        "id",
                        action,
                        "name",
                        "create_workorders",
                        "arguments",
                        Map.of(
                                "workorders",
                                List.of(
                                        Map.of(
                                                "name",
                                                "商品草稿",
                                                "scope",
                                                "商品管理",
                                                "documentsChoice",
                                                "NONE",
                                                "sources",
                                                List.of()))));
        JsonNode proposal = device(token, base + "/tools", input, 200);
        assertTrue(proposal.path("ok").asBoolean());
        assertEquals("PENDING", proposal.path("data").path("status").asText());
        device(token, base + "/tools", input, 200);
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_action WHERE id=?",
                        Integer.class,
                        action));
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + session + "/actions/" + action + "/confirm"),
                Map.of(),
                409);
        device(
                token,
                base + "/complete",
                Map.of("claimToken", claim, "state", "IDLE", "error", ""),
                200);
        JsonNode confirmed =
                call(
                        admin,
                        post(
                                "/api/v1/mainbot/sessions/"
                                        + session
                                        + "/actions/"
                                        + action
                                        + "/confirm"),
                        Map.of(),
                        200);
        assertEquals("SUCCEEDED", confirmed.path("actions").get(0).path("status").asText());
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + session + "/actions/" + action + "/confirm"),
                Map.of(),
                200);
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_workorder WHERE definition->>'systemId'=?",
                        Integer.class,
                        system));
        JsonNode savedDefinition =
                json.readTree(
                        db.queryForObject(
                                "SELECT definition::text FROM c2k_workorder WHERE definition->>'systemId'=?",
                                String.class,
                                system));
        assertTrue(savedDefinition.path("product").asText().startsWith("system-"));
        assertTrue(savedDefinition.path("domain").asText().startsWith("workorder-"));
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_workorder WHERE definition->>'systemId'=? AND current_task_id IS NOT NULL",
                        Integer.class,
                        system));
    }

    /**
     * 仅知识消费者无需目录或源码权限即可进入助手；检索使用受控返回，证明授权边界而非模型质量。
     *
     * @throws Exception 真实安全链、数据库或协议断言失败。
     */
    @Test
    void knowledgeOnlyMemberCanUseAssistantWithoutSourceAuthorization() throws Exception {
        MockHttpSession admin = login("admin");
        String system = system(admin);
        String collection =
                db.queryForObject(
                        "SELECT id FROM c2k_knowledge_collection WHERE system_id=? AND deleted_at IS NULL",
                        String.class,
                        system);
        String owner = member(List.of("mainbot.use", "device.read", "knowledge.read"));
        db.update(
                "INSERT INTO c2k_knowledge_grant(tenant_id,collection_id,subject_kind,subject_id,capability) VALUES(?,?,'MEMBER',?,'KNOWLEDGE')",
                tenant(),
                collection,
                owner);
        String token =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                UUID.randomUUID()
                                        .toString()
                                        .substring(0, 32)
                                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        String deviceId = provisionDevice(owner, token);
        MockHttpSession user = login(owner);
        JsonNode systems = call(user, get("/api/v1/mainbot/systems"), Map.of(), 200);
        assertTrue(
                java.util.stream.StreamSupport.stream(systems.spliterator(), false)
                        .anyMatch(item -> system.equals(item.path("id").asText())));
        call(user, get("/api/v1/systems"), Map.of(), 403);
        String session = session(user, system, deviceId), turn = id();
        call(
                user,
                post("/api/v1/mainbot/sessions/" + session + "/messages"),
                Map.of("id", turn, "content", "查询退款规则"),
                200);
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        assertTrue(lease.path("available").asBoolean());
        assertEquals(0, lease.path("sources").size(), "独立知识授权不得得到源码快照");
        String prefix = "/runtime/v1/mainbot/turns/" + turn;
        String claim = lease.path("claimToken").asText();
        org.mockito.Mockito.doReturn(List.of())
                .when(knowledgeQueries)
                .hybrid(tenant(), collection, 1, "退款", "", "");
        try {
            JsonNode search =
                    device(
                            token,
                            prefix + "/tools",
                            Map.of(
                                    "claimToken",
                                    claim,
                                    "id",
                                    id(),
                                    "name",
                                    "search_knowledge",
                                    "arguments",
                                    Map.of("query", "退款")),
                            200);
            assertTrue(search.path("ok").asBoolean(), search.path("error").asText());
            org.mockito.Mockito.verify(knowledgeQueries)
                    .hybrid(tenant(), collection, 1, "退款", "", "");
            JsonNode repositories =
                    device(
                            token,
                            prefix + "/tools",
                            Map.of(
                                    "claimToken",
                                    claim,
                                    "id",
                                    id(),
                                    "name",
                                    "list_repositories",
                                    "arguments",
                                    Map.of()),
                            200);
            assertFalse(repositories.path("ok").asBoolean(), "知识阅读不能获得仓库元数据读取权");
            JsonNode draft =
                    device(
                            token,
                            prefix + "/tools",
                            Map.of(
                                    "claimToken",
                                    claim,
                                    "id",
                                    id(),
                                    "name",
                                    "create_workorders",
                                    "arguments",
                                    Map.of(
                                            "workorders",
                                            List.of(
                                                    Map.of(
                                                            "name",
                                                            "越权草稿",
                                                            "sources",
                                                            List.of(),
                                                            "documentsChoice",
                                                            "NONE")))),
                            200);
            assertFalse(draft.path("ok").asBoolean(), "知识阅读不能创建逆向草稿");
            device(
                    token,
                    prefix + "/complete",
                    Map.of("claimToken", claim, "state", "IDLE", "error", ""),
                    200);
            call(user, get("/api/v1/mainbot/sessions/" + session), Map.of(), 200);
            db.update(
                    "DELETE FROM c2k_knowledge_grant WHERE collection_id=? AND subject_id=?",
                    collection,
                    owner);
            assertEquals(0, call(user, get("/api/v1/mainbot/systems"), Map.of(), 200).size());
            call(user, get("/api/v1/mainbot/sessions/" + session), Map.of(), 404);
        } finally {
            org.mockito.Mockito.reset(knowledgeQueries);
        }
    }

    /**
     * 已排队会话来源变更只使本轮失败，不能阻塞同设备后续有效会话或使轮询收到会话级409。
     *
     * @throws Exception 真实数据库、安全链或队列隔离断言失败。
     */
    @Test
    void staleQueuedSourceDoesNotBlockNextSession() throws Exception {
        MockHttpSession admin = login("admin");
        String staleSystem = system(admin), freshSystem = system(admin), source = id();
        String owner =
                db.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        db.update(
                "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) VALUES(?,?,?,'REPOSITORY',?,'main')",
                source,
                tenant(),
                source,
                "https://example.invalid/mainbot-stale.git");
        db.update(
                "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                tenant(),
                source,
                staleSystem);
        String token =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                UUID.randomUUID()
                                        .toString()
                                        .substring(0, 32)
                                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        String deviceId = provisionDevice(owner, token);
        String stale = session(admin, staleSystem, deviceId),
                fresh = session(admin, freshSystem, deviceId);
        String staleTurn = id(), freshTurn = id();
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + stale + "/messages"),
                Map.of("id", staleTurn, "content", "读取旧仓库"),
                200);
        call(
                admin,
                post("/api/v1/mainbot/sessions/" + fresh + "/messages"),
                Map.of("id", freshTurn, "content", "读取新系统"),
                200);
        db.update("UPDATE c2k_source SET revision=revision+1 WHERE id=?", source);
        assertFalse(
                device(token, "/runtime/v1/mainbot/claim", Map.of(), 200)
                        .path("available")
                        .asBoolean());
        assertEquals(
                "FAILED",
                db.queryForObject(
                        "SELECT state FROM c2k_mainbot_turn WHERE id=?", String.class, staleTurn));
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        assertTrue(lease.path("available").asBoolean());
        assertEquals(freshTurn, lease.path("turnId").asText());
        device(
                token,
                "/runtime/v1/mainbot/turns/" + freshTurn + "/complete",
                Map.of(
                        "claimToken",
                        lease.path("claimToken").asText(),
                        "state",
                        "IDLE",
                        "error",
                        ""),
                200);
    }

    /**
     * 队首系统资源撤权在领取时只结算该轮，不把已失效授权带入后台服务或阻塞后续系统。
     *
     * @throws Exception 真实数据库、安全链或事务结算断言失败。
     */
    @Test
    void revokedQueuedSystemDoesNotPoisonClaimTransaction() throws Exception {
        MockHttpSession admin = login("admin");
        String revokedSystem = system(admin), allowedSystem = system(admin);
        String owner =
                member(
                        List.of(
                                "mainbot.use",
                                "device.read",
                                "catalog.read",
                                "source.read",
                                "source.analyze"));
        call(
                admin,
                post("/api/v1/systems/" + revokedSystem + "/grants"),
                Map.of("memberId", owner),
                204);
        call(
                admin,
                post("/api/v1/systems/" + allowedSystem + "/grants"),
                Map.of("memberId", owner),
                204);
        String token =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                UUID.randomUUID()
                                        .toString()
                                        .substring(0, 32)
                                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        String deviceId = provisionDevice(owner, token);
        MockHttpSession user = login(owner);
        String revoked = session(user, revokedSystem, deviceId),
                allowed = session(user, allowedSystem, deviceId);
        String revokedTurn = id(), allowedTurn = id();
        call(
                user,
                post("/api/v1/mainbot/sessions/" + revoked + "/messages"),
                Map.of("id", revokedTurn, "content", "读取系统"),
                200);
        call(
                user,
                post("/api/v1/mainbot/sessions/" + allowed + "/messages"),
                Map.of("id", allowedTurn, "content", "读取系统"),
                200);
        call(admin, delete("/api/v1/systems/" + revokedSystem + "/grants/" + owner), Map.of(), 204);
        assertFalse(
                device(token, "/runtime/v1/mainbot/claim", Map.of(), 200)
                        .path("available")
                        .asBoolean());
        assertEquals(
                "FAILED",
                db.queryForObject(
                        "SELECT state FROM c2k_mainbot_turn WHERE id=?",
                        String.class,
                        revokedTurn));
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        assertTrue(lease.path("available").asBoolean());
        assertEquals(allowedTurn, lease.path("turnId").asText());
        device(
                token,
                "/runtime/v1/mainbot/turns/" + allowedTurn + "/complete",
                Map.of(
                        "claimToken",
                        lease.path("claimToken").asText(),
                        "state",
                        "IDLE",
                        "error",
                        ""),
                200);
    }

    /**
     * @throws Exception 附件与消息原子保存，重试幂等，浏览器与设备读取逐次鉴权；非所有者、失租和已删会话不能读取。
     */
    @Test
    void attachmentsAreAtomicPrivateAndLeaseBound() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                db.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String token =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(
                                java.security.MessageDigest.getInstance("SHA-256")
                                        .digest(id().getBytes()));
        String device = provisionDevice(owner, token),
                session = session(admin, system(admin), device),
                message = id();
        byte[] content = "合成附件正文".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        org.springframework.mock.web.MockMultipartFile file =
                new org.springframework.mock.web.MockMultipartFile(
                        "files", "需求.md", "text/markdown", content);
        String path = "/api/v1/mainbot/sessions/" + session + "/messages";
        JsonNode result =
                json.readTree(
                        mvc.perform(
                                        multipart(path)
                                                .file(file)
                                                .param("message", message)
                                                .param("content", "请阅读附件")
                                                .session(admin)
                                                .with(csrf()))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getResponse()
                                .getContentAsString());
        String attachment =
                result.path("messages").get(0).path("attachments").get(0).path("id").asText();
        assertFalse(attachment.isEmpty());
        mvc.perform(
                        multipart(path)
                                .file(file)
                                .param("message", message)
                                .param("content", "请阅读附件")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isOk());
        org.springframework.mock.web.MockMultipartFile changed =
                new org.springframework.mock.web.MockMultipartFile(
                        "files", "需求.md", "text/markdown", "different".getBytes());
        mvc.perform(
                        multipart(path)
                                .file(changed)
                                .param("message", message)
                                .param("content", "请阅读附件")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isConflict());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_attachment WHERE session_id=?",
                        Integer.class,
                        session));
        String download = "/api/v1/mainbot/sessions/" + session + "/attachments/" + attachment;
        mvc.perform(get(download).session(admin))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().bytes(content));
        String other = member(List.of("mainbot.use"));
        mvc.perform(get(download).session(login(other))).andExpect(status().isNotFound());
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of(), 200);
        assertEquals(
                attachment,
                lease.path("messages").get(0).path("attachments").get(0).path("id").asText());
        String runtime =
                "/runtime/v1/mainbot/turns/"
                        + lease.path("turnId").asText()
                        + "/attachments/"
                        + attachment;
        JsonNode payload =
                device(
                        token,
                        runtime,
                        Map.of("claimToken", lease.path("claimToken").asText()),
                        200);
        assertArrayEquals(content, Base64.getDecoder().decode(payload.path("data").asText()));
        device(token, runtime, Map.of("claimToken", "wrong"), 404);
        call(admin, post("/api/v1/mainbot/sessions/" + session + "/cancel"), Map.of(), 200);
        device(token, runtime, Map.of("claimToken", lease.path("claimToken").asText()), 409);
        call(admin, delete("/api/v1/mainbot/sessions/" + session), Map.of(), 204);
        mvc.perform(get(download).session(admin)).andExpect(status().isNotFound());
    }

    /**
     * @throws Exception 无效附件不留下用户消息或在途轮次，不可伪造图片类型。
     */
    @Test
    void invalidAttachmentDoesNotQueueMessage() throws Exception {
        MockHttpSession admin = login("admin");
        String owner =
                db.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String device = provisionDevice(owner, UUID.randomUUID().toString() + UUID.randomUUID());
        String session = session(admin, system(admin), device);
        mvc.perform(
                        multipart("/api/v1/mainbot/sessions/" + session + "/messages")
                                .file(
                                        new org.springframework.mock.web.MockMultipartFile(
                                                "files",
                                                "fake.png",
                                                "image/png",
                                                "not an image".getBytes()))
                                .param("message", id())
                                .param("content", "read")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isBadRequest());
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_message WHERE session_id=?",
                        Integer.class,
                        session));
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_turn WHERE session_id=?",
                        Integer.class,
                        session));
    }
}
