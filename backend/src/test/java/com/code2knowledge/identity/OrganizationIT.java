package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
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

/** 受控菜单集成验收；真实数据库、安全链和并发更新，不调用模型或读取本机配置。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class OrganizationIT {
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
                                                            "10.79.0." + ADDRESS.incrementAndGet());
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
        org.springframework.test.web.servlet.MvcResult result =
                mvc.perform(
                                request.session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(value)))
                        .andReturn();
        if (result.getResponse().getStatus() != expected && result.getResolvedException() != null)
            throw result.getResolvedException();
        assertEquals(expected, result.getResponse().getStatus());
        String content = result.getResponse().getContentAsString();
        return content.isEmpty() ? json.nullNode() : json.readTree(content);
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
     * @throws Exception 验证菜单隐藏不撤接口权限、固定页面白名单、防丢管理入口及版本冲突
     */
    @Test
    void controlledMenus() throws Exception {
        MockHttpSession admin = login("admin");
        JsonNode menus = call(admin, get("/api/v1/menus"), Map.of(), 200);
        assertTrue(menus.isArray());
        assertFalse(menus.toString().contains("/departments"));
        JsonNode previous = null;
        for (JsonNode row : menus) if (row.get("path").asText().equals("/systems")) previous = row;
        Map<String, Object> input =
                new HashMap<>(
                        Map.of(
                                "title",
                                "业务系统",
                                "group",
                                "knowledge",
                                "sortOrder",
                                5,
                                "visible",
                                false,
                                "revision",
                                previous.get("revision").asInt()));
        JsonNode updated = call(admin, put("/api/v1/menus/systems"), input, 200);
        call(admin, get("/api/v1/systems"), Map.of(), 200);
        JsonNode session = call(admin, get("/api/v1/auth/session"), Map.of(), 200);
        boolean hidden = false;
        for (JsonNode nav : session.get("navigation"))
            if (nav.get("path").asText().equals("/systems"))
                hidden = !nav.get("visible").asBoolean();
        assertTrue(hidden);
        call(admin, put("/api/v1/menus/systems"), input, 409);
        call(admin, put("/api/v1/menus/evil"), input, 404);
        input.put("revision", 0);
        call(admin, put("/api/v1/menus/menus"), input, 409);
        input.put("revision", updated.get("revision").asInt());
        input.put("visible", true);
        input.put("title", "系统目录");
        input.put("sortOrder", 0);
        call(admin, put("/api/v1/menus/systems"), input, 200);
        String member = member(tenant());
        call(memberSession(member), get("/api/v1/menus"), Map.of(), 403);
    }
}
