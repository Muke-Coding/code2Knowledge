package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** 真实PostgreSQL私有设备验收；只用合成身份与短时码，覆盖重放、所有权和事务并发，不执行仓库代码。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class RuntimeIT {
    /** 合成功能请求独立直连地址，避免不同测试共享限速额度；限速本身另有专用测试。 */
    private static final java.util.concurrent.atomic.AtomicInteger ADDRESS =
            new java.util.concurrent.atomic.AtomicInteger();

    /** 真实HTTP安全和控制器入口。 */
    @Autowired private MockMvc mvc;

    /** 测试JSON解析，禁止记录配对码/设备凭证。 */
    @Autowired private ObjectMapper json;

    /** 仅测试建数与数据库时间模拟，不进入生产SQL实现。 */
    @Autowired private JdbcTemplate database;

    /**
     * 登录已引导管理员。
     *
     * @return 已认证会话，不为空
     * @throws Exception HTTP断言失败时抛出
     */
    private MockHttpSession admin() throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.96.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .with(csrf())
                                        .param("username", "admin")
                                        .param("password", "Test-Only-Password-2026"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    /**
     * 创建本次合成普通成员，不共享既有成员身份。
     *
     * @param admin 有效管理员会话，不为空
     * @return 新普通成员会话，不为空
     * @throws Exception HTTP断言失败时抛出
     */
    private MockHttpSession member(MockHttpSession admin) throws Exception {
        String username = "r" + UUID.randomUUID().toString().replace("-", "");
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
        String initialRole = UUID.randomUUID().toString();
        database.update(
                "INSERT INTO c2k_role(id,tenant_id,name,description,built_in) VALUES(?,?,?,'合成空动作',false)",
                initialRole,
                tenant,
                "设备初始角色" + initialRole);
        String memberId =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/members")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(
                                                                json.writeValueAsString(
                                                                        Map.of(
                                                                                "username",
                                                                                username,
                                                                                "displayName",
                                                                                "设备测试成员",
                                                                                "password",
                                                                                "Test-Only-Password-2026",
                                                                                "roleIds",
                                                                                List.of(
                                                                                        initialRole)))))
                                        .andExpect(status().isCreated())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .get("id")
                        .asText();
        String roleId =
                json.readTree(
                                mvc.perform(
                                                post("/api/v1/roles")
                                                        .session(admin)
                                                        .with(csrf())
                                                        .contentType("application/json")
                                                        .content(
                                                                json.writeValueAsString(
                                                                        Map.of(
                                                                                "name",
                                                                                "设备角色-" + username,
                                                                                "permissions",
                                                                                java.util.List.of(
                                                                                        "device.read",
                                                                                        "device.pair",
                                                                                        "device.revoke")))))
                                        .andExpect(status().isCreated())
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .get("id")
                        .asText();
        mvc.perform(
                        put("/api/v1/members/" + memberId + "/roles")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        json.writeValueAsString(
                                                Map.of(
                                                        "revision",
                                                        0,
                                                        "roleIds",
                                                        java.util.List.of(roleId)))))
                .andExpect(status().isNoContent());
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.96.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .with(csrf())
                                        .param("username", username)
                                        .param("password", "Test-Only-Password-2026"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    /**
     * @param session 创建者会话，不为空
     * @return 配对原码，仅测试内使用
     * @throws Exception 请求断言失败时抛出
     */
    private String code(MockHttpSession session) throws Exception {
        return json.readTree(
                        mvc.perform(post("/api/v1/devices/pairings").session(session).with(csrf()))
                                .andExpect(status().isCreated())
                                .andReturn()
                                .getResponse()
                                .getContentAsString())
                .get("code")
                .asText();
    }

    /**
     * @param code 合成配对原码，不为空
     * @return 兑换JSON，不记录
     * @throws Exception 序列化失败时抛出
     */
    private String payload(String code) throws Exception {
        return json.writeValueAsString(
                Map.of(
                        "code", code, "name", "合成设备", "os", "darwin", "arch", "arm64", "version",
                        "1"));
    }

    /**
     * 证明浏览器会话不能替代设备Bearer，配对单次/心跳真实更新/过期撤销均生效；摘要不回传。
     *
     * @throws Exception HTTP或数据库断言失败时抛出
     */
    @Test
    void pairingHeartbeatRevocationAndCredentialBoundary() throws Exception {
        MockHttpSession session = admin();
        mvc.perform(post("/api/v1/devices/pairings").session(session))
                .andExpect(status().isForbidden());
        mvc.perform(post("/runtime/v1/heartbeat").session(session))
                .andExpect(status().isUnauthorized());
        String body = payload(code(session));
        String result =
                mvc.perform(
                                post("/runtime/v1/pair")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.95.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(body))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String id = json.readTree(result).get("id").asText();
        String token = json.readTree(result).get("token").asText();
        String digest =
                database.queryForObject(
                        "SELECT token_hash FROM c2k_device WHERE id = ?", String.class, id);
        assertNotEquals(token, digest);
        assertEquals(64, digest.length());
        mvc.perform(
                        post("/runtime/v1/pair")
                                .with(
                                        request -> {
                                            request.setRemoteAddr(
                                                    "10.95.0." + ADDRESS.incrementAndGet());
                                            return request;
                                        })
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/runtime/v1/heartbeat").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(id));
        mvc.perform(get("/api/v1/devices").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
        String list =
                mvc.perform(get("/api/v1/devices").session(session))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(list.contains(token));
        assertFalse(list.contains(digest));
        assertFalse(list.contains("token"));
        database.update(
                "UPDATE c2k_device SET last_seen = current_timestamp - interval '31 seconds' WHERE id = ?",
                id);
        String offline =
                mvc.perform(get("/api/v1/devices").session(session))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertTrue(offline.contains("OFFLINE"));
        mvc.perform(delete("/api/v1/devices/" + id).session(session).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(delete("/api/v1/devices/" + id).session(session).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(post("/runtime/v1/heartbeat").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
        assertEquals(
                1,
                database.queryForObject(
                        "SELECT count(*) FROM c2k_audit WHERE event = 'runtime.revoked' AND target_id = ?",
                        Integer.class,
                        id));
    }

    /**
     * 同企业成员及管理员无法查看/撤销其他成员私有设备，跨企业目标同样404。
     *
     * @throws Exception HTTP或建数失败时抛出
     */
    @Test
    void privateOwnershipAndCrossTenant() throws Exception {
        MockHttpSession admin = admin();
        MockHttpSession owner = member(admin);
        String result =
                mvc.perform(
                                post("/runtime/v1/pair")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.95.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(payload(code(owner))))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String id = json.readTree(result).get("id").asText();
        String adminList =
                mvc.perform(get("/api/v1/devices").session(admin))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(adminList.contains(id));
        mvc.perform(delete("/api/v1/devices/" + id).session(admin).with(csrf()))
                .andExpect(status().isNotFound());
        MockHttpSession other = member(admin);
        mvc.perform(get("/api/v1/devices").session(other)).andExpect(content().json("[]"));
        mvc.perform(delete("/api/v1/devices/" + id).session(other).with(csrf()))
                .andExpect(status().isNotFound());
        String tenant = UUID.randomUUID().toString();
        String account = UUID.randomUUID().toString();
        String foreign = UUID.randomUUID().toString();
        database.update("INSERT INTO c2k_tenant(id,name) VALUES (?, '设备外企业')", tenant);
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role,enabled) VALUES (?,?,?,'外企业','unused','MEMBER',true)",
                account,
                tenant,
                account);
        database.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at) VALUES (?,?,?,0,'外企业设备','linux','x64','1',?,current_timestamp+interval '1 day')",
                foreign,
                tenant,
                account,
                UUID.randomUUID().toString());
        mvc.perform(delete("/api/v1/devices/" + foreign).session(admin).with(csrf()))
                .andExpect(status().isNotFound());
    }

    /**
     * 过期码、新码覆盖旧码、版本不支持、禁用再启用均不能恢复旧设备凭证。
     *
     * @throws Exception HTTP或数据库断言失败时抛出
     */
    @Test
    void expiryReplacementVersionAndDisabledOwner() throws Exception {
        MockHttpSession admin = admin();
        MockHttpSession member = member(admin);
        String old = code(member);
        String latest = code(member);
        mvc.perform(
                        post("/runtime/v1/pair")
                                .with(
                                        request -> {
                                            request.setRemoteAddr(
                                                    "10.95.0." + ADDRESS.incrementAndGet());
                                            return request;
                                        })
                                .contentType("application/json")
                                .content(payload(old)))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/runtime/v1/pair")
                                .with(
                                        request -> {
                                            request.setRemoteAddr(
                                                    "10.95.0." + ADDRESS.incrementAndGet());
                                            return request;
                                        })
                                .contentType("application/json")
                                .content(
                                        payload(latest)
                                                .replace(
                                                        "\"version\":\"1\"", "\"version\":\"99\"")))
                .andExpect(status().isConflict());
        String paired =
                mvc.perform(
                                post("/runtime/v1/pair")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.95.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(payload(latest)))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String token = json.readTree(paired).get("token").asText();
        String id =
                json.readTree(
                                mvc.perform(get("/api/v1/auth/session").session(member))
                                        .andReturn()
                                        .getResponse()
                                        .getContentAsString())
                        .get("id")
                        .asText();
        String pending = code(member);
        mvc.perform(
                        patch("/api/v1/members/" + id + "/status")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"enabled\":false}"))
                .andExpect(status().isNoContent());
        mvc.perform(post("/runtime/v1/heartbeat").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        patch("/api/v1/members/" + id + "/status")
                                .session(admin)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"enabled\":true}"))
                .andExpect(status().isNoContent());
        mvc.perform(post("/runtime/v1/heartbeat").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/runtime/v1/pair")
                                .with(
                                        request -> {
                                            request.setRemoteAddr(
                                                    "10.95.0." + ADDRESS.incrementAndGet());
                                            return request;
                                        })
                                .contentType("application/json")
                                .content(payload(pending)))
                .andExpect(status().isUnauthorized());
        String expired = code(admin);
        database.update(
                "UPDATE c2k_pairing SET expires_at = current_timestamp - interval '1 second' WHERE consumed = false");
        mvc.perform(
                        post("/runtime/v1/pair")
                                .with(
                                        request -> {
                                            request.setRemoteAddr(
                                                    "10.95.0." + ADDRESS.incrementAndGet());
                                            return request;
                                        })
                                .contentType("application/json")
                                .content(payload(expired)))
                .andExpect(status().isUnauthorized());
    }

    /**
     * 同一码的两个同时兑换只成功一次，另一个401；线程池结束释放，不以串行重放冒充并发。
     *
     * @throws Exception 并发执行或断言失败时抛出
     */
    @Test
    void concurrentRedemptionCreatesOneDevice() throws Exception {
        String body = payload(code(admin()));
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<Integer>> results = new ArrayList<>();
            for (int i = 0; i < 2; i++)
                results.add(
                        pool.submit(
                                () -> {
                                    ready.countDown();
                                    go.await();
                                    return mvc.perform(
                                                    post("/runtime/v1/pair")
                                                            .with(
                                                                    request -> {
                                                                        request.setRemoteAddr(
                                                                                "10.95.0."
                                                                                        + ADDRESS
                                                                                                .incrementAndGet());
                                                                        return request;
                                                                    })
                                                            .contentType("application/json")
                                                            .content(body))
                                            .andReturn()
                                            .getResponse()
                                            .getStatus();
                                }));
            assertTrue(ready.await(3, TimeUnit.SECONDS));
            go.countDown();
            List<Integer> statuses = new ArrayList<>();
            for (Future<Integer> result : results) statuses.add(result.get(10, TimeUnit.SECONDS));
            assertTrue(statuses.contains(201));
            assertTrue(statuses.contains(401));
        } finally {
            go.countDown();
            pool.shutdownNow();
        }
    }

    /**
     * 任意连接状态可删除，重复幂等且凭证不恢复；删除与撤销是独立动作，缺权限、无CSRF和非本人均拒绝。
     *
     * @throws Exception HTTP、数据库或权限断言失败时抛出
     */
    @Test
    void deviceDeletionOwnershipPermissionAndStates() throws Exception {
        MockHttpSession admin = admin();
        for (String state : List.of("OFFLINE", "ONLINE", "REVOKED")) {
            String paired =
                    mvc.perform(
                                    post("/runtime/v1/pair")
                                            .with(
                                                    request -> {
                                                        request.setRemoteAddr(
                                                                "10.95.0."
                                                                        + ADDRESS
                                                                                .incrementAndGet());
                                                        return request;
                                                    })
                                            .contentType("application/json")
                                            .content(payload(code(admin))))
                            .andExpect(status().isCreated())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            String id = json.readTree(paired).get("id").asText(),
                    token = json.readTree(paired).get("token").asText();
            if ("ONLINE".equals(state))
                mvc.perform(
                                post("/runtime/v1/heartbeat")
                                        .header("Authorization", "Bearer " + token))
                        .andExpect(status().isOk());
            if ("REVOKED".equals(state))
                mvc.perform(delete("/api/v1/devices/" + id).session(admin).with(csrf()))
                        .andExpect(status().isNoContent());
            mvc.perform(delete("/api/v1/devices/" + id + "/registration").session(admin))
                    .andExpect(status().isForbidden());
            for (int repeat = 0; repeat < 2; repeat++)
                mvc.perform(
                                delete("/api/v1/devices/" + id + "/registration")
                                        .session(admin)
                                        .with(csrf()))
                        .andExpect(status().isNoContent());
            assertEquals(
                    Boolean.TRUE,
                    database.queryForObject(
                            "SELECT deleted AND revoked FROM c2k_device WHERE id=?",
                            Boolean.class,
                            id));
            assertFalse(
                    mvc.perform(get("/api/v1/devices").session(admin))
                            .andReturn()
                            .getResponse()
                            .getContentAsString()
                            .contains(id));
            mvc.perform(post("/runtime/v1/heartbeat").header("Authorization", "Bearer " + token))
                    .andExpect(status().isUnauthorized());
            mvc.perform(
                            post("/runtime/v1/tasks/claim")
                                    .header("Authorization", "Bearer " + token)
                                    .contentType("application/json")
                                    .content("{\"version\":\"1\"}"))
                    .andExpect(status().isUnauthorized());
            mvc.perform(delete("/api/v1/devices/" + id).session(admin).with(csrf()))
                    .andExpect(status().isNotFound());
            assertEquals(
                    1,
                    database.queryForObject(
                            "SELECT count(*) FROM c2k_audit WHERE event='runtime.deleted' AND target_id=?",
                            Integer.class,
                            id));
        }
        MockHttpSession owner = member(admin), other = member(admin);
        String paired =
                mvc.perform(
                                post("/runtime/v1/pair")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.95.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(payload(code(owner))))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String id = json.readTree(paired).get("id").asText();
        mvc.perform(delete("/api/v1/devices/" + id + "/registration").session(owner).with(csrf()))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/v1/devices/" + id + "/registration").session(admin).with(csrf()))
                .andExpect(status().isNotFound());
        for (MockHttpSession actor : List.of(owner, other)) {
            String memberId =
                    json.readTree(
                                    mvc.perform(get("/api/v1/auth/session").session(actor))
                                            .andReturn()
                                            .getResponse()
                                            .getContentAsString())
                            .get("id")
                            .asText();
            database.update(
                    "INSERT INTO c2k_role_permission(role_id,permission_code) SELECT role_id,'device.delete' FROM c2k_member_role WHERE member_id=? ON CONFLICT DO NOTHING",
                    memberId);
        }
        mvc.perform(delete("/api/v1/devices/" + id + "/registration").session(other).with(csrf()))
                .andExpect(status().isNotFound());
        mvc.perform(delete("/api/v1/devices/" + id + "/registration").session(owner).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(
                        delete("/api/v1/devices/" + UUID.randomUUID() + "/registration")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isNotFound());
        mvc.perform(
                        delete("/api/v1/devices/" + id + "/registration")
                                .header(
                                        "Authorization",
                                        "Bearer " + json.readTree(paired).get("token").asText())
                                .with(csrf()))
                .andExpect(status().isUnauthorized());
        String tenant = UUID.randomUUID().toString(),
                account = UUID.randomUUID().toString(),
                foreign = UUID.randomUUID().toString();
        database.update("INSERT INTO c2k_tenant(id,name) VALUES(?,'删除隔离企业')", tenant);
        database.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) VALUES(?,?,?,'隔离成员','unused','MEMBER')",
                account,
                tenant,
                account);
        database.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at) VALUES(?,?,?,0,'隔离设备','linux','x64','1',?,current_timestamp+interval '1 day')",
                foreign,
                tenant,
                account,
                UUID.randomUUID().toString());
        mvc.perform(
                        delete("/api/v1/devices/" + foreign + "/registration")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isNotFound());
    }

    /**
     * 两次并发删除与在途心跳按账户/设备行锁串行；只产生一条删除审计，心跳不能恢复删除登记。
     *
     * @throws Exception 线程、HTTP或数据库断言失败时抛出；finally释放线程池
     */
    @Test
    void concurrentDeviceDeletionAndHeartbeat() throws Exception {
        MockHttpSession admin = admin();
        String paired =
                mvc.perform(
                                post("/runtime/v1/pair")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.95.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(payload(code(admin))))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String id = json.readTree(paired).get("id").asText(),
                token = json.readTree(paired).get("token").asText();
        ExecutorService pool = Executors.newFixedThreadPool(3);
        CountDownLatch ready = new CountDownLatch(3), go = new CountDownLatch(1);
        try {
            List<Future<Integer>> results = new ArrayList<>();
            for (int index = 0; index < 2; index++)
                results.add(
                        pool.submit(
                                () -> {
                                    ready.countDown();
                                    go.await();
                                    return mvc.perform(
                                                    delete(
                                                                    "/api/v1/devices/"
                                                                            + id
                                                                            + "/registration")
                                                            .session(admin)
                                                            .with(csrf()))
                                            .andReturn()
                                            .getResponse()
                                            .getStatus();
                                }));
            Future<Integer> heartbeat =
                    pool.submit(
                            () -> {
                                ready.countDown();
                                go.await();
                                return mvc.perform(
                                                post("/runtime/v1/heartbeat")
                                                        .header("Authorization", "Bearer " + token))
                                        .andReturn()
                                        .getResponse()
                                        .getStatus();
                            });
            assertTrue(ready.await(3, TimeUnit.SECONDS));
            go.countDown();
            for (Future<Integer> result : results)
                assertEquals(204, result.get(10, TimeUnit.SECONDS));
            assertTrue(List.of(200, 401).contains(heartbeat.get(10, TimeUnit.SECONDS)));
            mvc.perform(post("/runtime/v1/heartbeat").header("Authorization", "Bearer " + token))
                    .andExpect(status().isUnauthorized());
            assertEquals(
                    Boolean.TRUE,
                    database.queryForObject(
                            "SELECT deleted AND revoked FROM c2k_device WHERE id=?",
                            Boolean.class,
                            id));
            assertEquals(
                    1,
                    database.queryForObject(
                            "SELECT count(*) FROM c2k_audit WHERE event='runtime.deleted' AND target_id=?",
                            Integer.class,
                            id));
        } finally {
            go.countDown();
            pool.shutdownNow();
        }
    }

    /**
     * 验证固定CLI清单持久化、覆盖扫描、敏感额外字段拒绝与私有设备隔离；撤销后不再接受探测。
     *
     * @throws Exception 请求或断言失败
     */
    @Test
    void agentInventoryRemainsBoundedPrivateAndRevocable() throws Exception {
        MockHttpSession owner = admin();
        MockHttpSession other = member(owner);
        String paired =
                mvc.perform(
                                post("/runtime/v1/pair")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.95.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(payload(code(owner))))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String id = json.readTree(paired).get("id").asText();
        String token = json.readTree(paired).get("token").asText();
        String route = "/api/v1/devices/" + id + "/runtimes";
        mvc.perform(get(route).session(owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.agents").value("[]"))
                .andExpect(jsonPath("$.scannedAt").value(""));
        java.util.List<java.util.Map<String, String>> agents = new java.util.ArrayList<>();
        for (String agent : java.util.Arrays.asList("claude", "codex", "opencode", "codebuddy"))
            agents.add(Map.of("id", agent, "state", "FOUND", "version", "2.1.270"));
        agents.set(
                0,
                Map.of("id", "claude", "state", "UNAVAILABLE", "version", "", "diagnostic", "ACP"));
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(
                                        json.writeValueAsString(Map.of("agents", agents))
                                                .replace("ACP", "private-error")))
                .andExpect(status().isBadRequest());
        String body = json.writeValueAsString(Map.of("agents", agents));
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .session(owner)
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isOk());
        String view =
                mvc.perform(get(route).session(owner))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertTrue(json.readTree(view).get("agents").asText().contains("claude"));
        assertTrue(json.readTree(view).get("agents").asText().contains("ACP"));
        assertFalse(json.readTree(view).get("scannedAt").asText().isEmpty());
        mvc.perform(get(route).session(other)).andExpect(status().isNotFound());
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(body.replaceFirst("\\{", "{\"path\":\"secret\",")))
                .andExpect(status().isBadRequest());
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(
                                        body.replace(
                                                "\"id\":\"claude\"",
                                                "\"id\":\"claude\",\"executable\":\"/private/path\"")))
                .andExpect(status().isBadRequest());
        agents.set(0, Map.of("id", "codex", "state", "FOUND", "version", "2.1.270"));
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(json.writeValueAsString(Map.of("agents", agents))))
                .andExpect(status().isBadRequest());
        agents.set(0, Map.of("id", "claude", "state", "NOT_FOUND", "version", ""));
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(json.writeValueAsString(Map.of("agents", agents))))
                .andExpect(status().isOk());
        String changed =
                mvc.perform(get(route).session(owner))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertTrue(json.readTree(changed).get("agents").asText().contains("NOT_FOUND"));
        mvc.perform(delete("/api/v1/devices/" + id).session(owner).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(
                        post("/runtime/v1/inventory")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isUnauthorized());
    }

    /**
     * 证明同账号两次配对互不冒认成功，旧码失效，新配对仅返回对应设备ID；其他成员不可读取。
     *
     * @throws Exception HTTP或断言失败
     */
    @Test
    void pairingConfirmationIsBoundToSingleRequest() throws Exception {
        MockHttpSession owner = admin();
        MockHttpSession other = member(owner);
        String first =
                mvc.perform(post("/api/v1/devices/pairings").session(owner).with(csrf()))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String firstId = json.readTree(first).get("id").asText();
        mvc.perform(get("/api/v1/devices/pairings/" + firstId).session(owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("WAITING"));
        String second =
                mvc.perform(post("/api/v1/devices/pairings").session(owner).with(csrf()))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String secondId = json.readTree(second).get("id").asText();
        String paired =
                mvc.perform(
                                post("/runtime/v1/pair")
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr(
                                                            "10.95.0." + ADDRESS.incrementAndGet());
                                                    return request;
                                                })
                                        .contentType("application/json")
                                        .content(
                                                payload(
                                                        json.readTree(second)
                                                                .get("code")
                                                                .asText())))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        String deviceId = json.readTree(paired).get("id").asText();
        mvc.perform(get("/api/v1/devices/pairings/" + firstId).session(owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("EXPIRED"))
                .andExpect(jsonPath("$.deviceId").value(""));
        mvc.perform(get("/api/v1/devices/pairings/" + secondId).session(owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("PAIRED"))
                .andExpect(jsonPath("$.deviceId").value(deviceId));
        mvc.perform(get("/api/v1/devices/pairings/" + secondId).session(other))
                .andExpect(status().isNotFound());
        mvc.perform(delete("/api/v1/devices/" + deviceId).session(owner).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/devices/pairings/" + secondId).session(owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("EXPIRED"));
    }
}
