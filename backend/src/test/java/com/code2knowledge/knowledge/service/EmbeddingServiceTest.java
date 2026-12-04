package com.code2knowledge.knowledge.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.knowledge.config.EmbeddingProperties;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;

/** 专用嵌入适配的隔离HTTP测试；仅验证鉴权、顺序、维度与失败关闭，不把合成数字当真实语义质量。 */
class EmbeddingServiceTest {
    /**
     * 未显式启用不联网；数值格式、维度和零向量拒绝，不接受字符串伪向量。
     *
     * @throws Exception JSON夹具解析失败
     */
    @Test
    void disabledAndNumericValidation() throws Exception {
        KnowledgeMapper mapper = mock(KnowledgeMapper.class);
        ObjectMapper json = new ObjectMapper();
        EmbeddingService service = new EmbeddingService(new EmbeddingProperties(), mapper, json);
        assertFalse(service.configured());
        assertThrows(ApiException.class, () -> service.embed(Collections.singletonList("合成问题")));
        verifyNoInteractions(mapper);
        assertEquals("[1.0,2.0]", EmbeddingService.vector(json.readTree("[1,2]"), 2));
        assertThrows(
                IllegalArgumentException.class,
                () -> EmbeddingService.vector(json.readTree("[0,0]"), 2));
        assertThrows(
                IllegalArgumentException.class,
                () -> EmbeddingService.vector(json.readTree("[1]"), 2));
        assertThrows(
                IllegalArgumentException.class,
                () -> EmbeddingService.vector(json.readTree("[\"1\",2]"), 2));
    }

