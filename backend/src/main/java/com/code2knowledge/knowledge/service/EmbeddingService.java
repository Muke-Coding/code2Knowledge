package com.code2knowledge.knowledge.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.knowledge.config.EmbeddingProperties;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermission;
import java.time.Duration;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 专用部署的嵌入适配；只接收剥离证据的业务JSON，不调用设备模型，不记录请求/响应/密钥，未配置明确不可用。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class EmbeddingService {
    /** 完整部署设置；每次网络调用捕获完整快照，避免向量跨模型混用。 */
    private final EmbeddingProperties config;

    /** 向量扩展能力检测，不在无扩展库执行vector SQL。 */
    private final KnowledgeMapper mapper;

    /** 固定响应JSON解析，不执行返回内容。 */
    private final ObjectMapper json;

    /**
     * @return 管理员显式启用且PG扩展存在；不代表端点连通或语义质量
     */
    public boolean configured() {
        synchronized (config) {
            return config.isEnabled()
                    && ("local".equals(config.getProvider())
                            || "openai-compatible".equals(config.getProvider())
                            || config.isExternalAuthorized())
                    && mapper.vectorAvailable() == 1;
        }
    }

    /**
     * @return 不含地址和模型密钥的能力说明；未连通模型不称就绪
     */
    public Map<String, Object> status() {
        synchronized (config) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("keyword", true);
            result.put("semanticConfigured", configured());
            result.put("modelValidated", false);
            result.put("provider", config.getProvider());
            result.put("model", config.getModel());
            result.put("dimensions", config.getDimensions());
            result.put("configurationKey", modelKey());
            result.put(
                    "message", configured() ? "已配置语义检索，质量须用企业验收集验证" : "语义检索未配置；可使用中文关键词、流程和映射查询");
            return result;
        }
    }

    /**
     * @return 固定模型与维度标识，仅用于索引一致性，不返回凭证
     */
    public String modelKey() {
        synchronized (config) {
            try {
                String identity =
                        config.getProvider()
                                + "\n"
                                + config.getEndpoint()
                                + "\n"
                                + config.getModel()
                                + "\n"
                                + config.getDimensions()
                                + "\n"
                                + config.getTextVersion()
                                + "\n"
                                + config.isSendDimensions();
                if ("builtin".equals(config.getSource()))
                    identity +=
                            "\n"
                                    + BuiltinEmbeddingService.identity(
                                            config.getBuiltinModelId(), json);
                return "v2:" + KnowledgeTextService.hash(identity);
            } catch (Exception failure) {
                throw new IllegalStateException("索引配置身份不可用");
            }
        }
    }

    /**
     * @param texts 1至16条已剥离证据业务文本，单条最多64KiB
     * @return 顺序与输入一致的有限向量；无结果不返回伪向量
     * @throws ApiException 未配置503、输入400或适配失败503，不回传模型底层内容
     */
    public List<String> embed(List<String> texts) {
        return embed(texts, false);
    }

    /**
     * @param texts 已清洗的业务文本，最多16条，不含源码证据
     * @param query 是否为用户查询；用于Gemini和Voyage区分查询及文档用途
     * @return 与输入顺序一致的有限非零向量
     * @throws ApiException 未授权外发、未配置、网络失败或返回契约无效时拒绝
     */
    public List<String> embed(List<String> texts, boolean query) {
        return embed(texts, query, null);
    }

    /**
     * @param texts 已剥离证据的业务文本，最多16条
     * @param query 是否为查询用途
     * @param expectedModelKey 索引要求的模型身份；null允许使用当前配置快照
     * @return 对应完整配置快照的向量；不混用模型
     * @throws ApiException 配置已切换409，未配置或模型失败503
     */
    public List<String> embed(List<String> texts, boolean query, String expectedModelKey) {
        EmbeddingProperties fixed = new EmbeddingProperties();
        synchronized (config) {
            fixed.setSource(config.getSource());
            fixed.setBuiltinModelId(config.getBuiltinModelId());
            fixed.setEnabled(config.isEnabled());
            fixed.setEndpoint(config.getEndpoint());
            fixed.setModel(config.getModel());
            fixed.setDimensions(config.getDimensions());
            fixed.setProvider(config.getProvider());
            fixed.setSecretFile(config.getSecretFile());
            fixed.setExternalAuthorized(config.isExternalAuthorized());
            fixed.setAuthenticationRequired(config.isAuthenticationRequired());
            fixed.setSendDimensions(config.isSendDimensions());
            fixed.setTextVersion(config.getTextVersion());
        }
        // 仅短锁捕获完整配置，模型IO使用独立快照；慢模型不阻塞知识发布和配置元数据读取。
        EmbeddingService snapshot = new EmbeddingService(fixed, mapper, json);
        if (expectedModelKey != null && !expectedModelKey.equals(snapshot.modelKey()))
            throw new ApiException(409, "INDEX_CONFIG_CHANGED", "模型配置已切换，请重新检索或构建索引");
        return snapshot.embedSnapshot(texts, query);
    }

    /**
     * @param texts 已校验业务文本列表，不含源码证据
     * @param query 是否为查询用途
     * @return 当前私有配置快照生成的完整向量，不读取后续管理修改
     * @throws ApiException 网络、授权或返回契约失败时拒绝
     */
    private List<String> embedSnapshot(List<String> texts, boolean query) {
        if (!configured()) throw new ApiException(503, "SEMANTIC_UNAVAILABLE", "语义检索未配置");
        if (texts == null
                || texts.isEmpty()
                || texts.size() > 16
                || texts.stream()
                        .anyMatch(
                                text ->
                                        text == null
                                                || text.getBytes(StandardCharsets.UTF_8).length
                                                        > 65536))
            throw new ApiException(400, "EMBEDDING_INPUT_LIMIT", "知识单元超过嵌入预算，请按业务单元整理");
        try {
            URI endpoint = URI.create(config.getEndpoint());
            boolean loopback =
                    "http".equals(endpoint.getScheme())
                            && Arrays.asList("127.0.0.1", "[::1]").contains(endpoint.getHost());
            if ((!"https".equals(endpoint.getScheme()) && !loopback)
                    || endpoint.getHost() == null
                    || endpoint.getUserInfo() != null
                    || endpoint.getQuery() != null
                    || endpoint.getFragment() != null
                    || config.getDimensions() < 1
                    || config.getDimensions() > 4096
                    || config.getModel().isEmpty()
                    || modelKey().length() > 120) throw new IllegalStateException();
            // 兼容协议也可能指向公网，不能通过更换provider名称绕过管理员外发授权。
            if (!config.isExternalAuthorized()) {
                for (java.net.InetAddress address :
                        java.net.InetAddress.getAllByName(endpoint.getHost())) {
                    byte[] bytes = address.getAddress();
                    boolean uniqueLocal = bytes.length == 16 && (bytes[0] & 0xfe) == 0xfc;
                    if (!address.isLoopbackAddress()
                            && !address.isSiteLocalAddress()
                            && !uniqueLocal)
                        throw new ApiException(
                                503, "EXTERNAL_EMBEDDING_NOT_AUTHORIZED", "外部嵌入服务尚未获管理员授权");
                }
            }
            String provider = config.getProvider();
            if (!Arrays.asList(
                            "local", "openai-compatible", "openai", "dashscope", "gemini", "voyage")
                    .contains(provider)) throw new IllegalStateException();
            String secret = "";
            if (config.isAuthenticationRequired()) {
                Path file = Paths.get(config.getSecretFile());
                if (!file.isAbsolute()
                        || Files.isSymbolicLink(file)
                        || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
                        || Files.size(file) > 8192) throw new IllegalStateException();
                Set<PosixFilePermission> permissions =
                        Files.getPosixFilePermissions(file, LinkOption.NOFOLLOW_LINKS);
                for (PosixFilePermission permission : permissions)
                    if (permission.name().startsWith("GROUP_")
                            || permission.name().startsWith("OTHERS_"))
                        throw new IllegalStateException();
                secret = new String(Files.readAllBytes(file), StandardCharsets.UTF_8).trim();
                if (secret.isEmpty() || secret.matches(".*\\s.*"))
                    throw new IllegalStateException();
            } else if (!"openai-compatible".equals(provider) && !"local".equals(provider))
                throw new IllegalStateException();
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("model", config.getModel());
            if ("gemini".equals(provider)) {
                List<Object> requests = new ArrayList<>();
                for (String text : texts) {
                    Map<String, Object> part = new LinkedHashMap<>();
                    part.put("text", text);
                    Map<String, Object> content = new LinkedHashMap<>();
                    content.put("parts", Collections.singletonList(part));
                    Map<String, Object> request = new LinkedHashMap<>();
                    request.put(
                            "model",
                            config.getModel().startsWith("models/")
                                    ? config.getModel()
                                    : "models/" + config.getModel());
                    request.put("content", content);
                    request.put("taskType", query ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT");
                    if (config.isSendDimensions())
                        request.put("outputDimensionality", config.getDimensions());
                    requests.add(request);
                }
                payload.clear();
                payload.put("requests", requests);
            } else {
                payload.put("input", texts);
                if ("local".equals(provider))
                    payload.put("input_type", query ? "query" : "document");
                if (config.isSendDimensions()) payload.put("dimensions", config.getDimensions());
                if ("voyage".equals(provider)) {
                    payload.remove("dimensions");
                    if (config.isSendDimensions())
                        payload.put("output_dimension", config.getDimensions());
                    payload.put("input_type", query ? "query" : "document");
                    payload.put("truncation", false);
                }
            }
            // 使用JDK11 HttpClient及JDK21
            // shutdownNow释放连接线程，最低JDK21，避免后台构建累积网络线程。关闭重定向，连接5秒/包含完整正文的整体截止20秒，不复用浏览器Cookie。
            HttpClient client =
                    HttpClient.newBuilder()
                            .connectTimeout(Duration.ofSeconds(5))
                            .followRedirects(HttpClient.Redirect.NEVER)
                            .build();
            try {
                HttpRequest.Builder requestBuilder =
                        HttpRequest.newBuilder(endpoint)
                                .timeout(Duration.ofSeconds(20))
                                .header("Content-Type", "application/json");
                if (!secret.isEmpty())
                    requestBuilder.header(
                            "gemini".equals(provider) ? "x-goog-api-key" : "Authorization",
                            "gemini".equals(provider) ? secret : "Bearer " + secret);
                HttpRequest request =
                        requestBuilder
                                .POST(
                                        HttpRequest.BodyPublishers.ofString(
                                                json.writeValueAsString(payload)))
                                .build();
                java.util.concurrent.CompletableFuture<HttpResponse<byte[]>> pending =
                        client.sendAsync(request, info -> new EmbeddingBodySubscriber());
                HttpResponse<byte[]> response;
                try {
                    response = pending.get(20, java.util.concurrent.TimeUnit.SECONDS);
                } finally {
                    if (!pending.isDone()) pending.cancel(true);
                }
                if (response.statusCode() == 413)
                    throw new ApiException(503, "EMBEDDING_CONTEXT_LIMIT", "模型上下文不足，当前片段需要继续拆分");
                if (response.statusCode() != 200) throw new IllegalStateException();
                JsonNode data =
                        json.readTree(response.body())
                                .path("gemini".equals(provider) ? "embeddings" : "data");
                if (!data.isArray() || data.size() != texts.size())
                    throw new IllegalStateException();
                List<String> result = new ArrayList<>(Collections.nCopies(texts.size(), null));
                int sequence = 0;
                for (JsonNode item : data) {
                    int index =
                            "gemini".equals(provider) ? sequence++ : item.path("index").asInt(-1);
                    if (index < 0 || index >= result.size() || result.get(index) != null)
                        throw new IllegalStateException();
                    result.set(
                            index,
                            vector(
                                    item.path("gemini".equals(provider) ? "values" : "embedding"),
                                    config.getDimensions()));
                }
                return result;
            } finally {
                client.shutdownNow();
            }
        } catch (ApiException error) {
            throw error;
        } catch (Exception error) {
            if (error instanceof InterruptedException) Thread.currentThread().interrupt();
            throw new ApiException(503, "EMBEDDING_FAILED", "专用嵌入服务不可用或返回格式不符");
        }
    }

    /**
     * @param values 模型数值数组
     * @param dimensions 精确维度
     * @return 经过有限值/维度/非零校验的pgvector字面量，仅作为SQL绑定参数
     * @throws IllegalArgumentException 格式或数值无效
     */
    public static String vector(JsonNode values, int dimensions) {
        if (!values.isArray() || values.size() != dimensions)
            throw new IllegalArgumentException("向量维度不符");
        StringBuilder result = new StringBuilder("[");
        double norm = 0;
        for (int index = 0; index < values.size(); index++) {
            if (!values.get(index).isNumber()) throw new IllegalArgumentException("向量不是数值");
            double value = values.get(index).asDouble();
            if (Double.isNaN(value) || Double.isInfinite(value) || Math.abs(value) > 1e10)
                throw new IllegalArgumentException("向量无效");
            norm += value * value;
            if (index > 0) result.append(',');
            result.append(value);
        }
        if (norm == 0) throw new IllegalArgumentException("零向量无效");
        return result.append(']').toString();
    }
}
