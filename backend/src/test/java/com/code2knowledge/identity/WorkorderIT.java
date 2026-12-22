package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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

/** 工单持久化集成测试；验证未完成草稿恢复、冲突防覆盖、身份/归属隔离及执行失败原子回滚。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class WorkorderIT {
    /** 真实安全链和控制器。 */
    @Autowired private MockMvc mvc;

    /** 仅合成请求编解码。 */
    @Autowired private ObjectMapper json;

    /** 仅测试断言SQL，不参与生产业务。 */
    @Autowired private JdbcTemplate database;

    /**
     * @return 合成管理员会话
     * @throws Exception 登录或响应断言失败
     */
    private MockHttpSession login() throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr("10.92.0.1");
                                                    return request;
                                                })
                                        .param("username", "admin")
                                        .param("password", "Test-Only-Password-2026"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    /**
     * @param session 当前合成身份
     * @param id 工单UUID
     * @param revision 当前版本
     * @param name 草稿名称
     * @param expected HTTP状态
     * @return 公开响应JSON
     * @throws Exception HTTP或JSON断言失败
     */
    private JsonNode save(
            MockHttpSession session, String id, int revision, String name, int expected)
            throws Exception {
        String content =
                mvc.perform(
                                put("/api/v1/workorders/" + id)
                                        .session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(
                                                json.writeValueAsString(
                                                        Map.of(
                                                                "revision",
                                                                revision,
                                                                "definition",
                                                                Map.of("name", name)))))
                        .andExpect(status().is(expected))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return json.readTree(content);
    }

    /**
     * 未完成草稿不会排队；持久化恢复、同输入重试、陈旧版本冲突和非法执行回滚均使用真实数据库验证。
     *
     * @throws Exception 任一断言失败
     */
    @Test
    void draftRecoveryConflictAndFailedExecution() throws Exception {
        MockHttpSession session = login();
        String id = UUID.randomUUID().toString();
        JsonNode first = save(session, id, 0, "采购到入库", 200);
        assertTrue(first.path("definition").path("product").asText().startsWith("system-"));
        assertTrue(first.path("definition").path("domain").asText().startsWith("workorder-"));
        assertEquals(0, first.get("revision").asInt());
        assertEquals("", first.get("currentTaskId").asText());
        assertEquals(0, first.get("executionIds").size());
        assertTrue(first.get("definition").get("documentsChoice").isNull());
        save(session, id, 0, "采购到入库", 200);
        save(session, id, 0, "采购到入库异常", 200);
        save(session, id, 0, "陈旧页面输入", 409);
        // 同时覆盖新工单和已保存草稿，执行校验失败不能留下新记录或覆盖手动保存的名称。
        String fresh = UUID.randomUUID().toString();
        for (String target : new String[] {fresh, id}) {
            mvc.perform(
                            post("/api/v1/workorders/" + target + "/execute")
                                    .session(session)
                                    .with(csrf())
                                    .contentType("application/json")
                                    .content(
                                            json.writeValueAsString(
                                                    Map.of(
                                                            "revision",
                                                            target.equals(id) ? 1 : 0,
                                                            "definition",
                                                            Map.of("name", "未手动保存")))))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/v1/workorders/" + fresh).session(session))
                .andExpect(status().isNotFound());
        String body =
                mvc.perform(get("/api/v1/workorders/" + id).session(session))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertEquals("采购到入库异常", json.readTree(body).get("definition").get("name").asText());
        mvc.perform(
                        post("/api/v1/workorders/" + id + "/execute")
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"revision\":1}"))
                .andExpect(status().isBadRequest());
        mvc.perform(
                        post("/api/v1/workorders/" + id + "/execute")
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{}"))
                .andExpect(status().isBadRequest());
        assertEquals(
                0,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_workorder_execution WHERE workorder_id=?",
                        Integer.class,
                        id));
        assertNull(
                database.queryForObject(
                        "SELECT current_task_id FROM c2k_workorder WHERE id=?", String.class, id));
        mvc.perform(get("/api/v1/workorders").session(session).param("keyword", "采购到入库异常"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].state").value("DRAFT"))
                .andExpect(jsonPath("$.total").value(1));
        for (String field : new String[] {"creator", "state", "systemId"}) {
            mvc.perform(get("/api/v1/workorders").session(session).param(field, "RUNNING"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.total").value(0));
        }
        mvc.perform(get("/api/v1/workorders").session(session).param("page", "0"))
                .andExpect(status().isBadRequest());
    }

    /**
     * 无登录、无CSRF、错误所有者和超长定义均不能读写；同UUID冲突不得暴露其他所有者信息。
     *
     * @throws Exception 请求或数据库断言失败
     */
    @Test
    void authenticationOwnershipAndBounds() throws Exception {
        MockHttpSession session = login();
        String id = UUID.randomUUID().toString();
        mvc.perform(get("/api/v1/workorders")).andExpect(status().isUnauthorized());
        mvc.perform(
                        put("/api/v1/workorders/" + id)
                                .session(session)
                                .contentType("application/json")
                                .content("{}"))
                .andExpect(status().isForbidden());
        save(session, id, 0, "x".repeat(121), 400);
        save(session, "not-uuid", 0, "无效标识", 400);
        mvc.perform(get("/api/v1/workorders/" + id).session(session))
                .andExpect(status().isNotFound());
        save(session, id, 0, "本人草稿", 200);
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
        String other = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'隔离成员',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
                other,
                "workorder-" + other);
        database.update(
                "UPDATE c2k_workorder SET owner_id=? WHERE id=? AND tenant_id=?",
                other,
                id,
                tenant);
        mvc.perform(get("/api/v1/workorders/" + id).session(session))
                .andExpect(status().isNotFound());
        save(session, id, 0, "不可覆盖", 404);
    }

    /**
     * 正向工单允许覆盖默认分支和明确路径；并发重复执行只创建一个可靠任务，持久化定义与任务关联不会分离。使用有界线程池并在finally释放。
     *
     * @throws Exception 建数、并发或接口断言失败
     */
    @Test
    void executeOnceWithBranchAndScope() throws Exception {
        MockHttpSession session = login();
        String id = UUID.randomUUID().toString(),
                source = UUID.randomUUID().toString(),
                system = UUID.randomUUID().toString(),
                device = UUID.randomUUID().toString();
        String
                owner =
                        database.queryForObject(
                                "SELECT id FROM c2k_account WHERE username='admin'", String.class),
                tenant =
                        database.queryForObject(
                                "SELECT tenant_id FROM c2k_account WHERE id=?",
                                String.class,
                                owner);
        database.update(
                "INSERT INTO c2k_system(id,tenant_id,name,description) VALUES(?,?,?,'')",
                system,
                tenant,
                "工单系统-" + system);
        database.update(
                "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) VALUES(?,?,?,'REPOSITORY',?,'main')",
                source,
                tenant,
                source,
                "https://example.invalid/" + source + ".git");
        database.update(
                "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                tenant,
                source,
                system);
        database.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at) SELECT ?,tenant_id,id,auth_version,'工单设备','test','test','1',?,now()+interval '1 hour' FROM c2k_account WHERE id=?",
                device,
                UUID.randomUUID().toString(),
                owner);
        String body =
                json.writeValueAsString(
                        Map.of(
                                "revision",
                                0,
                                "definition",
                                Map.of(
                                        "systemId",
                                        system,
                                        "name",
                                        "合成范围工单",
                                        "product",
                                        "商品中心",
                                        "domain",
                                        "item_master",
                                        "scope",
                                        "校验退款金额与取消分支",
                                        "documentsChoice",
                                        "NONE",
                                        "deviceId",
                                        device,
                                        "sources",
                                        java.util.List.of(
                                                Map.of(
                                                        "sourceId",
                                                        source,
                                                        "revision",
                                                        0,
                                                        "alias",
                                                        "商品仓库",
                                                        "branch",
                                                        "feature/refund",
                                                        "paths",
                                                        java.util.List.of("src/refund"))))));
        mvc.perform(
                        put("/api/v1/workorders/" + id)
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isOk())
                .andExpect(
                        jsonPath("$.definition.product")
                                .value(org.hamcrest.Matchers.startsWith("system-")))
                .andExpect(
                        jsonPath("$.definition.sources[0].alias")
                                .value(org.hamcrest.Matchers.startsWith("source-")));
        // 模拟升级前已保存的非法内部标识：不要求用户重建或重新保存，执行时也必须修复。
        database.update(
                "UPDATE c2k_workorder SET definition=?::jsonb WHERE id=?",
                json.readTree(body).path("definition").toString(),
                id);
        java.util.concurrent.ExecutorService pool =
                java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<String> execute =
                    () ->
                            json.readTree(
                                            mvc.perform(
                                                            post("/api/v1/workorders/"
                                                                            + id
                                                                            + "/execute")
                                                                    .session(session)
                                                                    .with(csrf())
                                                                    .contentType("application/json")
                                                                    .content("{\"revision\":0}"))
                                                    .andExpect(status().isOk())
                                                    .andReturn()
                                                    .getResponse()
                                                    .getContentAsString())
                                    .get("id")
                                    .asText();
            java.util.List<java.util.concurrent.Future<String>> results =
                    pool.invokeAll(java.util.Arrays.asList(execute, execute));
            String task = results.get(0).get();
            assertEquals(task, results.get(1).get());
            JsonNode execution =
                    json.readTree(
                            mvc.perform(get("/api/v1/analyses/" + task).session(session))
                                    .andExpect(status().isOk())
                                    .andReturn()
                                    .getResponse()
                                    .getContentAsString());
            assertTrue(execution.path("product").asText().matches("[a-z0-9]+(?:-[a-z0-9]+)*"));
            assertTrue(execution.path("domain").asText().matches("[a-z0-9]+(?:-[a-z0-9]+)*"));
            assertTrue(
                    execution.path("sources").get(0).path("alias").asText().startsWith("source-"));
            assertEquals(
                    "feature/refund", execution.path("sources").get(0).path("branch").asText());
            assertEquals(
                    "src/refund", execution.path("sources").get(0).path("paths").get(0).asText());
            assertEquals(
                    1,
                    database.queryForObject(
                            "SELECT count(*) FROM c2k_workorder_execution WHERE workorder_id=?",
                            Integer.class,
                            id));
            // 在途租约引用必须同时保护工单与来源，不能通过管理删除抢占执行生命周期。
            mvc.perform(
                            delete("/api/v1/workorders/" + id)
                                    .param("revision", "1")
                                    .session(session)
                                    .with(csrf()))
                    .andExpect(status().isConflict());
            mvc.perform(
                            delete("/api/v1/sources/" + source)
                                    .param("revision", "0")
                                    .session(session)
                                    .with(csrf()))
                    .andExpect(status().isConflict());
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(5, java.util.concurrent.TimeUnit.SECONDS));
        }
    }
}
