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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** 企业身份迁移验收；使用隔离数据库和本机回环目录，禁止访问真实员工目录。 */
@SpringBootTest(
        classes = PlatformApplication.class,
        properties = {"C2K_LDAP_ALLOW_PLAINTEXT=true"})
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class EnterpriseLoginIT {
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
                                        .param("method", "local")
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

    /** 测试使用独占随机端口，只接收合成绑定。 */
    private static java.net.ServerSocket listener;

    /**
     * @param registry 将测试目录地址注入隔离上下文 @throws java.io.IOException 回环监听失败
     */
    @org.springframework.test.context.DynamicPropertySource
    static void directory(org.springframework.test.context.DynamicPropertyRegistry registry)
            throws java.io.IOException {
        listener = new java.net.ServerSocket(0, 5, java.net.InetAddress.getByName("127.0.0.1"));
        listener.setSoTimeout(6000);
        registry.add("C2K_LDAP_URL", () -> "ldap://127.0.0.1:" + listener.getLocalPort());
    }

    /**
     * @throws Exception 绑定后旧登录、非管理员换绑、目录异常、停用和限流不得绕过授权
     */
    @Test
    void migrate() throws Exception {
        try (java.net.ServerSocket server = listener) {
            String member = id(), uid = "00" + Long.toString(System.nanoTime()).replace("-", "");
            db.update(
                    "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'迁移测试',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
                    member,
                    member);
            MockHttpSession admin = login("admin"), old = login(member);
            String path = "/api/v1/members/" + member + "/ldap";
            Map<String, String> input = Map.of("ldapUid", uid);
            call(old, put(path), input, 403);
            call(admin, put(path), input, 204);
            call(admin, put(path), input, 409);
            call(old, get("/api/v1/auth/session"), Map.of(), 401);
            mvc.perform(
                            post("/api/v1/auth/login")
                                    .with(csrf())
                                    .param("username", member)
                                    .param("password", "Test-Only-Password-2026"))
                    .andExpect(status().isUnauthorized());
            for (String method : new String[] {"ldap", "invalid", "legacy"})
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .param("method", method)
                                        .param("username", "admin")
                                        .param("password", "Test-Only-Password-2026"))
                        .andExpect(status().isUnauthorized());
            mvc.perform(
                            post("/api/v1/auth/login")
                                    .with(csrf())
                                    .param("method", "local")
                                    .param("username", uid)
                                    .param("password", "业务验证"))
                    .andExpect(status().isUnauthorized());
            String password = "业务验证", fresh = uid + "2";
            java.util.concurrent.CompletableFuture<Void> binds =
                    java.util.concurrent.CompletableFuture.runAsync(
                            () -> {
                                try {
                                    for (int i = 0; i < 10; i++)
                                        try (java.net.Socket peer = server.accept()) {
                                            peer.setSoTimeout(4000);
                                            java.io.InputStream stream = peer.getInputStream();
                                            assertEquals(48, stream.read());
                                            byte[] body = stream.readNBytes(stream.read());
                                            String value =
                                                    new String(
                                                            body,
                                                            java.nio.charset.StandardCharsets
                                                                    .UTF_8);
                                            assertTrue(
                                                    value.contains(
                                                            "uid="
                                                                    + (i < 3 ? fresh : uid)
                                                                    + ",ou=employees,ou=users,DC=LYF,DC=COM"));
                                            byte status =
                                                    (byte) (value.endsWith(password) ? 0 : 49);
                                            peer.getOutputStream()
                                                    .write(
                                                            new byte[] {
                                                                48, 12, 2, 1, body[2], 97, 7, 10, 1,
                                                                status, 4, 0, 4, 0
                                                            });
                                        }
                                } catch (java.io.IOException ex) {
                                    throw new IllegalStateException(ex);
                                }
                            });
            mvc.perform(
                            post("/api/v1/auth/login")
                                    .with(csrf())
                                    .param("method", "ldap")
                                    .param("username", fresh)
                                    .param("password", "wrong"))
                    .andExpect(status().isUnauthorized());
            assertEquals(
                    0,
                    db.queryForObject(
                            "SELECT count(*) FROM c2k_account WHERE ldap_uid=?",
                            Integer.class,
                            fresh));
            for (int round = 0; round < 2; round++) {
                MockHttpSession created =
                        (MockHttpSession)
                                mvc.perform(
                                                post("/api/v1/auth/login")
                                                        .with(csrf())
                                                        .param("method", "ldap")
                                                        .param("username", fresh)
                                                        .param("password", password))
                                        .andExpect(status().isOk())
                                        .andReturn()
                                        .getRequest()
                                        .getSession(false);
                String key =
                        call(created, get("/api/v1/auth/session"), Map.of(), 200)
                                .get("id")
                                .asText();
                assertEquals(
                        1,
                        db.queryForObject(
                                "SELECT count(*) FROM c2k_account WHERE ldap_uid=? AND id=? AND role='MEMBER'",
                                Integer.class,
                                fresh,
                                key));
                assertEquals(
                        1 - round,
                        db.queryForObject(
                                "SELECT count(*) FROM c2k_member_role m JOIN c2k_role r ON m.role_id=r.id WHERE m.member_id=? AND r.builtin_key='OPERATOR'",
                                Integer.class,
                                key));
                assertEquals(
                        0,
                        db.queryForObject(
                                "SELECT count(*) FROM c2k_system_grant WHERE member_id=?",
                                Integer.class,
                                key));
                db.update("DELETE FROM c2k_member_role WHERE member_id=?", key);
            }
            MockHttpSession employee =
                    (MockHttpSession)
                            mvc.perform(
                                            post("/api/v1/auth/login")
                                                    .with(csrf())
                                                    .param("username", uid)
                                                    .param("password", password))
                                    .andExpect(status().isOk())
                                    .andReturn()
                                    .getRequest()
                                    .getSession(false);
            assertEquals(
                    member,
                    call(employee, get("/api/v1/auth/session"), Map.of(), 200).get("id").asText());
            call(
                    employee,
                    post("/api/v1/profile/password"),
                    Map.of("currentPassword", password, "newPassword", "Test-Only-Password-2026"),
                    403);
            call(employee, post("/api/v1/auth/lock"), Map.of(), 200);
            call(employee, post("/api/v1/auth/unlock"), Map.of("password", password), 200);
            for (int i = 0; i < 6; i++)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .param("username", uid)
                                        .param("password", "wrong"))
                        .andExpect(status().is(i == 5 ? 429 : 401));
            binds.get();
            String second = id(), other = uid + "1";
            db.update(
                    "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'冲突测试',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
                    second,
                    second);
            call(admin, put("/api/v1/members/" + second + "/ldap"), input, 409);
            call(admin, put("/api/v1/members/" + second + "/ldap"), Map.of("ldapUid", other), 204);
            server.close();
            mvc.perform(
                            post("/api/v1/auth/login")
                                    .with(csrf())
                                    .param("username", other)
                                    .param("password", password))
                    .andExpect(status().isServiceUnavailable());
            call(
                    admin,
                    patch("/api/v1/members/" + second + "/status"),
                    Map.of("enabled", false),
                    204);
            mvc.perform(
                            post("/api/v1/auth/login")
                                    .with(csrf())
                                    .param("username", other)
                                    .param("password", password))
                    .andExpect(status().isUnauthorized());
        }
    }
}
