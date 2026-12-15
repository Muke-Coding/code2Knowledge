package com.code2knowledge.gitlab.service;

import static org.junit.jupiter.api.Assertions.*;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.gitlab.domain.entity.GitLabBindingDO;
import com.fasterxml.jackson.databind.*;
import com.sun.net.httpserver.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** 合成GitLab真实HTTP验收；验证固定提交、私有凭证、无重定向、独立分支和ACK丢失重试，不访问企业GitLab。 */
class GitLabClientTest {
    /** 仅本用例的凭证和部署配置，JUnit负责清理。 */
    @TempDir Path root;

    /** 固定测试JSON解析器。 */
    private final ObjectMapper json = new ObjectMapper();

    /**
     * @param server 合成回环服务 @param write 是否允许写入 @return 私有部署配置 @throws Exception 文件或配置校验失败
     */
    private GitLabProfiles profiles(HttpServer server, boolean write) throws Exception {
        Path file = root.resolve("profiles.json");
        Files.writeString(
                file,
                json.writeValueAsString(
                        List.of(
                                Map.of(
                                        "id",
                                        "local",
                                        "name",
                                        "测试连接",
                                        "tenantId",
                                        "11111111-1111-4111-8111-111111111111",
                                        "url",
                                        "http://127.0.0.1:" + server.getAddress().getPort(),
                                        "writeEnabled",
                                        write))));
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        return new GitLabProfiles(
                file.toString(),
                json.writeValueAsString(Map.of("local", "synthetic-gitlab-credential")),
                json);
    }

    /** 无效环境令牌拒绝启动，异常和浏览器摘要均不包含凭证。 @throws Exception 配置文件写入失败 */
    @Test
    void environmentCredentialsAreValidatedAndNotExposed() throws Exception {
        HttpServer server = HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        try {
            GitLabProfiles configured = profiles(server, true);
            assertFalse(
                    json.writeValueAsString(configured.list("11111111-1111-4111-8111-111111111111"))
                            .contains("synthetic-gitlab-credential"));
            for (String value :
                    List.of(
                            "{private-invalid",
                            "{}",
                            "{\"local\":42}",
                            "{\"local\":\"bad token\"}")) {
                Exception failure =
                        assertThrows(
                                IllegalStateException.class,
                                () ->
                                        new GitLabProfiles(
                                                root.resolve("profiles.json").toString(),
                                                value,
                                                json));
                assertFalse(failure.toString().contains("private-invalid"));
                assertNull(failure.getCause());
            }
            JsonNode old = json.readTree(Files.readString(root.resolve("profiles.json")));
            ((com.fasterxml.jackson.databind.node.ObjectNode) old.get(0))
                    .put("tokenFile", "/old/token");
            Files.writeString(root.resolve("profiles.json"), json.writeValueAsString(old));
            assertThrows(
                    IllegalStateException.class,
                    () ->
                            new GitLabProfiles(
                                    root.resolve("profiles.json").toString(),
                                    "{\"local\":\"synthetic\"}",
                                    json));
        } finally {
            server.stop(0);
        }
    }

    /**
     * @return 单个企业的可信关联；目标只能是部署白名单
     */
    private GitLabBindingDO binding() {
        GitLabBindingDO b = new GitLabBindingDO();
        b.setTenantId("11111111-1111-4111-8111-111111111111");
        b.setProfileId("local");
        b.setProjectId("7");
        b.setDirectory("knowledge");
        b.setBranch("main");
        return b;
    }

