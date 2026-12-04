package com.code2knowledge.knowledge.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.knowledge.config.EmbeddingProperties;
import com.code2knowledge.knowledge.domain.dto.EmbeddingSettingsDTO;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;
import org.springframework.core.io.ClassPathResource;

/** 内置嵌入白名单与本机安装状态；不下载模型、不接收Web地址或模型路径，网络探测不持配置锁。 */
public final class BuiltinEmbeddingService {
    /** 禁止创建无配置目录服务；静态方法每次只使用显式配置。 */
    private BuiltinEmbeddingService() {}

    /**
     * @param json 平台JSON解析器 @return 随应用发布的模型白名单 @throws IllegalStateException 内置资源损坏时拒绝配置
     */
    private static JsonNode catalog(ObjectMapper json) {
        try (InputStream input =
                new ClassPathResource("builtin-embedding-models.json").getInputStream()) {
            return json.readTree(input);
        } catch (Exception failure) {
            throw new IllegalStateException("内置模型目录不可读取");
        }
    }

    /**
     * @param input 待验证配置；仅builtin分支调用 @param config 部署私有配置 @param json 平台解析器 @throws ApiException
     *     未注册模型400；忽略Web伪造地址、维度、凭证和外发标记
     */
    public static void resolve(
            EmbeddingSettingsDTO input, EmbeddingProperties config, ObjectMapper json) {
        JsonNode selected = null;
        for (JsonNode item : catalog(json))
            if (item.path("id").asText().equals(input.getBuiltinModelId())) selected = item;
        if (selected == null) throw new ApiException(400, "UNKNOWN_BUILTIN_MODEL", "请选择系统内置模型");
        input.setProvider("local");
        input.setEndpoint(config.getBuiltinEndpoint());
        input.setModel(selected.path("id").asText());
        input.setDimensions(selected.path("dimensions").asInt());
        input.setSecret(null);
        input.setAuthenticationRequired(false);
        input.setExternalAuthorized(false);
        input.setSendDimensions(false);
    }

    /**
     * @param modelId 白名单模型ID @param json 平台解析器 @return 模型前缀及目录契约摘要；目录变更使旧索引失效
     */
    public static String identity(String modelId, ObjectMapper json) {
        for (JsonNode item : catalog(json))
            if (item.path("id").asText().equals(modelId))
                return KnowledgeTextService.hash(item.toString());
        throw new IllegalStateException("内置模型不在部署目录中");
    }

    /**
     * @param config 当前配置，部署端点不由Web控制 @param json 平台解析器 @return
     *     所有白名单模型的真实安装/加载状态；服务断开时均不可用，不回显网络错误或路径
     */
    public static List<Map<String, Object>> list(EmbeddingProperties config, ObjectMapper json) {
        Map<String, JsonNode> installed = new HashMap<>();
        boolean reachable = false;
        // JDK11 HttpClient及JDK21 shutdownNow用于释放探测线程；最低JDK21，不跟随重定向，服务探测最多5秒。
        HttpClient client =
                HttpClient.newBuilder()
                        .connectTimeout(Duration.ofSeconds(2))
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .build();
        try {
            URI endpoint = URI.create(config.getBuiltinEndpoint());
            URI address = endpoint.resolve("models");
            HttpResponse<String> response =
                    client.send(
                            HttpRequest.newBuilder(address)
                                    .timeout(Duration.ofSeconds(5))
                                    .GET()
                                    .build(),
                            HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 200) {
                JsonNode body = json.readTree(response.body());
                if (body.path("data").isArray()) {
                    reachable = true;
                    for (JsonNode item : body.path("data"))
                        installed.put(item.path("id").asText(), item);
                }
            }
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
        } catch (Exception ignored) {
            /* 不把服务地址、路径和底层错误返回Web。 */
        } finally {
            client.shutdownNow();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (JsonNode item : catalog(json)) {
            String id = item.path("id").asText();
            JsonNode live = installed.get(id);
            boolean available =
                    live != null
                            && live.path("installed").asBoolean(false)
                            && live.path("dimensions").asInt() == item.path("dimensions").asInt();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", id);
            row.put("name", item.path("name").asText());
            row.put("dimensions", item.path("dimensions").asInt());
            row.put("installed", available);
            row.put("loaded", available && live.path("loaded").asBoolean(false));
            row.put("status", !reachable ? "服务未连接" : available ? "已安装" : "未安装");
            result.add(row);
        }
        return result;
    }
}
