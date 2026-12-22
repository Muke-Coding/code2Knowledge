package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** 多来源逆向集成验收；真实数据库验证逐项资料授权、独立领取、取消、容量及候选原子结算，不调用真实模型。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class AnalysisIT {
    /** 真实控制器、安全链和数据库调用。 */
    @Autowired private MockMvc mvc;

    /** 合成请求序列化。 */
    @Autowired private ObjectMapper json;

    /** 仅测试造数与断言SQL，不进入生产服务。 */
    @Autowired private JdbcTemplate database;

    /** 合成账户使用生产哈希。 */
    @Autowired private PasswordEncoder passwords;

    /** 各登录隔离限速来源，不与其他类共享配额。 */
    private static final AtomicInteger ADDRESS = new AtomicInteger();

    /**
     * @return 新随机资源标识，不关联客户
     * @throws Exception 仅保留测试统一签名
     */
    private String id() throws Exception {
        return UUID.randomUUID().toString();
    }

    /**
     * @param username 合成账户名
     * @return 独立会话
     * @throws Exception 登录或断言失败
     */
    private MockHttpSession login(String username) throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.60.0." + ADDRESS.incrementAndGet());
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
     * @param session 可信会话
     * @param request HTTP操作
     * @param value 请求正文
     * @param expected 预期HTTP状态
     * @return JSON，空响应返回null节点
     * @throws Exception 状态或响应失败
     */
    private JsonNode call(
            MockHttpSession session,
            MockHttpServletRequestBuilder request,
            Object value,
            int expected)
            throws Exception {
        String content =
                mvc.perform(
                                request.session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(value)))
                        .andExpect(status().is(expected))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return content.isEmpty() ? json.nullNode() : json.readTree(content);
    }

    /**
     * @param admin 管理员
     * @return 新系统UUID
     * @throws Exception 创建失败
     */
    private String system(MockHttpSession admin) throws Exception {
        return call(admin, post("/api/v1/systems"), Map.of("name", "合成来源系统-" + id()), 201)
                .get("id")
                .asText();
    }

    /**
     * @param systemId 所属系统
     * @return 明确分支、状态、绑定的可变合成输入
     * @throws Exception 生成标识失败
     */
    private Map<String, Object> input(String systemId) throws Exception {
        Map<String, Object> input = new HashMap<>();
        input.put("name", "合成来源-" + id());
        input.put("kind", "REPOSITORY");
        input.put("locator", "https://example.invalid/fixture/" + id() + ".git");
        input.put("branch", "main");
        input.put("enabled", true);
        input.put("systemIds", List.of(systemId));
        return input;
    }

    /**
     * @param admin 管理员
     * @param sourceId 来源
     * @param memberId 当前企业成员
     * @param revision 旧夹具携带的执行快照版本，不参与系统范围授权
     * @param allow 授予或撤销
     * @throws Exception 写入失败
     */
    private void grant(
            MockHttpSession admin, String sourceId, String memberId, int revision, boolean allow)
            throws Exception {
        // 来源配置版本只约束执行快照；范围授权固定授予该来源当前关联的系统。
        List<String> systems =
                database.queryForList(
                        "SELECT system_id FROM c2k_source_system WHERE source_id=?",
                        String.class,
                        sourceId);
        for (String systemId : systems) {
            call(
                    admin,
                    allow
                            ? post("/api/v1/systems/" + systemId + "/grants")
                            : delete("/api/v1/systems/" + systemId + "/grants/" + memberId),
                    allow ? Map.of("memberId", memberId) : Map.of(),
                    204);
        }
    }

    /**
     * @param tenant 企业
     * @return 新合成成员UUID
     * @throws Exception 数据库造数失败
     */
    private String member(String tenant) throws Exception {
        String id = id();
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,'MEMBER')",
                id,
                tenant,
                "source" + id.replace("-", ""),
                "合成来源成员",
                passwords.encode("Test-Only-Password-2026"));
        return id;
    }

    /**
     * @return 当前测试企业UUID
     * @throws Exception 数据库失败
     */
    private String tenant() throws Exception {
        return database.queryForObject(
                "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
    }

    /**
     * @param memberId 同企业成员
     * @return 独立会话
     * @throws Exception 登录失败
     */
    private MockHttpSession memberSession(String memberId) throws Exception {
        return login(
                database.queryForObject(
                        "SELECT username FROM c2k_account WHERE id=?", String.class, memberId));
    }

    /**
     * @param admin 角色管理员
     * @param memberId 同企业成员
     * @param codes 允许的动作集合
     * @throws Exception 角色创建或分配失败
     */
    private void actions(MockHttpSession admin, String memberId, String... codes) throws Exception {
        String roleId =
                call(
                                admin,
                                post("/api/v1/roles"),
                                Map.of(
                                        "name",
                                        "来源角色-" + id(),
                                        "permissions",
                                        TestPermissions.expand(codes)),
                                201)
                        .get("id")
                        .asText();
        call(
                admin,
                put("/api/v1/members/" + memberId + "/roles"),
                Map.of("roleIds", List.of(roleId), "revision", 0),
                204);
    }

    /**
     * @param user 已登录设备所有者
     * @return 合成设备凭证，仅本测试内存保存
     * @throws Exception 配对失败
     */
    private JsonNode device(MockHttpSession user) throws Exception {
        String code =
                call(user, post("/api/v1/devices/pairings"), Map.of(), 201).get("code").asText();
        return json.readTree(
                mvc.perform(
                                post("/runtime/v1/pair")
                                        // 每个合成设备独立来源，避免整套测试共享回环地址触发生产配对限流。
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.41.1." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(
                                                json.writeValueAsString(
                                                        Map.of(
                                                                "code", code, "name", "合成预检设备",
                                                                "os", "test", "arch", "test",
                                                                "version", "1"))))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    /**
     * @param user 已有来源动作的成员
     * @param memberId 当前用户UUID
     * @return 已逐项授权的仓库来源
     * @throws Exception 创建或授权失败
     */
    private JsonNode source(MockHttpSession user, String memberId) throws Exception {
        JsonNode source = call(user, post("/api/v1/sources"), input(system(user)), 201);
        grant(user, source.get("id").asText(), memberId, 0, true);
        return source;
    }

    /**
     * @param user 来源分析者
     * @param source 已授权来源
     * @param device 所有者设备
     * @return 新任务
     * @throws Exception 创建失败
     */
    private JsonNode task(MockHttpSession user, JsonNode source, JsonNode device) throws Exception {
        return call(
                user,
                post("/api/v1/tasks"),
                Map.of(
                        "name",
                        "合成预检",
                        "sourceId",
                        source.get("id").asText(),
                        "sourceRevision",
                        source.get("revision").asInt(),
                        "deviceId",
                        device.get("id").asText(),
                        "requestId",
                        id()),
                201);
    }

    /**
     * @param device 合成设备凭证
     * @param path 固定协议路径
     * @param input 设备请求
     * @param expected 预期状态
     * @return 设备响应JSON
     * @throws Exception HTTP失败
     */
    private JsonNode runtime(JsonNode device, String path, Object input, int expected)
            throws Exception {
        return json.readTree(
                mvc.perform(
                                post(path)
                                        .header(
                                                "Authorization",
                                                "Bearer " + device.get("token").asText())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(input)))
                        .andExpect(status().is(expected))
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    /**
     * @param lease 已领取租约
     * @return 可变的成功元数据报告，不含正文
     * @throws Exception 生成测试标识失败
     */
    private Map<String, Object> report(JsonNode lease) throws Exception {
        Map<String, Object> report = new HashMap<>();
        report.put("attemptId", lease.get("attemptId").asText());
        report.put("leaseId", lease.get("leaseId").asText());
        report.put("fence", lease.get("fence").asInt());
        report.put("outcome", "SUCCEEDED");
        report.put("commitId", "a".repeat(40));
        report.put("archiveSha256", "b".repeat(64));
        report.put("fileCount", 1);
        report.put("archiveBytes", 10240);
        report.put("failureCode", "");
        return report;
    }

    /**
     * @return 当前引导管理员UUID
     * @throws Exception 数据库读取失败
     */
    private String adminId() throws Exception {
        return database.queryForObject(
                "SELECT id FROM c2k_account WHERE username='admin'", String.class);
    }

    /**
     * @param admin 管理员
     * @param memberId 分析者
     * @return 已授权资料目录来源
     * @throws Exception 登记或授权失败
     */
    private JsonNode documents(MockHttpSession admin, String memberId) throws Exception {
        Map<String, Object> input = input(system(admin));
        input.put("kind", "DOCUMENT");
        input.put("locator", "spec-" + id());
        input.put("branch", "");
        JsonNode source = call(admin, post("/api/v1/sources"), input, 201);
        grant(admin, source.get("id").asText(), memberId, 0, true);
        return source;
    }

    /**
     * @param sources 已授权来源
     * @param device 本人设备
     * @return 双仓库及资料显式输入
     * @throws Exception 随机UUID失败
     */
    private Map<String, Object> analysis(List<JsonNode> sources, JsonNode device) throws Exception {
        List<Map<String, Object>> selected = new java.util.ArrayList<>();
        String[] aliases = {"fixture-core", "fixture-pay", "design"};
        for (int index = 0; index < sources.size(); index++)
            selected.add(
                    Map.of(
                            "sourceId",
                            sources.get(index).get("id").asText(),
                            "revision",
                            0,
                            "alias",
                            aliases[index]));
        Map<String, Object> value = new HashMap<>();
        value.put("name", "多来源合成任务");
        value.put("product", "fixture");
        value.put("domain", "refund");
        value.put("scope", "仅验证协议，不证明业务语义");
        value.put("documentsChoice", "INCLUDE");
        value.put("sources", selected);
        value.put("deviceId", device.get("id").asText());
        value.put("requestId", id());
        return value;
    }

    /**
     * 明确资料选择、至少仓库、幂等输入和私有对象边界；管理员不自动具有资料分析权。
     *
     * @throws Exception 接口失败
     */
    @Test
    void explicitMultiSourceInputAndOwnership() throws Exception {
        String owner = member(tenant());
        actions(
                login("admin"),
                owner,
                database.queryForList(
                                "SELECT code FROM c2k_permission WHERE code != 'resource.read.all'",
                                String.class)
                        .toArray(String[]::new));
        MockHttpSession admin = memberSession(owner);
        JsonNode code = source(admin, owner),
                second = source(admin, owner),
                docs = documents(admin, owner),
                device = device(admin);
        Map<String, Object> value = analysis(List.of(code, second, docs), device);
        JsonNode task = call(admin, post("/api/v1/analyses"), value, 201);
        String taskId = task.get("id").asText();
        assertEquals(3, task.get("sources").size());
        assertFalse(task.has("leaseId"));
        assertFalse(task.toString().contains("endpoint"));
        assertEquals(taskId, call(admin, post("/api/v1/analyses"), value, 201).get("id").asText());
        // 逆向列表由服务端匹配任务名称与设备；空结果和非法关键词不沿用旧页。
        String taskName = task.get("name").asText();
        assertTrue(
                call(admin, get("/api/v1/analyses").param("keyword", taskName), Map.of(), 200)
                                .get("total")
                                .asInt()
                        > 0);
        assertEquals(
                0,
                call(admin, get("/api/v1/analyses").param("keyword", "绝不匹配-" + id()), Map.of(), 200)
                        .get("total")
                        .asInt());
        call(admin, get("/api/v1/analyses").param("keyword", "x".repeat(121)), Map.of(), 400);
        Map<String, Object> changed = new HashMap<>(value);
        changed.put("scope", "不同范围");
        call(admin, post("/api/v1/analyses"), changed, 409);
        changed = new HashMap<>(value);
        changed.put("product", "my_product");
        call(admin, post("/api/v1/analyses"), changed, 400);
        changed = new HashMap<>(value);
        changed.put("domain", "trailing-");
        call(admin, post("/api/v1/analyses"), changed, 400);
        changed = new HashMap<>(value);
        changed.remove("documentsChoice");
        call(admin, post("/api/v1/analyses"), changed, 400);
        changed = new HashMap<>(value);
        changed.put("documentsChoice", "NONE");
        call(admin, post("/api/v1/analyses"), changed, 400);
        changed = new HashMap<>(value);
        changed.put(
                "sources",
                List.of(
                        Map.of(
                                "sourceId",
                                docs.get("id").asText(),
                                "revision",
                                0,
                                "alias",
                                "design")));
        call(admin, post("/api/v1/analyses"), changed, 400);
        MockHttpSession stranger = memberSession(member(tenant()));
        call(stranger, get("/api/v1/analyses/" + taskId), Map.of(), 404);
        grant(admin, docs.get("id").asText(), owner, 0, false);
        changed = new HashMap<>(value);
        changed.put("requestId", id());
        call(admin, post("/api/v1/analyses"), changed, 404);
        assertFalse(
                runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "4"), 200)
                        .get("available")
                        .asBoolean());
        assertEquals(
                "FAILED",
                call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200)
                        .get("state")
                        .asText());
    }

    /**
     * 两协议共享容量但隔离领取；任一资料撤权使续租终止，旧结果/旧尝试不能复活。
     *
     * @throws Exception 请求失败
     */
    @Test
    void separateProtocolAndAllSourceLeaseFencing() throws Exception {
        String owner = member(tenant());
        actions(
                login("admin"),
                owner,
                database.queryForList(
                                "SELECT code FROM c2k_permission WHERE code != 'resource.read.all'",
                                String.class)
                        .toArray(String[]::new));
        MockHttpSession admin = memberSession(owner);
        JsonNode code = source(admin, owner),
                second = source(admin, owner),
                docs = documents(admin, owner),
                device = device(admin);
        JsonNode task =
                call(
                        admin,
                        post("/api/v1/analyses"),
                        analysis(List.of(code, second, docs), device),
                        201);
        String taskId = task.get("id").asText();
        assertFalse(
                runtime(device, "/runtime/v1/tasks/claim", Map.of("version", "1"), 200)
                        .get("available")
                        .asBoolean());
        JsonNode lease = runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "4"), 200);
        assertTrue(lease.get("available").asBoolean());
        assertEquals(3, lease.get("sources").size());
        task(admin, code, device);
        assertFalse(
                runtime(device, "/runtime/v1/tasks/claim", Map.of("version", "1"), 200)
                        .get("available")
                        .asBoolean());
        runtime(device, "/runtime/v1/tasks/" + taskId + "/complete", report(lease), 400);
        assertEquals(
                "RUNNING",
                call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200)
                        .get("state")
                        .asText());
        grant(admin, docs.get("id").asText(), owner, 0, false);
        assertFalse(
                runtime(device, "/runtime/v1/tasks/" + taskId + "/renew", report(lease), 200)
                        .get("valid")
                        .asBoolean());
        JsonNode failed = call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200);
        call(
                admin,
                post("/api/v1/analyses/" + taskId + "/retry"),
                Map.of("revision", failed.get("revision").asInt()),
                409);
        grant(admin, docs.get("id").asText(), owner, 0, true);
        JsonNode retried =
                call(
                        admin,
                        post("/api/v1/analyses/" + taskId + "/retry"),
                        Map.of("revision", failed.get("revision").asInt()),
                        200);
        assertEquals(2, retried.get("attemptNumber").asInt());
        assertFalse(
                runtime(device, "/runtime/v1/tasks/" + taskId + "/complete", report(lease), 200)
                        .get("valid")
                        .asBoolean());
        call(
                admin,
                post("/api/v1/analyses/" + taskId + "/cancel"),
                Map.of("revision", retried.get("revision").asInt()),
                200);
        assertEquals(
                "CANCELLED",
                call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200)
                        .get("state")
                        .asText());
    }

    /**
     * 状态过滤必须先结算租约；到期任务不落入执行中，列表与计数一致，非法状态拒绝。
     *
     * @throws Exception 合成请求失败
     */
    @Test
    void stateFilterSettlesExpiredLeaseBeforePagination() throws Exception {
        MockHttpSession admin = login("admin");
        JsonNode code = source(admin, adminId()),
                docs = documents(admin, adminId()),
                device = device(admin);
        Map<String, Object> value = analysis(List.of(code, docs), device);
        String name = "状态过滤-" + id();
        value.put("name", name);
        JsonNode task = call(admin, post("/api/v1/analyses"), value, 201);
        assertEquals(
                1,
                call(
                                admin,
                                get("/api/v1/analyses")
                                        .param("state", "QUEUED")
                                        .param("keyword", name),
                                Map.of(),
                                200)
                        .get("total")
                        .asInt());
        JsonNode lease = runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "4"), 200);
        assertEquals(task.get("id").asText(), lease.get("taskId").asText());
        database.update(
                "UPDATE c2k_task_attempt SET lease_until=clock_timestamp()-interval '1 second' WHERE id=?",
                lease.get("attemptId").asText());
        JsonNode expired =
                call(
                        admin,
                        get("/api/v1/analyses").param("state", "EXPIRED").param("keyword", name),
                        Map.of(),
                        200);
        assertEquals(1, expired.get("total").asInt());
        assertEquals("EXPIRED", expired.get("items").get(0).get("state").asText());
        assertEquals(
                0,
                call(
                                admin,
                                get("/api/v1/analyses")
                                        .param("state", "RUNNING")
                                        .param("keyword", name),
                                Map.of(),
                                200)
                        .get("total")
                        .asInt());
        call(admin, get("/api/v1/analyses").param("state", "NOT_A_STATE"), Map.of(), 400);
    }

    /**
     * Agent输出真实数据库验收：并发重放幂等、越界与额外字段拒绝、对象隔离、撤权与旧租约失效；不调用模型。
     *
     * @throws Exception HTTP或并发断言失败
     */
    @Test
    void agentOutputIsBoundedDurableAndFenced() throws Exception {
        String owner = member(tenant());
        actions(
                login("admin"),
                owner,
                database.queryForList(
                                "SELECT code FROM c2k_permission WHERE code != 'resource.read.all'",
                                String.class)
                        .toArray(String[]::new));
        MockHttpSession admin = memberSession(owner);
        JsonNode code = source(admin, owner),
                docs = documents(admin, owner),
                device = device(admin);
        JsonNode task =
                call(admin, post("/api/v1/analyses"), analysis(List.of(code, docs), device), 201);
        String taskId = task.get("id").asText();
        JsonNode lease = runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "4"), 200);
        Map<String, Object> event = new HashMap<>();
        event.put("attemptId", lease.get("attemptId").asText());
        event.put("leaseId", lease.get("leaseId").asText());
        event.put("fence", lease.get("fence").asInt());
        event.put("sequence", 1);
        event.put("stream", "runtime");
        event.put(
                "data",
                java.util.Base64.getEncoder()
                        .encodeToString(
                                "正在分析合成业务材料".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        String endpoint = "/runtime/v1/analyses/" + taskId + "/events";
        // 只有执行器续租可以延长租约；日志并发补传不得制造虚假活性。
        Object originalLease =
                database.queryForObject(
                        "SELECT lease_until FROM c2k_task_attempt WHERE id = ?",
                        java.sql.Timestamp.class,
                        lease.get("attemptId").asText());
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<JsonNode> first = pool.submit(() -> runtime(device, endpoint, event, 200));
            Future<JsonNode> second = pool.submit(() -> runtime(device, endpoint, event, 200));
            assertTrue(first.get(15, TimeUnit.SECONDS).get("valid").asBoolean());
            assertTrue(second.get(15, TimeUnit.SECONDS).get("valid").asBoolean());
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS));
        }
        JsonNode rows = call(admin, get("/api/v1/analyses/" + taskId + "/events"), Map.of(), 200);
        assertEquals(
                originalLease,
                database.queryForObject(
                        "SELECT lease_until FROM c2k_task_attempt WHERE id = ?",
                        java.sql.Timestamp.class,
                        lease.get("attemptId").asText()));
        assertEquals(1, rows.size());
        assertEquals(event.get("data"), rows.get(0).get("data").asText());
        assertEquals(1, rows.get(0).get("sequence").asInt());
        assertEquals("runtime", rows.get(0).get("stream").asText());
        assertEquals(
                0,
                call(admin, get("/api/v1/analyses/" + taskId + "/events?after=1"), Map.of(), 200)
                        .size());
        assertEquals(6, rows.get(0).size());
        String eventId = rows.get(0).get("id").asText();
        assertEquals(
                eventId,
                call(admin, get("/api/v1/analyses/" + taskId + "/events"), Map.of(), 200)
                        .get(0)
                        .get("id")
                        .asText());
        // 测试建数仅用于模拟超过一页的原始输出，不属于生产业务SQL。
        database.update(
                "INSERT INTO c2k_agent_output (attempt_id, sequence, stream, data) SELECT ?, n, 'stderr', ? FROM generate_series(2, 201) AS n",
                lease.get("attemptId").asText(),
                event.get("data"));
        JsonNode firstPage =
                call(admin, get("/api/v1/analyses/" + taskId + "/events"), Map.of(), 200);
        assertEquals(200, firstPage.size());
        assertEquals(200, firstPage.get(199).get("sequence").asInt());
        JsonNode tail =
                call(admin, get("/api/v1/analyses/" + taskId + "/events?after=200"), Map.of(), 200);
        assertEquals(1, tail.size());
        assertEquals(201, tail.get(0).get("sequence").asInt());
        assertEquals("stderr", tail.get(0).get("stream").asText());
        call(admin, get("/api/v1/analyses/" + taskId + "/events?after=-1"), Map.of(), 400);
        Map<String, Object> malformed = new HashMap<>(event);
        malformed.put("sequence", 0);
        runtime(device, endpoint, malformed, 400);
        malformed = new HashMap<>(event);
        malformed.put("data", java.util.Base64.getEncoder().encodeToString(new byte[4097]));
        runtime(device, endpoint, malformed, 400);
        malformed = new HashMap<>(event);
        malformed.put("message", "must-not-store");
        runtime(device, endpoint, malformed, 400);
        MockHttpSession stranger = memberSession(member(tenant()));
        call(stranger, get("/api/v1/analyses/" + taskId + "/events"), Map.of(), 404);
        JsonNode otherDevice = device(admin);
        runtime(otherDevice, endpoint, event, 404);
        grant(admin, docs.get("id").asText(), owner, 0, false);
        call(admin, get("/api/v1/analyses/" + taskId + "/events"), Map.of(), 404);
        assertFalse(runtime(device, endpoint, event, 200).get("valid").asBoolean());
        assertEquals(
                201,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_agent_output WHERE attempt_id=?",
                        Integer.class,
                        lease.get("attemptId").asText()));
        grant(admin, docs.get("id").asText(), owner, 0, true);
        JsonNode latest = call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200);
        call(
                admin,
                post("/api/v1/analyses/" + taskId + "/retry"),
                Map.of("revision", latest.get("revision").asInt()),
                200);
        assertFalse(runtime(device, endpoint, event, 200).get("valid").asBoolean());
        assertEquals(
                0,
                call(admin, get("/api/v1/analyses/" + taskId + "/events"), Map.of(), 200).size());
        // 历史尝试只允许同一任务，重试后旧日志仍可读；伪造尝试不能读取其他对象。
        assertEquals(
                200,
                call(
                                admin,
                                get(
                                        "/api/v1/analyses/"
                                                + taskId
                                                + "/events?attemptId="
                                                + lease.get("attemptId").asText()),
                                Map.of(),
                                200)
                        .size());
        call(
                admin,
                get(
                        "/api/v1/analyses/"
                                + taskId
                                + "/events?attemptId="
                                + java.util.UUID.randomUUID()),
                Map.of(),
                404);
        call(
                stranger,
                get(
                        "/api/v1/analyses/"
                                + taskId
                                + "/events?attemptId="
                                + lease.get("attemptId").asText()),
                Map.of(),
                404);
    }

    /**
     * 选定CLI随任务固定，幂等键不能换CLI，领取和重试不丢选择；非法值不落库。
     *
     * @throws Exception HTTP、持久化或租约断言失败
     */
    @Test
    void selectedCliSurvivesClaimAndRetry() throws Exception {
        MockHttpSession admin = login("admin");
        JsonNode code = source(admin, adminId()),
                docs = documents(admin, adminId()),
                device = device(admin);
        Map<String, Object> input = analysis(List.of(code, docs), device);
        input.put("agentId", "codex");
        JsonNode task = call(admin, post("/api/v1/analyses"), input, 201);
        String taskId = task.get("id").asText();
        assertEquals("codex", task.get("agentId").asText());
        runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "1"), 409);
        runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "2"), 409);
        runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "3"), 409);
        assertEquals(
                "QUEUED",
                call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200)
                        .get("state")
                        .asText());
        Map<String, Object> changed = new HashMap<>(input);
        changed.put("agentId", "claude");
        call(admin, post("/api/v1/analyses"), changed, 409);
        changed.put("requestId", id());
        changed.put("agentId", "opencode");
        call(admin, post("/api/v1/analyses"), changed, 400);
        changed.put("agentId", "shell-command");
        call(admin, post("/api/v1/analyses"), changed, 400);
        JsonNode lease = runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "4"), 200);
        assertEquals("codex", lease.get("agentId").asText());
        JsonNode active = call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200);
        JsonNode cancelled =
                call(
                        admin,
                        post("/api/v1/analyses/" + taskId + "/cancel"),
                        Map.of("revision", active.get("revision").asInt()),
                        200);
        JsonNode retry =
                call(
                        admin,
                        post("/api/v1/analyses/" + taskId + "/retry"),
                        Map.of("revision", cancelled.get("revision").asInt()),
                        200);
        assertEquals("codex", retry.get("agentId").asText());
        assertEquals(
                "codex",
                runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "4"), 200)
                        .get("agentId")
                        .asText());
        // 历史OpenCode任务保留可读记录，不能重试创建新版设备不支持的执行尝试。
        JsonNode current = call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200);
        JsonNode stopped =
                call(
                        admin,
                        post("/api/v1/analyses/" + taskId + "/cancel"),
                        Map.of("revision", current.get("revision").asInt()),
                        200);
        database.update("UPDATE c2k_analysis_spec SET agent_id='opencode' WHERE task_id=?", taskId);
        call(
                admin,
                post("/api/v1/analyses/" + taskId + "/retry"),
                Map.of("revision", stopped.get("revision").asInt()),
                400);
        assertEquals(
                "CANCELLED",
                call(admin, get("/api/v1/analyses/" + taskId), Map.of(), 200)
                        .get("state")
                        .asText());
    }

    /**
     * 日志超过旧8MiB及8192片边界仍可追加，并发重传幂等，成果预算保持独立。
     *
     * @throws Exception HTTP、数据库或并发断言失败
     */
    @Test
    void executionLogBudgetIsAtomicAndIndependent() throws Exception {
        MockHttpSession admin = login("admin");
        JsonNode code = source(admin, adminId()),
                docs = documents(admin, adminId()),
                device = device(admin);
        JsonNode task =
                call(admin, post("/api/v1/analyses"), analysis(List.of(code, docs), device), 201);
        String taskId = task.get("id").asText();
        JsonNode lease = runtime(device, "/runtime/v1/analyses/claim", Map.of("version", "4"), 200);
        String attempt = lease.get("attemptId").asText();
        // 仅测试造数将预算设到边界前，避免2048次HTTP请求；生产累计仍在Mapper事务完成。
        database.update(
                "UPDATE c2k_task_attempt SET execution_log_bytes=8388607 WHERE id=?", attempt);
        Map<String, Object> event = new HashMap<>();
        event.put("attemptId", attempt);
        event.put("leaseId", lease.get("leaseId").asText());
        event.put("fence", lease.get("fence").asInt());
        event.put("sequence", 1);
        event.put("stream", "stdout");
        event.put("data", "YQ==");
        String endpoint = "/runtime/v1/analyses/" + taskId + "/events";
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<JsonNode> one = pool.submit(() -> runtime(device, endpoint, event, 200));
            Future<JsonNode> two = pool.submit(() -> runtime(device, endpoint, event, 200));
            assertTrue(one.get(15, TimeUnit.SECONDS).get("valid").asBoolean());
            assertTrue(two.get(15, TimeUnit.SECONDS).get("valid").asBoolean());
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS));
        }
        assertEquals(
                8388608L,
                database.queryForObject(
                        "SELECT execution_log_bytes FROM c2k_task_attempt WHERE id=?",
                        Long.class,
                        attempt));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_agent_output WHERE attempt_id=?",
                        Integer.class,
                        attempt));
        event.put("sequence", 8193);
        runtime(device, endpoint, event, 200);
        assertEquals(
                8388609L,
                database.queryForObject(
                        "SELECT execution_log_bytes FROM c2k_task_attempt WHERE id=?",
                        Long.class,
                        attempt));
        assertEquals(
                0,
                database.queryForObject(
                        "SELECT archive_bytes FROM c2k_task_attempt WHERE id=?",
                        Integer.class,
                        attempt));
    }
}
