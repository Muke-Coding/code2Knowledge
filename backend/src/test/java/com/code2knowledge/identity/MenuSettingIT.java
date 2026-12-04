package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** 菜单目录配置与真实会话导航同源验证；使用真实PostgreSQL和版本控制，不依赖前端硬编码顺序。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class MenuSettingIT {
    /** 真实HTTP与安全链。 */
    @Autowired private MockMvc mvc;

    /** 合成JSON读写，不记录登录密码。 */
    @Autowired private ObjectMapper json;

    /**
     * @return 管理员会话
     * @throws Exception 登录失败时终止验证
     */
    private MockHttpSession login() throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr("10.31.0.1");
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
     * @param session 管理员会话
     * @return 目录配置数组
     * @throws Exception 响应非法时失败
     */
    private JsonNode groups(MockHttpSession session) throws Exception {
        return json.readTree(
                mvc.perform(get("/api/v1/menu-groups").session(session))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    /**
     * @param session 管理员会话
     * @param group 固定目录
     * @param source 原配置
     * @param order 新排序
     * @throws Exception 保存失败时抛出
     */
    private void saveGroup(MockHttpSession session, String group, JsonNode source, int order)
            throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("title", source.get("title").asText());
        body.put("sortOrder", order);
        body.put("visible", source.get("visible").asBoolean());
        body.put("revision", source.get("revision").asInt());
        mvc.perform(
                        put("/api/v1/menu-groups/" + group)
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content(json.writeValueAsString(body)))
                .andExpect(status().isOk());
    }

    /**
     * @throws Exception 目录重排后真实导航未同步、兼容页面未隐藏或目录元数据不一致时失败
     */
    @Test
    void directoryOrderDrivesSessionNavigationAndLegacyPagesStayMerged() throws Exception {
        MockHttpSession admin = login();
        JsonNode before = groups(admin);
        JsonNode runtime = null, enterprise = null;
        for (JsonNode row : before) {
            if ("runtime".equals(row.get("group").asText())) runtime = row;
            if ("enterprise".equals(row.get("group").asText())) enterprise = row;
        }
        if (runtime == null || enterprise == null) throw new AssertionError("固定目录缺失");
        int originalRuntime = runtime.get("sortOrder").asInt(),
                originalEnterprise = enterprise.get("sortOrder").asInt();
        try {
            saveGroup(admin, "runtime", runtime, 9);
            JsonNode changed = groups(admin);
            enterprise = null;
            for (JsonNode row : changed)
                if ("enterprise".equals(row.get("group").asText())) enterprise = row;
            if (enterprise == null) throw new AssertionError("系统设置目录缺失");
            saveGroup(admin, "enterprise", enterprise, 0);
            JsonNode session =
                    json.readTree(
                            mvc.perform(get("/api/v1/auth/session").session(admin))
                                    .andExpect(status().isOk())
                                    .andReturn()
                                    .getResponse()
                                    .getContentAsString());
            List<String> visibleGroups = new ArrayList<>();
            boolean legacyVisible = false;
            for (JsonNode item : session.get("navigation")) {
                if (item.get("visible").asBoolean()
                        && !visibleGroups.contains(item.get("groupTitle").asText()))
                    visibleGroups.add(item.get("groupTitle").asText());
                if (List.of("/candidates", "/analyses", "/tasks")
                                .contains(item.get("path").asText())
                        && item.get("visible").asBoolean()) legacyVisible = true;
            }
            assertEquals("系统设置", visibleGroups.get(0));
            assertEquals("工作台", visibleGroups.get(visibleGroups.size() - 1));
            assertFalse(legacyVisible);
            JsonNode menus =
                    json.readTree(
                            mvc.perform(get("/api/v1/menus").session(admin))
                                    .andExpect(status().isOk())
                                    .andReturn()
                                    .getResponse()
                                    .getContentAsString());
            for (JsonNode menu : menus)
                if ("resources".equals(menu.get("group").asText()))
                    assertEquals("资源管理", menu.get("groupTitle").asText());
        } finally {
            JsonNode restore = groups(admin);
            for (JsonNode row : restore) {
                String group = row.get("group").asText();
                if ("runtime".equals(group)) saveGroup(admin, group, row, originalRuntime);
                if ("enterprise".equals(group)) saveGroup(admin, group, row, originalEnterprise);
            }
        }
    }
}
