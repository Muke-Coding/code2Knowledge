package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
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

/** Mainbot与真实工单调度的跨域验收；合成设备代替模型提出参数，验证人工确认、重放幂等、执行与取消，不冒充真实模型质量。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class MainbotFlowIT {
    /** 真实安全链与控制器。 */
    @Autowired private MockMvc mvc;

    /** 仅测试编解码，不记录私有设备凭证。 */
    @Autowired private ObjectMapper json;

    /** 仅测试构造资源及断言。 */
    @Autowired private JdbcTemplate database;

    /**
     * @return 本次管理员会话
     * @throws Exception 安全链断言失败
     */
    private MockHttpSession login() throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr("10.231.0.1");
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
     * @param session 浏览器身份
     * @param path 已固定的业务路径
     * @param body 合成输入
     * @return 成功JSON
     * @throws Exception HTTP或JSON断言失败
     */
    private JsonNode browser(MockHttpSession session, String path, Object body) throws Exception {
        return json.readTree(
                mvc.perform(
                                post(path)
                                        .session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(body)))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    /**
     * @param token 合成设备令牌，仅测试进程持有
     * @param path 固定设备路径
     * @param body 合成输入
     * @return 成功JSON
     * @throws Exception HTTP或JSON断言失败
     */
    private JsonNode device(String token, String path, Object body) throws Exception {
        return json.readTree(
                mvc.perform(
                                post(path)
                                        .header("Authorization", "Bearer " + token)
                                        .header("X-C2K-Mainbot-Version", "2")
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(body)))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    /**
     * @param session 本人浏览器身份
     * @param id 会话UUID
     * @param token 设备凭证
     * @return 已领取轮次
     * @throws Exception 入队和领取断言失败
     */
    private JsonNode turn(MockHttpSession session, String id, String token) throws Exception {
        browser(
                session,
                "/api/v1/mainbot/sessions/" + id + "/messages",
                Map.of("id", UUID.randomUUID().toString(), "content", "继续执行当前计划"));
        JsonNode lease = device(token, "/runtime/v1/mainbot/claim", Map.of());
        assertTrue(lease.path("available").asBoolean());
        assertEquals(id, lease.path("sessionId").asText());
        return lease;
    }

    /**
     * @param token 设备令牌
     * @param lease 当前租约
     * @param name 固定写工具
     * @param args 精确参数
     * @return 待确认动作UUID
     * @throws Exception 工具或完成断言失败
     */
    private String propose(String token, JsonNode lease, String name, Object args)
            throws Exception {
        String action = UUID.randomUUID().toString();
        String prefix = "/runtime/v1/mainbot/turns/" + lease.path("turnId").asText();
        Map<String, Object> input =
                Map.of(
                        "claimToken",
                        lease.path("claimToken").asText(),
                        "id",
                        action,
                        "name",
                        name,
                        "arguments",
                        args);
        JsonNode first = device(token, prefix + "/tools", input);
        assertTrue(first.path("ok").asBoolean(), first.path("error").asText());
        assertEquals(action, first.path("data").path("actionId").asText());
        assertEquals(first, device(token, prefix + "/tools", input));
        device(
                token,
                prefix + "/complete",
                Map.of(
                        "claimToken",
                        lease.path("claimToken").asText(),
                        "state",
                        "IDLE",
                        "error",
                        ""));
        return action;
    }

    /**
     * 两个规划草稿只在确认后落库；重复确认不重复创建或派发，后续取消也通过确认并调用原业务服务。
     *
     * @throws Exception 接口、租约或数据库断言失败
     */
    @Test
    void planningConfirmationStartAndCancelUseRealBusinessServices() throws Exception {
        MockHttpSession session = login();
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
        String system = UUID.randomUUID().toString(), source = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_system(id,tenant_id,name,description) VALUES(?,?,?,'')",
                system,
                tenant,
                "Mainbot合成系统-" + system);
        database.update(
                "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) VALUES(?,?,?,'REPOSITORY',?,'main')",
                source,
                tenant,
                "Mainbot合成仓库-" + source,
                "https://example.invalid/repository.git");
        database.update(
                "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                tenant,
                source,
                system);
        JsonNode pairing =
                json.readTree(
                        mvc.perform(post("/api/v1/devices/pairings").session(session).with(csrf()))
                                .andExpect(status().isCreated())
                                .andReturn()
                                .getResponse()
                                .getContentAsString());
        JsonNode paired =
                json.readTree(
                        mvc.perform(
                                        post("/runtime/v1/pair")
                                                .contentType("application/json")
                                                .content(
                                                        json.writeValueAsString(
                                                                Map.of(
                                                                        "code",
                                                                        pairing.path("code")
                                                                                .asText(),
                                                                        "name",
                                                                        "Mainbot合成设备",
                                                                        "os",
                                                                        "darwin",
                                                                        "arch",
                                                                        "arm64",
                                                                        "version",
                                                                        "1"))))
                                .andExpect(status().isCreated())
                                .andReturn()
                                .getResponse()
                                .getContentAsString());
        String token = paired.path("token").asText(), deviceId = paired.path("id").asText();
        device(token, "/runtime/v1/heartbeat", Map.of());
        device(
                token,
                "/runtime/v1/inventory",
                Map.of(
                        "agents",
                        List.of(
                                Map.of("id", "codex", "state", "FOUND", "version", "1.0.0"),
                                Map.of("id", "claude", "state", "NOT_FOUND", "version", ""),
                                Map.of("id", "opencode", "state", "NOT_FOUND", "version", ""),
                                Map.of("id", "codebuddy", "state", "NOT_FOUND", "version", ""))));
        String id = UUID.randomUUID().toString();
        browser(
                session,
                "/api/v1/mainbot/sessions",
                Map.of(
                        "id",
                        id,
                        "title",
                        "合成跨域验收",
                        "systemId",
                        system,
                        "deviceId",
                        deviceId,
                        "agentId",
                        "codex"));
        List<Object> definitions = new ArrayList<>();
        for (String domain : List.of("order", "payment"))
            definitions.add(
                    Map.of(
                            "name",
                            "Mainbot合成-" + domain,
                            "systemId",
                            system,
                            "product",
                            "fixture",
                            "domain",
                            domain,
                            "scope",
                            "核对" + domain + "主流程及异常",
                            "documentsChoice",
                            "NONE",
                            "deviceId",
                            deviceId,
                            "agentId",
                            "codex",
                            "sources",
                            List.of(
                                    Map.of(
                                            "sourceId",
                                            source,
                                            "revision",
                                            0,
                                            "alias",
                                            "business-core",
                                            "branch",
                                            "main",
                                            "paths",
                                            List.of()))));
        String action =
                propose(
                        token,
                        turn(session, id, token),
                        "create_workorders",
                        Map.of("workorders", definitions));
        assertEquals(
                0,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_workorder WHERE definition->>'systemId'=?",
                        Integer.class,
                        system));
        String confirm = "/api/v1/mainbot/sessions/" + id + "/actions/" + action + "/confirm";
        JsonNode confirmed = browser(session, confirm, Map.of());
        assertEquals(confirmed, browser(session, confirm, Map.of()));
        assertEquals(
                2,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_workorder WHERE definition->>'systemId'=?",
                        Integer.class,
                        system));
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_mainbot_action WHERE id=? AND status='SUCCEEDED'",
                        Integer.class,
                        action));
        String workorder =
                database.queryForObject(
                        "SELECT id FROM c2k_workorder WHERE definition->>'systemId'=? ORDER BY id LIMIT 1",
                        String.class,
                        system);
        String start =
                propose(
                        token,
                        turn(session, id, token),
                        "start_workorder",
                        Map.of("workorderId", workorder, "revision", 0));
        String startPath = "/api/v1/mainbot/sessions/" + id + "/actions/" + start + "/confirm";
        browser(session, startPath, Map.of());
        browser(session, startPath, Map.of());
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_workorder_execution WHERE workorder_id=?",
                        Integer.class,
                        workorder));
        String task =
                database.queryForObject(
                        "SELECT current_task_id FROM c2k_workorder WHERE id=?",
                        String.class,
                        workorder);
        // 模拟正式执行已经运行：Mainbot仍必须能领取状态/取消意图，不能等到逆向结束。
        database.update(
                "UPDATE c2k_task_attempt SET state='RUNNING',lease_id=?,lease_until=clock_timestamp()+interval '60 seconds' WHERE task_id=?",
                UUID.randomUUID().toString(),
                task);
        int revision =
                database.queryForObject(
                        "SELECT revision FROM c2k_task WHERE id=?", Integer.class, task);
        String cancel =
                propose(
                        token,
                        turn(session, id, token),
                        "cancel_execution",
                        Map.of("taskId", task, "revision", revision));
        browser(
                session,
                "/api/v1/mainbot/sessions/" + id + "/actions/" + cancel + "/confirm",
                Map.of());
        String state =
                database.queryForObject(
                        "SELECT a.state FROM c2k_task t JOIN c2k_task_attempt a ON a.task_id=t.id AND a.number=t.attempt_number WHERE t.id=?",
                        String.class,
                        task);
        assertTrue(List.of("CANCELLED", "CANCEL_REQUESTED").contains(state), state);
    }
}
