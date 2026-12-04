package com.code2knowledge.knowledge.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.config.EmbeddingProperties;
import com.code2knowledge.knowledge.domain.dto.EmbeddingSettingsDTO;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;

/** 平台模型配置的私有持久化验收；合成凭证不联网，验证版本、重启恢复、授权与只写边界。 */
class EmbeddingSettingsServiceTest {
    /** 独立私有临时目录，JUnit在结束后递归释放，不使用验收服务配置。 */
    @TempDir Path directory;

    /** 隔离回环模型服务，不访问外网或本机真实模型。 */
    private HttpServer server;

    /**
     * @throws Exception 无法创建隔离监听端口时失败
     */
    @BeforeEach
    void startModel() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        // 合成接口仅返回固定二维向量，验证真实HTTP调用与维度校验，不记录凭证。
        server.createContext(
                "/",
                exchange -> {
                    byte[] body =
                            "{\"data\":[{\"index\":0,\"embedding\":[0.1,0.2]}]}"
                                    .getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                    exchange.close();
                });
        server.start();
    }

    /** 每例结束释放监听器，不遗留后台线程。 */
    @AfterEach
    void stopModel() {
        if (server != null) server.stop(0);
    }

    /**
     * @param path 合成接口路径 @return 当前隔离模型地址，无真实凭证
     */
    private String endpoint(String path) {
        return "http://127.0.0.1:" + server.getAddress().getPort() + path;
    }

    /**
     * @return 属于默认部署企业且有模型配置动作的隔离身份，不建立真实登录。
     */
    private IdentityService authorizedIdentity() {
        IdentityService identity = mock(IdentityService.class);
        com.code2knowledge.identity.domain.entity.AccountDO actor =
                new com.code2knowledge.identity.domain.entity.AccountDO();
        actor.setTenantId("00000000-0000-0000-0000-000000000001");
        when(identity.require("embedding.configure")).thenReturn(actor);
        return identity;
    }

    /** 其他企业即使有模型配置动作，也不得读取或改变共享部署端点。 */
    @Test
    void otherTenantCannotManageDeployment() {
        IdentityService identity = authorizedIdentity();
        when(identity.require("embedding.configure"))
                .thenReturn(new com.code2knowledge.identity.domain.entity.AccountDO());
        EmbeddingSettingsService service =
                new EmbeddingSettingsService(
                        new EmbeddingProperties(),
                        identity,
                        mock(KnowledgeMapper.class),
                        new ObjectMapper());
        assertThrows(ApiException.class, service::get);
        assertThrows(ApiException.class, service::models);
        assertThrows(ApiException.class, () -> service.update(new EmbeddingSettingsDTO(), true));
    }

    /**
     * 保存配置必须验证后启用；凭证不进JSON响应、旧版本拒绝、重启保留同一配置身份。
     *
     * @throws Exception 临时文件或序列化失败时测试失败
     */
    @Test
    void privateSettingsPersistAndCompareRevision() throws Exception {
        EmbeddingProperties config = new EmbeddingProperties();
        IdentityService identity = authorizedIdentity();
        KnowledgeMapper mapper = mock(KnowledgeMapper.class);
        when(mapper.vectorAvailable()).thenReturn(1);
        ObjectMapper json = new ObjectMapper();
        EmbeddingSettingsService service =
                new EmbeddingSettingsService(config, identity, mapper, json);
        ReflectionTestUtils.setField(service, "directory", directory.toString());
        EmbeddingSettingsDTO input = new EmbeddingSettingsDTO();
        input.setProvider("openai-compatible");
        input.setEndpoint(endpoint("/v1/embeddings"));
        input.setModel("isolated-fixture");
        input.setDimensions(2);
        input.setSecret("fixture-only-private-value");
        input.setAuthenticationRequired(true);
        String response = json.writeValueAsString(service.update(input, true));
        assertFalse(response.contains(input.getSecret()));
        assertFalse(
                Files.readString(directory.resolve("settings.json")).contains(input.getSecret()));
        assertTrue(config.getSecretFile().startsWith(directory.toString()));
        assertEquals(input.getSecret(), Files.readString(Paths.get(config.getSecretFile())));
        assertThrows(ApiException.class, () -> service.update(input, true));
        EmbeddingProperties restored = new EmbeddingProperties();
        EmbeddingSettingsService restarted =
                new EmbeddingSettingsService(restored, identity, mapper, json);
        ReflectionTestUtils.setField(restarted, "directory", directory.toString());
        restarted.load();
        assertEquals(1, restarted.get().get("revision"));
        assertEquals(config.getModel(), restored.getModel());
        assertTrue(restored.isEnabled());
        assertEquals(true, restarted.get().get("tested"));
        restored.setModel("changed-after-validation");
        assertEquals(false, restarted.get().get("tested"));
        verify(mapper).vectorAvailable();
        doThrow(new ApiException(403, "FORBIDDEN", "无管理权限"))
                .when(identity)
                .require("embedding.configure");
        assertThrows(ApiException.class, restarted::get);
        assertThrows(ApiException.class, () -> restarted.update(input, false));
    }

    /** 连接失败不能保存或启用；测试成功也不改变正在使用的配置。 */
    @Test
    void connectionMustPassBeforeEnabling() {
        EmbeddingProperties config = new EmbeddingProperties();
        KnowledgeMapper mapper = mock(KnowledgeMapper.class);
        when(mapper.vectorAvailable()).thenReturn(1);
        EmbeddingSettingsService service =
                new EmbeddingSettingsService(
                        config, authorizedIdentity(), mapper, new ObjectMapper());
        ReflectionTestUtils.setField(service, "directory", directory.toString());
        EmbeddingSettingsDTO input = new EmbeddingSettingsDTO();
        input.setProvider("openai-compatible");
        input.setEndpoint(endpoint("/test"));
        input.setModel("fixture");
        input.setDimensions(2);
        service.update(input, false);
        assertFalse(config.isEnabled());
        assertFalse(Files.exists(directory.resolve("settings.json")));
        server.stop(0);
        assertThrows(ApiException.class, () -> service.update(input, true));
        assertFalse(config.isEnabled());
        assertEquals(0, service.get().get("revision"));
        assertFalse(Files.exists(directory.resolve("settings.json")));
    }

    /**
     * 更换端点即解除旧凭证绑定，不能先关闭认证再向新端点转发原凭证；无效URI不能保存。
     *
     * @throws Exception 临时配置序列化失败时测试失败
     */
    @Test
    void credentialsRemainBoundToEndpointAndInvalidUriNeverPersists() throws Exception {
        EmbeddingProperties config = new EmbeddingProperties();
        KnowledgeMapper mapper = mock(KnowledgeMapper.class);
        when(mapper.vectorAvailable()).thenReturn(1);
        EmbeddingSettingsService service =
                new EmbeddingSettingsService(
                        config, authorizedIdentity(), mapper, new ObjectMapper());
        ReflectionTestUtils.setField(service, "directory", directory.toString());
        EmbeddingSettingsDTO input = new EmbeddingSettingsDTO();
        input.setProvider("openai-compatible");
        input.setEndpoint(endpoint("/first"));
        input.setModel("fixture");
        input.setDimensions(2);
        input.setSecret("fixture-only-private-value");
        input.setAuthenticationRequired(true);
        service.update(input, true);
        input.setRevision(1);
        input.setSecret(null);
        input.setAuthenticationRequired(false);
        input.setEndpoint(endpoint("/second"));
        service.update(input, true);
        assertEquals("", config.getSecretFile());
        input.setRevision(2);
        input.setAuthenticationRequired(true);
        assertThrows(ApiException.class, () -> service.update(input, true));
        input.setAuthenticationRequired(false);
        for (String endpoint :
                new String[] {
                    "https://fixture-user@example.test/v1",
                    "https://example.test/v1?key=private",
                    "https://example.test/v1#private",
                    "file:///tmp/model"
                }) {
            input.setEndpoint(endpoint);
            assertThrows(ApiException.class, () -> service.update(input, true));
            assertEquals(2, service.get().get("revision"));
        }
    }

    /**
     * 内置只接受白名单ID，忽略伪造地址、维度及凭证；真实推理通过后持久化，重启恢复且密钥不继承。
     *
     * @throws Exception 隔离服务序列化或私有文件读取失败时测试失败
     */
    @Test
    void builtinUsesTrustedDeploymentAndPersistsSource() throws Exception {
        ObjectMapper json = new ObjectMapper();
        java.util.concurrent.atomic.AtomicReference<String> request =
                new java.util.concurrent.atomic.AtomicReference<>();
        server.createContext(
                "/builtin",
                exchange -> {
                    request.set(
                            new String(
                                    exchange.getRequestBody().readAllBytes(),
                                    StandardCharsets.UTF_8));
                    java.util.List<Double> vector = java.util.Collections.nCopies(384, 0.1);
                    byte[] body =
                            json.writeValueAsBytes(
                                    java.util.Map.of(
                                            "model",
                                            "granite-embedding-97m-multilingual-r2",
                                            "data",
                                            java.util.List.of(
                                                    java.util.Map.of(
                                                            "index", 0, "embedding", vector))));
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                    exchange.close();
                });
        EmbeddingProperties config = new EmbeddingProperties();
        config.setBuiltinEndpoint(endpoint("/builtin"));
        KnowledgeMapper mapper = mock(KnowledgeMapper.class);
        when(mapper.vectorAvailable()).thenReturn(1);
        IdentityService identity = authorizedIdentity();
        EmbeddingSettingsService service =
                new EmbeddingSettingsService(config, identity, mapper, json);
        ReflectionTestUtils.setField(service, "directory", directory.toString());
        EmbeddingSettingsDTO input = new EmbeddingSettingsDTO();
        input.setSource("builtin");
        input.setBuiltinModelId("granite-embedding-97m-multilingual-r2");
        input.setEndpoint("https://attacker.invalid/embeddings");
        input.setDimensions(2);
        input.setSecret("fixture-not-forwarded");
        input.setExternalAuthorized(true);
        java.util.Map<String, Object> tested = service.update(input, false);
        assertEquals(384, tested.get("testedDimensions"));
        assertFalse(config.isEnabled());
        assertFalse(Files.exists(directory.resolve("settings.json")));
        assertEquals("query", json.readTree(request.get()).path("input_type").asText());
        service.update(input, true);
        assertEquals("builtin", config.getSource());
        assertEquals("local", config.getProvider());
        EmbeddingService embedding = new EmbeddingService(config, mapper, json);
        assertEquals(
                1,
                embedding.embed(java.util.List.of("知识索引快照"), false, embedding.modelKey()).size());
        assertEquals("document", json.readTree(request.get()).path("input_type").asText());
        assertEquals(endpoint("/builtin"), config.getEndpoint());
        assertEquals(384, config.getDimensions());
        assertFalse(config.isExternalAuthorized());
        assertEquals("", config.getSecretFile());
        EmbeddingProperties restored = new EmbeddingProperties();
        EmbeddingSettingsService next =
                new EmbeddingSettingsService(restored, identity, mapper, json);
        ReflectionTestUtils.setField(next, "directory", directory.toString());
        restored.setBuiltinEndpoint(endpoint("/moved/v1/embeddings"));
        next.load();
        assertEquals(endpoint("/moved/v1/embeddings"), restored.getEndpoint());
        assertEquals("", restored.getSecretFile());
        assertEquals("builtin", next.get().get("source"));
        assertEquals(input.getBuiltinModelId(), restored.getBuiltinModelId());
        input.setRevision(1);
        input.setBuiltinModelId("arbitrary-model-path");
        assertThrows(ApiException.class, () -> service.update(input, true));
        assertEquals(1, service.get().get("revision"));
    }

    /**
     * 安装目录状态只来自可信服务且维度须匹配；管理动作撤销时禁止读取目录。
     *
     * @throws Exception 隔离HTTP服务失败时测试失败
     */
    @Test
    void builtinCatalogDistinguishesInstalledAndOffline() throws Exception {
        server.createContext(
                "/prefix/v1/models",
                exchange -> {
                    byte[] body =
                            "{\"data\":[{\"id\":\"granite-embedding-97m-multilingual-r2\",\"installed\":true,\"loaded\":false,\"dimensions\":384}]}"
                                    .getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                    exchange.close();
                });
        EmbeddingProperties config = new EmbeddingProperties();
        config.setBuiltinEndpoint(endpoint("/prefix/v1/embeddings"));
        IdentityService identity = authorizedIdentity();
        EmbeddingSettingsService service =
                new EmbeddingSettingsService(
                        config, identity, mock(KnowledgeMapper.class), new ObjectMapper());
        java.util.List<java.util.Map<String, Object>> rows = service.models();
        assertEquals(3, rows.size());
        assertEquals(true, rows.get(0).get("installed"));
        assertEquals(false, rows.get(1).get("installed"));
        server.stop(0);
        assertEquals("服务未连接", service.models().get(0).get("status"));
        doThrow(new ApiException(403, "FORBIDDEN", "权限已撤销"))
                .when(identity)
                .require("embedding.configure");
        assertThrows(ApiException.class, service::models);
    }

    /**
     * 仅旧默认本机Granite归类内置；凭证、自建地址和不同模型均保持自定义，原文件不改写。
     *
     * @throws Exception 隔离设置读写或序列化失败时验收失败
     */
    @Test
    void legacyLocalConfigurationMigrationIsNarrow() throws Exception {
        ObjectMapper json = new ObjectMapper();
        EmbeddingSettingsDTO input = new EmbeddingSettingsDTO();
        input.setProvider("openai-compatible");
        input.setDimensions(384);
        input.setEnabled(true);
        for (String variant : java.util.List.of("default", "secret", "endpoint", "model")) {
            input.setEndpoint(
                    variant.equals("endpoint")
                            ? "http://127.0.0.1:19091/v1/embeddings"
                            : "http://127.0.0.1:19090/v1/embeddings");
            input.setModel(
                    variant.equals("model")
                            ? "custom-granite"
                            : "granite-embedding-97m-multilingual-r2");
            byte[] original =
                    json.writeValueAsBytes(
                            java.util.Map.of(
                                    "settings",
                                    input,
                                    "secretFile",
                                    variant.equals("secret") ? "/private/credential.key" : ""));
            Files.write(directory.resolve("settings.json"), original);
            EmbeddingProperties config = new EmbeddingProperties();
            EmbeddingSettingsService service =
                    new EmbeddingSettingsService(
                            config, authorizedIdentity(), mock(KnowledgeMapper.class), json);
            ReflectionTestUtils.setField(service, "directory", directory.toString());
            service.load();
            assertEquals(
                    variant.equals("default") ? "builtin" : "custom", service.get().get("source"));
            assertArrayEquals(original, Files.readAllBytes(directory.resolve("settings.json")));
        }
    }
}
