package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** 500+来源目录和元数据批量登记；真实DB接口核验幂等、分页、整批回滚和身份，绝不代表500仓库模型吞吐。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class SourceImportIT {
    /** 真实安全链和HTTP控制器。 */
    @Autowired private MockMvc mvc;

    /** 合成JSON，不包含真实凭证。 */
    @Autowired private ObjectMapper json;

    /** 测试专用建数与计数，不进入生产SQL。 */
    @Autowired private JdbcTemplate database;

    /**
     * @param username 合成登录名
     * @return 当前会话
     * @throws Exception 登录断言失败
     */
    private MockHttpSession login(String username) throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .param("username", username)
                                        .param("password", "Test-Only-Password-2026"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    /**
     * @param tag 本测试自然键前缀
     * @param index 行序号
     * @param system 同企业系统UUID
     * @return 完整元数据，不含代码或凭证
     */
    private Map<String, Object> item(String tag, int index, String system) {
        return Map.of(
                "name",
                tag + "-" + index,
                "kind",
                "REPOSITORY",
                "locator",
                "https://example.invalid/" + tag + "/" + index + ".git",
                "branch",
                "main",
                "enabled",
                true,
                "revision",
                0,
                "systemIds",
                List.of(system));
    }

    /**
     * @param session 当前会话
     * @param items 本次批量元数据
     * @param expected 预期HTTP状态
     * @return 响应JSON
     * @throws Exception 断言失败
     */
    private JsonNode submit(MockHttpSession session, List<Map<String, Object>> items, int expected)
            throws Exception {
        return json.readTree(
                mvc.perform(
                                post("/api/v1/sources/import")
                                        .session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(items)))
                        .andExpect(status().is(expected))
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    /**
     * 500条原子导入和第501条分页、重复复用、冲突回滚、CSRF与普通成员拒绝均走真实接口。
     *
     * @throws Exception HTTP/数据库断言失败
     */
    @Test
    void bulkDirectoryIdempotencyAndAtomicFailure() throws Exception {
        MockHttpSession admin = login("admin");
        String
                tenant =
                        database.queryForObject(
                                "SELECT tenant_id FROM c2k_account WHERE username='admin'",
                                String.class),
                system = UUID.randomUUID().toString(),
                tag = "bulk-" + UUID.randomUUID();
        database.update(
                "INSERT INTO c2k_system(id,tenant_id,name) VALUES(?,?,?)", system, tenant, tag);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int index = 0; index < 500; index++) rows.add(item(tag, index, system));
        JsonNode first = submit(admin, rows, 200);
        assertEquals(500, first.path("createdCount").asInt());
        assertEquals(500, first.path("sourceIds").size());
        JsonNode second = submit(admin, rows, 200);
        assertEquals(500, second.path("reusedCount").asInt());
        assertEquals(first.path("sourceIds"), second.path("sourceIds"));
        submit(admin, List.of(item(tag, 500, system)), 200);
        JsonNode page =
                json.readTree(
                        mvc.perform(
                                        get("/api/v1/sources")
                                                .session(admin)
                                                .param("keyword", tag)
                                                .param("page", "26"))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getResponse()
                                .getContentAsString());
        assertEquals(501, page.path("total").asInt());
        assertEquals(1, page.path("items").size());
        Map<String, Object> conflict = new HashMap<>(rows.get(0));
        conflict.put("name", "不允许静默覆盖已有配置");
        submit(admin, List.of(item(tag, 501, system), conflict), 409);
        assertEquals(
                501,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_source WHERE tenant_id=? AND name LIKE ?",
                        Integer.class,
                        tenant,
                        tag + "%"));
        List<Map<String, Object>> oversized = new ArrayList<>(rows);
        oversized.add(item(tag, 501, system));
        submit(admin, oversized, 400);
        mvc.perform(
                        post("/api/v1/sources/import")
                                .session(admin)
                                .contentType("application/json")
                                .content("[]"))
                .andExpect(status().isForbidden());
        mvc.perform(
                        post("/api/v1/sources/import")
                                .with(csrf())
                                .contentType("application/json")
                                .content("[]"))
                .andExpect(status().isUnauthorized());
        String member = UUID.randomUUID().toString(), username = "bulk-reader-" + member;
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'无创建资格',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
                member,
                username);
        submit(login(username), List.of(item(tag, 501, system)), 403);
    }
}
