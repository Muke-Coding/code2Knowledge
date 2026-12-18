package com.code2knowledge.automation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.incremental.service.IncrementalService;
import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

/** 真 PostgreSQL 与安全链验证策略、推送去重及调度阶段，仅替代增量引擎以模拟异步设备返回；测试事务结束自动回滚。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
@Transactional
class UpdatePolicyIT {
    /** 真实 CSRF、权限与路由。 */
    @Autowired private MockMvc mvc;

    /** 测试建数和检查内部调度意图。 */
    @Autowired private JdbcTemplate db;

    /** 接口 JSON 编解码。 */
    @Autowired private ObjectMapper json;

    /** 手动推进调度，无需等待墙上时钟。 */
    @Autowired private UpdateDispatcher dispatcher;

    /** 模拟设备异步完成检查。 */
    @MockitoBean private IncrementalService incremental;

    /**
     * @param system 合成系统 @param token 合成推送令牌 @param branch 目标分支 @param expected HTTP 状态 @throws
     *     Exception 请求被错误处理
     */
    private void push(String system, String token, String branch, int expected) throws Exception {
        mvc.perform(
                        post("/api/v1/hooks/gitlab/" + system)
                                .header("X-Gitlab-Token", token)
                                .header("X-Gitlab-Event", "Push Hook")
                                .contentType("application/json")
                                .content(
                                        json.writeValueAsString(
                                                Map.of(
                                                        "ref",
                                                        "refs/heads/" + branch,
                                                        "after",
                                                        "a".repeat(40),
                                                        "project",
                                                        Map.of(
                                                                "git_http_url",
                                                                "https://git.example.org/team/demo.git"),
                                                        "commits",
                                                        List.of(Map.of("message", "不入库"))))))
                .andExpect(status().is(expected));
    }

    /**
     * @param system 合成系统；只推进该策略重试时钟
     */
    private void advance(String system) {
        db.update("UPDATE c2k_update_policy SET retry_at=now() WHERE system_id=?", system);
        dispatcher.tick();
    }

    /**
     * @throws Exception 管理员显式配置后，只有对应系统和分支能进入队列；重复推送不会重复执行，改配后旧令牌失效。
     */
    @Test
    void webhookAndTimerRespectPolicy() throws Exception {
        MockHttpSession admin =
                (MockHttpSession)
                        mvc.perform(
                                        post("/api/v1/auth/login")
                                                .with(csrf())
                                                .param("username", "admin")
                                                .param("password", "Test-Only-Password-2026"))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getRequest()
                                .getSession(false);
        String system =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/systems")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(
                                                                json.writeValueAsString(
                                                                        Map.of(
                                                                                "name",
                                                                                "自动更新"
                                                                                        + UUID
                                                                                                .randomUUID()))))
                                        .andExpect(status().isCreated())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .path("id")
                        .asText();
        String path = "/api/v1/knowledge/update-policy/" + system;
        String device = UUID.randomUUID().toString(),
                repo = UUID.randomUUID().toString(),
                token = UUID.randomUUID().toString();
        db.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at,last_seen,agent_inventory) SELECT ?,tenant_id,id,auth_version,'合成设备','test','test','1',?,now()+interval '1 hour',now(),? FROM c2k_account WHERE username='admin'",
                device,
                GitlabSignalService.digest(device),
                "[{\"id\":\"codex\",\"state\":\"FOUND\"}]");
        db.update(
                "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) SELECT ?,tenant_id,'测试仓库','REPOSITORY','https://git.example.org/team/demo','master' FROM c2k_system WHERE id=?",
                repo,
                system);
        db.update(
                "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) SELECT tenant_id,?,id FROM c2k_system WHERE id=?",
                repo,
                system);
        mvc.perform(get(path).session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trigger").value("MANUAL"));
        push(system, token, "master", 401);
        Map<String, Object> settings =
                new HashMap<>(
                        Map.of(
                                "revision",
                                0,
                                "trigger",
                                "WEBHOOK",
                                "action",
                                "RUN",
                                "agentId",
                                "codex",
                                "deviceId",
                                device,
                                "secret",
                                token));
        mvc.perform(
                        put(path)
                                .session(admin)
                                .contentType("application/json")
                                .content(json.writeValueAsString(settings)))
                .andExpect(status().isForbidden());
        mvc.perform(
                        put(path)
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(json.writeValueAsString(settings)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(1))
                .andExpect(jsonPath("$.secret").doesNotExist())
                .andExpect(jsonPath("$.secretDigest").doesNotExist());
        push(system, "wrong", "master", 401);
        push(system, token, "feature", 204);
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_update_signal WHERE system_id=?",
                        Integer.class,
                        system));
        push(system, token, "master", 204);
        push(system, token, "master", 204);
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_update_signal WHERE system_id=?",
                        Integer.class,
                        system));
        db.update("UPDATE c2k_update_policy SET next_at=now() WHERE system_id=?", system);
        db.update("UPDATE c2k_device SET last_seen=now()-interval '10 minutes' WHERE id=?", device);
        advance(system);
        verifyNoInteractions(incremental);
        db.update("UPDATE c2k_device SET last_seen=clock_timestamp() WHERE id=?", device);
        String pack = UUID.randomUUID().toString(), origin = UUID.randomUUID().toString();
        Map<String, Object> item =
                new HashMap<>(
                        Map.of("packageId", pack, "originReleaseId", origin, "state", "UNCHECKED"));
        when(incremental.status(anyString())).thenReturn(List.of(item));
        advance(system);
        verify(incremental, never()).run(any(), any(), any(), any(), any(), any());
        settings.put("revision", 1);
        settings.put("trigger", "DAILY");
        settings.put("time", "02:00");
        settings.remove("secret");
        mvc.perform(
                        put(path)
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(json.writeValueAsString(settings)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.configured").value(false));
        push(system, token, "master", 401);
        db.update("UPDATE c2k_update_policy SET next_at=now() WHERE system_id=?", system);
        advance(system);
        verify(incremental)
                .run(anyString(), eq(pack), eq(device), eq("codex"), eq("CHECK"), anyString());
        item.put("state", "CHANGED");
        advance(system);
        advance(system);
        verify(incremental, times(1))
                .run(anyString(), eq(pack), eq(device), eq("codex"), eq("UPDATE"), anyString());
        assertTrue(
                Boolean.TRUE.equals(
                        db.queryForObject(
                                "SELECT next_at>now() AND (next_at AT TIME ZONE 'Asia/Shanghai')::time='02:00'::time FROM c2k_update_policy WHERE system_id=?",
                                Boolean.class,
                                system)));
        db.update(
                "UPDATE c2k_update_policy SET next_at=now(),owner_version=owner_version+1 WHERE system_id=?",
                system);
        advance(system);
        assertTrue(
                Boolean.TRUE.equals(
                        db.queryForObject(
                                "SELECT suspended FROM c2k_update_policy WHERE system_id=?",
                                Boolean.class,
                                system)));
    }
}