    /**
     * 回环端点收到专用Bearer与仅业务文本，返回倒序index仍准确排序；维度错误失败，不回传原响应。
     *
     * @throws Exception 隔离HTTP或临时文件失败
     */
    @Test
    void explicitEndpointOrderAndFailure() throws Exception {
        Path root = Files.createTempDirectory("c2k-embedding-");
        Path secret = root.resolve("secret");
        Files.write(secret, "synthetic-embedding-token".getBytes(StandardCharsets.UTF_8));
        Files.setPosixFilePermissions(
                secret, java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        ObjectMapper json = new ObjectMapper();
        server.createContext(
                "/embeddings",
                exchange -> {
                    byte[] result;
                    try {
                        assertEquals(
                                "Bearer synthetic-embedding-token",
                                exchange.getRequestHeaders().getFirst("Authorization"));
                        com.fasterxml.jackson.databind.JsonNode request =
                                json.readTree(exchange.getRequestBody());
                        assertEquals("合成规则", request.path("input").get(0).asText());
                        result =
                                "{\"data\":[{\"index\":1,\"embedding\":[0,1]},{\"index\":0,\"embedding\":[1,0]}]}"
                                        .getBytes(StandardCharsets.UTF_8);
                        exchange.sendResponseHeaders(200, result.length);
                        exchange.getResponseBody().write(result);
                    } finally {
                        exchange.close();
                    }
                });
        server.start();
        try {
            KnowledgeMapper mapper = mock(KnowledgeMapper.class);
            when(mapper.vectorAvailable()).thenReturn(1);
            EmbeddingProperties config = new EmbeddingProperties();
            config.setEnabled(true);
            config.setEndpoint("http://127.0.0.1:" + server.getAddress().getPort() + "/embeddings");
            config.setModel("fixture");
            config.setDimensions(2);
            config.setSecretFile(secret.toString());
            EmbeddingService service = new EmbeddingService(config, mapper, json);
            assertEquals(
                    Arrays.asList("[1.0,0.0]", "[0.0,1.0]"),
                    service.embed(Arrays.asList("合成规则", "合成流程")));
            config.setDimensions(3);
            assertThrows(ApiException.class, () -> service.embed(Arrays.asList("合成规则", "合成流程")));
        } finally {
            server.stop(0);
            Files.deleteIfExists(secret);
            Files.deleteIfExists(root);
        }
    }

    /**
     * 官方供应商的文档/查询用途、维度参数和响应顺序独立适配；外部授权关闭时不得发请求。
     *
     * @throws Exception 合成服务、临时凭证或断言失败，finally回收全部本机资源
     */
    @Test
    void officialProviderContractsAndExternalAuthorization() throws Exception {
        ObjectMapper json = new ObjectMapper();
        Path root = Files.createTempDirectory("c2k-provider-test-");
        Path secret = root.resolve("key");
        Files.writeString(secret, "synthetic-provider-key");
        Files.setPosixFilePermissions(
                secret, java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));
        java.util.concurrent.atomic.AtomicReference<com.fasterxml.jackson.databind.JsonNode>
                captured = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<String> header =
                new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicBoolean gemini =
                new java.util.concurrent.atomic.AtomicBoolean();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/embed",
                exchange -> {
                    try {
                        captured.set(json.readTree(exchange.getRequestBody()));
                        header.set(
                                exchange.getRequestHeaders()
                                        .getFirst(
                                                gemini.get() ? "x-goog-api-key" : "Authorization"));
                        byte[] bytes =
                                (gemini.get()
                                                ? "{\"embeddings\":[{\"values\":[1,2]}]}"
                                                : "{\"data\":[{\"index\":0,\"embedding\":[1,2]}]}")
                                        .getBytes(StandardCharsets.UTF_8);
                        exchange.sendResponseHeaders(200, bytes.length);
                        exchange.getResponseBody().write(bytes);
                    } finally {
                        exchange.close();
                    }
                });
        server.start();
        try {
            KnowledgeMapper mapper = mock(KnowledgeMapper.class);
            when(mapper.vectorAvailable()).thenReturn(1);
            for (String provider : Arrays.asList("openai", "dashscope", "gemini", "voyage")) {
                EmbeddingProperties config = new EmbeddingProperties();
                config.setEnabled(true);
                config.setProvider(provider);
                config.setEndpoint("http://127.0.0.1:" + server.getAddress().getPort() + "/embed");
                config.setSecretFile(secret.toString());
                config.setModel("fixture");
                config.setDimensions(2);
                config.setSendDimensions(true);
                EmbeddingService service = new EmbeddingService(config, mapper, json);
                assertFalse(service.configured());
                captured.set(null);
                assertThrows(
                        ApiException.class,
                        () -> service.embed(Collections.singletonList("合成知识"), true));
                assertNull(captured.get());
                config.setExternalAuthorized(true);
                gemini.set("gemini".equals(provider));
                assertEquals(
                        Collections.singletonList("[1.0,2.0]"),
                        service.embed(Collections.singletonList("合成知识"), true));
                if (gemini.get()) {
                    assertEquals("synthetic-provider-key", header.get());
                    assertEquals(
                            "RETRIEVAL_QUERY",
                            captured.get().path("requests").get(0).path("taskType").asText());
                    assertEquals(
                            2,
                            captured.get()
                                    .path("requests")
                                    .get(0)
                                    .path("outputDimensionality")
                                    .asInt());
                } else {
                    assertEquals("Bearer synthetic-provider-key", header.get());
                    if ("voyage".equals(provider)) {
                        assertEquals("query", captured.get().path("input_type").asText());
                        assertEquals(2, captured.get().path("output_dimension").asInt());
                        assertFalse(captured.get().path("truncation").asBoolean());
                    } else assertEquals(2, captured.get().path("dimensions").asInt());
                }
                String old = service.modelKey();
                config.setEndpoint(config.getEndpoint() + "/other");
                assertNotEquals(old, service.modelKey());
            }
        } finally {
            server.stop(0);
            Files.deleteIfExists(secret);
            Files.deleteIfExists(root);
        }
    }

    /** 同维模型热切换后旧模型身份拒绝生成查询向量，不调用任何数据库或网络能力。 */
    @Test
    void expectedModelIdentityRejectsSameDimensionModelChange() {
        EmbeddingProperties config = new EmbeddingProperties();
        config.setModel("first");
        KnowledgeMapper mapper = mock(KnowledgeMapper.class);
        EmbeddingService service = new EmbeddingService(config, mapper, new ObjectMapper());
        String key = service.modelKey();
        config.setModel("second");
        assertThrows(
                ApiException.class,
                () -> service.embed(Collections.singletonList("业务问题"), true, key));
        verifyNoInteractions(mapper);
    }
}
