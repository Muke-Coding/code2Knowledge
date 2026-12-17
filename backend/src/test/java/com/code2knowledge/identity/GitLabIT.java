package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.gitlab.service.GitLabProfiles;
import com.code2knowledge.platform.config.PlatformApplication;
import com.fasterxml.jackson.databind.*;
import com.sun.net.httpserver.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** GitLab两批交付的隔离全链路；真实HTTP、候选校验、对象存储、审核和发布，连接白名单仅替换为合成服务，不调用企业GitLab或模型。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
class GitLabIT {
    /** 真实安全链和控制器。 */
    @Autowired private MockMvc mvc;

    /** 合成JSON。 */
    @Autowired private ObjectMapper json;

    /** 仅测试建数与断言，生产SQL仍在XML。 */
    @Autowired private JdbcTemplate db;

    /** 合成白名单，不替换真实GitLab HTTP适配。 */
    @MockitoBean private GitLabProfiles profiles;

    /** HTTP服务回调的错误，不在服务器线程丢失断言。 */
    private final AtomicReference<Throwable> remoteError = new AtomicReference<>();

    /**
     * @param exchange 合成连接 @param status HTTP状态 @param value 响应字节 @throws java.io.IOException 已断开连接
     */
    private void reply(HttpExchange exchange, int status, byte[] value) throws java.io.IOException {
        exchange.sendResponseHeaders(status, value.length);
        try (java.io.OutputStream stream = exchange.getResponseBody()) {
            stream.write(value);
        }
        exchange.close();
    }