    /**
     * @param exchange 合成请求 @param status HTTP状态 @param body 合成响应，不含真实数据 @throws java.io.IOException
     *     连接关闭
     */
    private void reply(HttpExchange exchange, int status, String body) throws java.io.IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(status, bytes.length);
        try (java.io.OutputStream output = exchange.getResponseBody()) {
            output.write(bytes);
        }
        exchange.close();
    }

    /** 验证固定SHA读取、ZIP稳定、无关README不读取、缺失目标可创建及同包重试不重复写。 @throws Exception 断言或IO失败 */
    @Test
    void immutableImportAndIndependentIdempotentWrite() throws Exception {
        HttpServer server = HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        AtomicInteger posts = new AtomicInteger();
        AtomicInteger reads = new AtomicInteger();
        AtomicBoolean created = new AtomicBoolean();
        AtomicReference<JsonNode> commitBody = new AtomicReference<>();
        AtomicReference<Throwable> serverFailure = new AtomicReference<>();
        server.createContext(
                "/api/v4/projects/7",
                exchange -> {
                    try {
                        assertEquals(
                                "synthetic-gitlab-credential",
                                exchange.getRequestHeaders().getFirst("PRIVATE-TOKEN"));
                        String path = exchange.getRequestURI().getPath();
                        if (path.endsWith("/commits")
                                && exchange.getRequestMethod().equals("POST")) {
                            posts.incrementAndGet();
                            commitBody.set(json.readTree(exchange.getRequestBody()));
                            created.set(true);
                            reply(exchange, 201, "{\"id\":\"" + "c".repeat(40) + "\"}");
                        } else if (path.contains("/commits/")) {
                            if (path.endsWith("/main"))
                                reply(exchange, 200, "{\"id\":\"" + "a".repeat(40) + "\"}");
                            else
                                reply(
                                        exchange,
                                        created.get() ? 200 : 404,
                                        created.get()
                                                ? "{\"id\":\"" + "c".repeat(40) + "\"}"
                                                : "{}");
                        } else if (path.endsWith("/tree")) {
                            String query = exchange.getRequestURI().getQuery();
                            assertTrue(
                                    query.contains(
                                            "ref=" + (created.get() ? "c" : "a").repeat(40)));
                            if (query.contains("path=empty") && !created.get())
                                reply(exchange, 404, "{}");
                            else
                                reply(
                                        exchange,
                                        200,
                                        json.writeValueAsString(
                                                List.of(
                                                        Map.of(
                                                                "type",
                                                                "blob",
                                                                "mode",
                                                                "100644",
                                                                "path",
                                                                (query.contains("path=empty")
                                                                                ? "empty/packages/11111111-1111-4111-8111-111111111111"
                                                                                : "knowledge")
                                                                        + "/domains/overview.md",
                                                                "id",
                                                                "b".repeat(40)),
                                                        Map.of(
                                                                "type",
                                                                "blob",
                                                                "mode",
                                                                "100644",
                                                                "path",
                                                                (query.contains("path=empty")
                                                                                ? "empty/packages/11111111-1111-4111-8111-111111111111"
                                                                                : "knowledge")
                                                                        + "/README.md",
                                                                "id",
                                                                "d".repeat(40)))));
                        } else if (path.endsWith("/blobs/" + "b".repeat(40) + "/raw")) {
                            reads.incrementAndGet();
                            reply(exchange, 200, "知识正文");
                        } else reply(exchange, 500, "{}");
                    } catch (Throwable error) {
                        serverFailure.set(error);
                        reply(exchange, 500, "{}");
                    }
                });
        server.start();
        try {
            GitLabProfiles profiles = profiles(server, true);
            GitLabClient client = new GitLabClient(profiles, json);
            GitLabBindingDO b = binding();
            assertEquals("a".repeat(40), client.commit(b, "main"));
            assertArrayEquals(client.archive(b, "a".repeat(40)), client.archive(b, "a".repeat(40)));
            assertEquals(2, reads.get());
            b.setDirectory("empty");
            Map<String, String> files = Map.of("domains/overview.md", "知识正文");
            assertEquals(
                    "c".repeat(40),
                    client.write(
                            b,
                            "c2k/package/release",
                            "a".repeat(40),
                            files,
                            "11111111-1111-4111-8111-111111111111"));
            assertEquals("a".repeat(40), commitBody.get().path("start_sha").asText());
            assertEquals("c2k/package/release", commitBody.get().path("branch").asText());
            assertEquals("create", commitBody.get().path("actions").get(0).path("action").asText());
            assertEquals(
                    "c".repeat(40),
                    client.write(
                            b,
                            "c2k/package/release",
                            "a".repeat(40),
                            files,
                            "11111111-1111-4111-8111-111111111111"));
            assertEquals(1, posts.get());
            assertEquals(
                    409,
                    assertThrows(
                                    ApiException.class,
                                    () ->
                                            client.write(
                                                    b,
                                                    "c2k/package/release",
                                                    "a".repeat(40),
                                                    Map.of("domains/overview.md", "改变正文"),
                                                    "11111111-1111-4111-8111-111111111111"))
                            .getStatus());
            assertThrows(
                    ApiException.class,
                    () -> profiles.get("22222222-2222-4222-8222-222222222222", "local"));
            assertNull(serverFailure.get());
        } finally {
            server.stop(0);
        }
    }

    /** 远端重定向不可带凭证跟随，读连接不能写，非法路径和宽权限凭证失败关闭。 @throws Exception 断言或IO失败 */
    @Test
    void remoteAndCredentialFailuresAreClosed() throws Exception {
        HttpServer server = HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/",
                exchange -> {
                    exchange.getResponseHeaders().set("Location", "http://127.0.0.1:1/private");
                    reply(exchange, 302, "untrusted-error-body");
                });
        server.start();
        try {
            GitLabProfiles profiles = profiles(server, false);
            GitLabClient client = new GitLabClient(profiles, json);
            assertEquals(
                    502,
                    assertThrows(ApiException.class, () -> client.commit(binding(), "main"))
                            .getStatus());
            assertEquals(
                    403,
                    assertThrows(
                                    ApiException.class,
                                    () ->
                                            client.write(
                                                    binding(),
                                                    "new",
                                                    "a".repeat(40),
                                                    Map.of(),
                                                    "11111111-1111-4111-8111-111111111111"))
                            .getStatus());
            assertFalse(client.safePath("../domains/overview.md"));
            assertFalse(client.safePath("domains/../secrets.md"));
            assertFalse(client.safePath("src/Main.java"));
            assertThrows(
                    ApiException.class,
                    () -> profiles.get("22222222-2222-4222-8222-222222222222", "local"));
        } finally {
            server.stop(0);
        }
    }

    /** 相同基线建立分支而非空提交，其他包只在自身目录写入；延迟blob读取最多四路并发。 @throws Exception HTTP或隔离断言失败 */
    @Test
    void noOpAndOtherPackagesStayIsolatedWithBoundedParallelReads() throws Exception {
        HttpServer server = HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        java.util.concurrent.ExecutorService executor =
                java.util.concurrent.Executors.newFixedThreadPool(8);
        server.setExecutor(executor);
        String pack1 = "11111111-1111-4111-8111-111111111111",
                pack2 = "22222222-2222-4222-8222-222222222222";
        AtomicInteger inFlight = new AtomicInteger(),
                peak = new AtomicInteger(),
                commits = new AtomicInteger(),
                branches = new AtomicInteger();
        AtomicReference<Throwable> serverFailure = new AtomicReference<>();
        server.createContext(
                "/",
                exchange -> {
                    try {
                        String path = exchange.getRequestURI().getPath();
                        if (path.contains("/commits/")) {
                            reply(exchange, 404, "{}");
                        } else if (path.endsWith("/tree")) {
                            String query = exchange.getRequestURI().getQuery();
                            String directory = query.substring(query.indexOf("&path=") + 6);
                            assertTrue(
                                    directory.equals("knowledge/packages/" + pack1)
                                            || directory.equals("knowledge/packages/" + pack2));
                            List<Map<String, String>> rows = new ArrayList<>();
                            for (int i = 1; i <= 8; i++)
                                rows.add(
                                        Map.of(
                                                "type",
                                                "blob",
                                                "mode",
                                                "100644",
                                                "path",
                                                directory + "/domains/" + i + ".md",
                                                "id",
                                                String.format("%040x", i)));
                            reply(exchange, 200, json.writeValueAsString(rows));
                        } else if (path.contains("/blobs/")) {
                            int active = inFlight.incrementAndGet();
                            peak.accumulateAndGet(active, Math::max);
                            try {
                                Thread.sleep(100);
                                reply(exchange, 200, "same");
                            } finally {
                                inFlight.decrementAndGet();
                            }
                        } else if (path.endsWith("/branches")) {
                            JsonNode body = json.readTree(exchange.getRequestBody());
                            assertEquals("a".repeat(40), body.path("ref").asText());
                            branches.incrementAndGet();
                            reply(
                                    exchange,
                                    201,
                                    json.writeValueAsString(
                                            Map.of("commit", Map.of("id", "a".repeat(40)))));
                        } else if (path.endsWith("/commits")) {
                            JsonNode body = json.readTree(exchange.getRequestBody());
                            assertEquals(1, body.path("actions").size());
                            assertEquals(
                                    "knowledge/packages/" + pack2 + "/domains/1.md",
                                    body.path("actions").get(0).path("file_path").asText());
                            assertEquals(
                                    "update", body.path("actions").get(0).path("action").asText());
                            commits.incrementAndGet();
                            reply(
                                    exchange,
                                    201,
                                    json.writeValueAsString(Map.of("id", "c".repeat(40))));
                        } else reply(exchange, 404, "{}");
                    } catch (Throwable error) {
                        serverFailure.set(error);
                        reply(exchange, 500, "{}");
                    }
                });
        server.start();
        try {
            GitLabClient client = new GitLabClient(profiles(server, true), json);
            Map<String, String> files = new TreeMap<>();
            for (int i = 1; i <= 8; i++) files.put("domains/" + i + ".md", "same");
            assertEquals(
                    "a".repeat(40),
                    client.write(binding(), "c2k/one", "a".repeat(40), files, pack1));
            files.put("domains/1.md", "changed");
            assertEquals(
                    "c".repeat(40),
                    client.write(binding(), "c2k/two", "a".repeat(40), files, pack2));
            assertEquals(1, commits.get());
            assertEquals(1, branches.get());
            assertTrue(peak.get() > 1);
            assertTrue(peak.get() <= 4);
            assertNull(serverFailure.get());
        } finally {
            server.stop(0);
            executor.shutdownNow();
        }
    }

    /** 扫描只读元数据，满页返回下一页；后续固定提交，拒绝越过配置目录，不请求任何blob。 @throws Exception HTTP或断言失败 */
    @Test
    void pagedMetadataScanKeepsCommitAndScope() throws Exception {
        HttpServer server = HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        AtomicReference<Throwable> failure = new AtomicReference<>();
        AtomicBoolean outside = new AtomicBoolean();
        server.createContext(
                "/api/v4/projects/7",
                exchange -> {
                    try {
                        assertTrue(exchange.getRequestURI().getPath().endsWith("/tree"));
                        String query = exchange.getRequestURI().getQuery();
                        assertTrue(query.contains("ref=" + "a".repeat(40)));
                        List<Map<String, String>> rows = new ArrayList<>();
                        if (outside.get()) {
                            rows.add(Map.of("path", "outside/ontology", "type", "tree"));
                        } else if (query.contains("page=2&")) {
                            rows.add(Map.of("path", "knowledge/b/ontology", "type", "tree"));
                        } else {
                            rows.add(Map.of("path", "knowledge/a/ontology", "type", "tree"));
                            for (int index = 1; index < 100; index++) {
                                rows.add(
                                        Map.of(
                                                "path",
                                                "knowledge/a/domains/" + index + ".yaml",
                                                "type",
                                                "blob",
                                                "mode",
                                                "100644"));
                            }
                        }
                        reply(exchange, 200, json.writeValueAsString(rows));
                    } catch (Throwable error) {
                        failure.set(error);
                        reply(exchange, 500, "{}");
                    }
                });
        server.start();
        try {
            GitLabClient client = new GitLabClient(profiles(server, false), json);
            Map<String, Object> first = client.scan(binding(), "a".repeat(40), 1);
            assertEquals(2, first.get("nextPage"));
            assertEquals(Set.of("knowledge/a"), first.get("directories"));
            Map<String, Object> second = client.scan(binding(), "a".repeat(40), 2);
            assertEquals(0, second.get("nextPage"));
            assertEquals(Set.of("knowledge/b"), second.get("directories"));
            outside.set(true);
            assertThrows(ApiException.class, () -> client.scan(binding(), "a".repeat(40), 1));
            assertThrows(ApiException.class, () -> client.scan(binding(), "a".repeat(40), 0));
            assertNull(failure.get());
        } finally {
            server.stop(0);
        }
    }
}