    /**
     * @param session 合成会话 @param request 固定平台请求 @param body 无真实秘密输入 @param expected 预期状态 @return
     *     JSON或空节点 @throws Exception 状态或契约断言失败
     */
    private JsonNode call(
            MockHttpSession session,
            MockHttpServletRequestBuilder request,
            Object body,
            int expected)
            throws Exception {
        String response =
                mvc.perform(
                                request.session(session)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(body)))
                        .andExpect(status().is(expected))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return response.isEmpty() ? json.nullNode() : json.readTree(response);
    }

    /**
     * 固定commit导入、幂等、审核发布后可检索，回写重试与冲突不影响READY；CSRF、跨企业、缺权限、过期配置失败关闭。 @throws Exception HTTP、数据库或断言失败
     */
    @Test
    void importReviewPublishAndWriteBack() throws Exception {
        MockHttpSession admin =
                (MockHttpSession)
                        mvc.perform(
                                        post("/api/v1/auth/login")
                                                .with(csrf())
                                                .with(
                                                        r -> {
                                                            r.setRemoteAddr("10.98.0.1");
                                                            return r;
                                                        })
                                                .param("username", "admin")
                                                .param("password", "Test-Only-Password-2026"))
                                .andExpect(status().isOk())
                                .andReturn()
                                .getRequest()
                                .getSession(false);
        String tenant =
                db.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
        String actor =
                db.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        Map<String, byte[]> files = new TreeMap<>();
        Map<String, byte[]> blobs = new HashMap<>();
        List<Map<String, String>> entries = new ArrayList<>();
        Path root = Paths.get("../verification/fixtures/skill-2.0");
        try (java.util.stream.Stream<Path> paths = Files.walk(root)) {
            int index = 1;
            for (Path file : paths.filter(Files::isRegularFile).sorted().toList()) {
                String path = root.relativize(file).toString();
                byte[] bytes = Files.readAllBytes(file);
                // 超过旧512KiB但低于新4MiB的真实YAML资产，覆盖GitLab读取、校验、对象保存及发布全链路。
                if ("domains/rules.yaml".equals(path)) {
                    bytes =
                            (new String(bytes, StandardCharsets.UTF_8)
                                            + "\n#"
                                            + "a".repeat(600000)
                                            + "\n")
                                    .getBytes(StandardCharsets.UTF_8);
                }
                String blob = String.format("%040x", index++);
                files.put(path, bytes);
                blobs.put(blob, bytes);
                entries.add(
                        Map.of(
                                "path",
                                "knowledge/" + path,
                                "id",
                                blob,
                                "mode",
                                "100644",
                                "type",
                                "blob"));
            }
        }
        AtomicBoolean exported = new AtomicBoolean();
        AtomicBoolean conflict = new AtomicBoolean();
        AtomicInteger posts = new AtomicInteger();
        AtomicInteger remoteRequests = new AtomicInteger();
        AtomicReference<JsonNode> lastWrite = new AtomicReference<>();
        HttpServer server = HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/api/v4/projects/7",
                exchange -> {
                    try {
                        remoteRequests.incrementAndGet();
                        String path = exchange.getRequestURI().getPath();
                        byte[] response;
                        int status = 200;
                        if (path.endsWith("/commits")
                                && exchange.getRequestMethod().equals("POST")) {
                            lastWrite.set(json.readTree(exchange.getRequestBody()));
                            posts.incrementAndGet();
                            // 远端提交后的blob必须反映实际回写的审核版本，不能继续返回原始pending资产。
                            for (JsonNode action : lastWrite.get().path("actions")) {
                                String file = action.path("file_path").asText();
                                for (Map<String, String> entry : entries) {
                                    if (file.endsWith(
                                            "/"
                                                    + entry.get("path")
                                                            .substring("knowledge/".length())))
                                        blobs.put(
                                                entry.get("id"),
                                                java.util.Base64.getDecoder()
                                                        .decode(action.path("content").asText()));
                                }
                            }
                            exported.set(true);
                            response = json.writeValueAsBytes(Map.of("id", "c".repeat(40)));
                        } else if (path.contains("/commits/")) {
                            boolean main = path.endsWith("/main");
                            status = main || exported.get() ? 200 : 404;
                            response =
                                    json.writeValueAsBytes(
                                            Map.of("id", (main ? "a" : "c").repeat(40)));
                        } else if (path.endsWith("/tree")) {
                            assertTrue(exchange.getRequestURI().getQuery().contains("ref="));
                            String query = exchange.getRequestURI().getQuery();
                            String directory = query.substring(query.indexOf("&path=") + 6);
                            if (directory.contains("/packages/")
                                    && !query.contains("ref=" + "c".repeat(40))) {
                                status = 404;
                                response = new byte[0];
                            } else {
                                List<Map<String, String>> scoped = new ArrayList<>();
                                for (Map<String, String> entry : entries) {
                                    Map<String, String> value = new HashMap<>(entry);
                                    value.put(
                                            "path",
                                            directory
                                                    + "/"
                                                    + entry.get("path")
                                                            .substring("knowledge/".length()));
                                    scoped.add(value);
                                }
                                response = json.writeValueAsBytes(scoped);
                            }
                        } else if (path.contains("/blobs/")) {
                            String blob =
                                    path.substring(path.indexOf("/blobs/") + 7, path.length() - 4);
                            response =
                                    conflict.get()
                                            ? "changed".getBytes(StandardCharsets.UTF_8)
                                            : blobs.get(blob);
                            if (response == null) {
                                status = 404;
                                response = new byte[0];
                            }
                        } else {
                            status = 404;
                            response = new byte[0];
                        }
                        reply(exchange, status, response);
                    } catch (Throwable failure) {
                        remoteError.set(failure);
                        reply(exchange, 500, new byte[0]);
                    }
                });
        server.start();
        try {
            JsonNode profile =
                    json.valueToTree(
                            Map.of(
                                    "url",
                                    "http://127.0.0.1:" + server.getAddress().getPort(),
                                    "writeEnabled",
                                    true));
            when(profiles.get(eq(tenant), eq("test"))).thenReturn(profile);
            when(profiles.token(any())).thenReturn("synthetic-only");
            when(profiles.list(eq(tenant)))
                    .thenReturn(
                            List.of(
                                    Map.of(
                                            "id",
                                            "test",
                                            "name",
                                            "合成GitLab",
                                            "writeEnabled",
                                            true)));
            String system =
                    call(
                                    admin,
                                    post("/api/v1/systems"),
                                    Map.of("name", "GitLab验收-" + UUID.randomUUID()),
                                    201)
                            .path("id")
                            .asText();
            String collection =
                    call(admin, get("/api/v1/knowledge/system/" + system), Map.of(), 200)
                            .path("id")
                            .asText();
            String url = "/api/v1/knowledge/" + collection + "/gitlab";
            Map<String, Object> binding =
                    Map.of(
                            "profileId",
                            "test",
                            "projectId",
                            "7",
                            "branch",
                            "main",
                            "directory",
                            "knowledge",
                            "revision",
                            0);
            mvc.perform(get(url)).andExpect(status().isUnauthorized());
            mvc.perform(
                            put(url).session(admin)
                                    .contentType("application/json")
                                    .content(json.writeValueAsString(binding)))
                    .andExpect(status().isForbidden());
            call(admin, put(url), binding, 200);
            call(admin, put(url), binding, 409);
            assertEquals(
                    "CONNECTED",
                    call(admin, post(url + "/check"), Map.of(), 200).path("status").asText());
            mvc.perform(post(url + "/scan").session(admin)).andExpect(status().isForbidden());
            JsonNode scanPage = call(admin, post(url + "/scan"), Map.of(), 200);
            assertEquals("a".repeat(40), scanPage.path("commit").asText());
            assertTrue(scanPage.path("directories").toString().contains("knowledge"));
            call(admin, post(url + "/scan"), Map.of("page", 2), 400);
            call(admin, post(url + "/scan"), Map.of("commit", "main"), 400);
            call(admin, post(url + "/scan"), Map.of("revision", 0), 409);
            call(admin, post(url + "/inspect"), Map.of("directory", "outside"), 403);
            call(admin, post(url + "/inspect"), Map.of("directory", "knowledge/../outside"), 400);

            call(admin, get("/api/v1/knowledge/" + UUID.randomUUID() + "/gitlab"), Map.of(), 404);
            String outsider = UUID.randomUUID().toString(),
                    role = UUID.randomUUID().toString(),
                    username = "gitlab" + outsider.replace("-", "");
            db.update(
                    "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'合成未授权导入者',password_hash,'MEMBER' FROM c2k_account WHERE id=?",
                    outsider,
                    username,
                    actor);
            db.update(
                    "INSERT INTO c2k_role(id,tenant_id,name,description) VALUES(?,?,?,'合成动作角色')",
                    role,
                    tenant,
                    role);
            for (String code :
                    List.of(
                            "candidate.import",
                            "source.analyze",
                            "knowledge.read",
                            "knowledge.evidence.read"))
                db.update(
                        "INSERT INTO c2k_role_permission(role_id,permission_code) VALUES(?,?)",
                        role,
                        code);
            db.update(
                    "INSERT INTO c2k_member_role(tenant_id,member_id,role_id) VALUES(?,?,?)",
                    tenant,
                    outsider,
                    role);
            MockHttpSession ungranted =
                    (MockHttpSession)
                            mvc.perform(
                                            post("/api/v1/auth/login")
                                                    .with(csrf())
                                                    .with(
                                                            r -> {
                                                                r.setRemoteAddr("10.98.0.2");
                                                                return r;
                                                            })
                                                    .param("username", username)
                                                    .param("password", "Test-Only-Password-2026"))
                                    .andExpect(status().isOk())
                                    .andReturn()
                                    .getRequest()
                                    .getSession(false);
            int beforeDenied = remoteRequests.get();
            call(ungranted, get(url + "/import-settings"), Map.of(), 404);
            call(ungranted, post(url + "/inspect"), Map.of(), 404);
            call(ungranted, post(url + "/scan"), Map.of(), 404);
            call(ungranted, post(url + "/check"), Map.of(), 403);

            assertEquals(beforeDenied, remoteRequests.get());
            db.update(
                    "INSERT INTO c2k_knowledge_grant(tenant_id,collection_id,subject_kind,subject_id,capability) VALUES(?,?,'MEMBER',?,'KNOWLEDGE')",
                    tenant,
                    collection,
                    outsider);
            call(ungranted, post(url + "/inspect"), Map.of(), 404);
            db.update(
                    "INSERT INTO c2k_knowledge_grant(tenant_id,collection_id,subject_kind,subject_id,capability) VALUES(?,?,'MEMBER',?,'EVIDENCE')",
                    tenant,
                    collection,
                    outsider);
            call(ungranted, post(url + "/inspect"), Map.of(), 200);
            String anotherTenant = UUID.randomUUID().toString(),
                    anotherCollection = UUID.randomUUID().toString();
            db.update("INSERT INTO c2k_tenant(id,name) VALUES(?,'合成其他企业')", anotherTenant);
            db.update(
                    "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,'合成隔离集合')",
                    anotherCollection,
                    anotherTenant);
            call(admin, get("/api/v1/knowledge/" + anotherCollection + "/gitlab"), Map.of(), 404);
            JsonNode inspection = call(admin, post(url + "/inspect"), Map.of(), 200);
            assertEquals("a".repeat(40), inspection.path("commit").asText());
            assertEquals(files.size(), inspection.path("report").path("assets").size());

            String source =
                    call(
                                    admin,
                                    post("/api/v1/sources"),
                                    Map.of(
                                            "name",
                                            "GitLab仓库-" + UUID.randomUUID(),
                                            "kind",
                                            "REPOSITORY",
                                            "locator",
                                            "https://example.invalid/synthetic.git",
                                            "branch",
                                            "main",
                                            "enabled",
                                            true,
                                            "systemIds",
                                            List.of(system)),
                                    201)
                            .path("id")
                            .asText();
            Map<String, Object> input =
                    Map.of(
                            "commit",
                            "a".repeat(40),
                            "revision",
                            1,
                            "bindings",
                            List.of(
                                    Map.of(
                                            "sourceId",
                                            source,
                                            "revision",
                                            0,
                                            "repository",
                                            "fixture-core",
                                            "commit",
                                            "a".repeat(40))));
            call(ungranted, post(url + "/imports"), input, 404);
            db.update(
                    "DELETE FROM c2k_knowledge_grant WHERE collection_id=? AND subject_id=? AND capability='EVIDENCE'",
                    collection,
                    outsider);
            int beforeRevoked = remoteRequests.get();
            call(ungranted, post(url + "/imports"), input, 404);
            assertEquals(beforeRevoked, remoteRequests.get());
            JsonNode candidate = call(admin, post(url + "/imports"), input, 200);
            Map<String, Object> childInput = new HashMap<>(input);
            childInput.put("directory", "knowledge/child");
            JsonNode childCandidate = call(admin, post(url + "/imports"), childInput, 200);
            assertNotEquals(candidate.path("id").asText(), childCandidate.path("id").asText());
            assertEquals(
                    childCandidate.path("id"),
                    call(admin, post(url + "/imports"), childInput, 200).path("id"));

            assertEquals(
                    candidate.path("id"),
                    call(admin, post(url + "/imports"), input, 200).path("id"));
            assertEquals(
                    2,
                    db.queryForObject(
                            "SELECT count(*) FROM c2k_gitlab_transfer WHERE collection_id=?",
                            Integer.class,
                            collection));
            String review =
                    call(
                                    admin,
                                    post("/api/v1/reviews"),
                                    Map.of(
                                            "candidateId",
                                            candidate.path("id").asText(),
                                            "reviewerId",
                                            actor,
                                            "requestId",
                                            UUID.randomUUID().toString()),
                                    201)
                            .path("id")
                            .asText();
            call(
                    admin,
                    post("/api/v1/reviews/" + review + "/decide"),
                    Map.of("revision", 0, "decision", "CONFIRMED", "comment", "合成业务核验"),
                    200);
            String release =
                    call(
                                    admin,
                                    post("/api/v1/knowledge/" + collection + "/releases"),
                                    Map.of("reviewId", review, "revision", 0),
                                    200)
                            .path("id")
                            .asText();
            for (int i = 0; i < 150; i++) {
                String state =
                        db.queryForObject(
                                "SELECT state FROM c2k_knowledge_release WHERE id=?",
                                String.class,
                                release);
                if ("READY".equals(state) || "FAILED".equals(state)) break;
                Thread.sleep(100);
            }
            assertEquals(
                    "READY",
                    db.queryForObject(
                            "SELECT state FROM c2k_knowledge_release WHERE id=?",
                            String.class,
                            release));
            assertFalse(
                    call(
                                    admin,
                                    get("/api/v1/knowledge/" + collection + "/search")
                                            .param("keyword", "退款")
                                            .param("mode", "keyword"),
                                    Map.of(),
                                    200)
                            .isEmpty());
            String pack =
                    call(admin, get("/api/v1/knowledge/" + collection + "/packages"), Map.of(), 200)
                            .get(0)
                            .path("id")
                            .asText();
            Map<String, Object> output =
                    Map.of("revision", 1, "releaseId", release, "packageId", pack);
            JsonNode delivery = call(admin, post(url + "/exports"), output, 200);
            assertTrue(delivery.path("branch").asText().startsWith("c2k/"));
            assertEquals(delivery, call(admin, post(url + "/exports"), output, 200));
            assertEquals(1, posts.get());
            String reviewedRules =
                    lastWrite.get().path("actions").findValues("content").stream()
                            .map(
                                    value ->
                                            new String(
                                                    java.util.Base64.getDecoder()
                                                            .decode(value.asText()),
                                                    StandardCharsets.UTF_8))
                            .filter(value -> value.contains("RULE:refund:positive"))
                            .findFirst()
                            .orElseThrow();
            assertTrue(reviewedRules.contains("review_status: confirmed"));
            assertTrue(reviewedRules.contains("reviewer:"));
            assertEquals("a".repeat(40), lastWrite.get().path("start_sha").asText());
            conflict.set(true);
            call(admin, post(url + "/exports"), output, 409);
            assertEquals(
                    release,
                    db.queryForObject(
                            "SELECT active_release_id FROM c2k_knowledge_collection WHERE id=?",
                            String.class,
                            collection));
            JsonNode history = call(admin, get(url + "/history"), Map.of(), 200);
            assertEquals(3, history.size());
            assertEquals("7", history.get(0).path("projectId").asText());
            assertTrue(
                    lastWrite.get().path("actions").findValuesAsText("file_path").stream()
                            .allMatch(path -> path.startsWith("knowledge/packages/" + pack + "/")));
            // 撤掉导入动作后应在任何外部IO之前拒绝；finally恢复管理员，不污染其他测试。
            db.update(
                    "DELETE FROM c2k_role_permission WHERE permission_code='candidate.import' AND role_id IN (SELECT id FROM c2k_role WHERE tenant_id=? AND builtin_key='ADMIN')",
                    tenant);
            int prior = remoteRequests.get();
            try {
                call(admin, post(url + "/inspect"), Map.of(), 403);
                assertEquals(prior, remoteRequests.get());
            } finally {
                db.update(
                        "INSERT INTO c2k_role_permission(role_id,permission_code) SELECT id,'candidate.import' FROM c2k_role WHERE tenant_id=? AND builtin_key='ADMIN' ON CONFLICT DO NOTHING",
                        tenant);
            }
            call(admin, delete(url).param("revision", "1"), Map.of(), 204);
            call(admin, post(url + "/imports"), input, 409);
            call(admin, put(url), binding, 409);
            call(admin, post(url + "/check"), Map.of(), 409);
            call(admin, post(url + "/scan"), Map.of(), 409);
            assertNull(remoteError.get());
        } finally {
            server.stop(0);
        }
    }
}
