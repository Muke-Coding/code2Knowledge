package com.code2knowledge.knowledge.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.config.EmbeddingProperties;
import com.code2knowledge.knowledge.domain.dto.EmbeddingSettingsDTO;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 私有化单平台模型设置；原子文件持久化且无数据库长事务，配置以短锁原子切换，网络测试使用独立快照，历史索引按模型身份隔离。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class EmbeddingSettingsService {
    /** 现行部署配置，短锁捕获快照，网络测试不得持有该锁。 */
    private final EmbeddingProperties config;

    /** 每个接口实时核验成员启用和独立管理动作。 */
    private final IdentityService identity;

    /** 向量扩展检测，用于真实连接测试。 */
    private final KnowledgeMapper mapper;

    /** 私有设置序列化器；响应始终显式白名单。 */
    private final ObjectMapper json;

    /** 私有部署目录，不允许Web指定文件路径。 */
    @Value("${c2k.embedding.settings-directory:.local/platform-embedding}")
    private String directory;

    /** 受本实例互斥保护的单平台设置版本，不是集合版本。 */
    private int revision;

    /** 已保存配置最近通过验证的模型身份；不表示当前服务持续在线。 */
    private String validatedKey = "";

    /** 启动加载已原子保存设置；损坏时拒绝启动，避免静默回退外发目标。 */
    @PostConstruct
    public void load() {
        synchronized (config) {
            Path file = Paths.get(directory).toAbsolutePath().resolve("settings.json");
            if (!Files.exists(file)) return;
            try {
                if (Files.isSymbolicLink(file)) throw new IllegalStateException();
                com.fasterxml.jackson.databind.JsonNode saved =
                        json.readTree(Files.readAllBytes(file));
                EmbeddingSettingsDTO value =
                        json.treeToValue(saved.path("settings"), EmbeddingSettingsDTO.class);
                validatedKey = saved.path("validatedKey").asText("");
                revision = value.getRevision();
                // 仅迁移旧默认本机Granite：精确匹配部署端点、模型、维度且无凭证，不误识别自建兼容服务。
                if ("custom".equals(value.getSource())
                        && "openai-compatible".equals(value.getProvider())
                        && "http://127.0.0.1:19090/v1/embeddings".equals(value.getEndpoint())
                        && value.getEndpoint().equals(config.getBuiltinEndpoint())
                        && "granite-embedding-97m-multilingual-r2".equals(value.getModel())
                        && value.getDimensions() == 384
                        && !value.isAuthenticationRequired()
                        && !value.isExternalAuthorized()
                        && !value.isSendDimensions()
                        && saved.path("secretFile").asText().isEmpty()) {
                    value.setSource("builtin");
                    value.setBuiltinModelId(value.getModel());
                }
                if ("builtin".equals(value.getSource())) {
                    BuiltinEmbeddingService.resolve(value, config, json);
                    apply(config, value, "");
                } else {
                    apply(config, value, saved.path("secretFile").asText());
                }
            } catch (Exception failure) {
                throw new IllegalStateException("平台嵌入设置不可读取，请检查部署私有配置");
            }
        }
    }

    /**
     * 校验配置动作和部署企业归属，禁止其他企业改变共享推理目的地。
     *
     * @throws ApiException 身份或动作失效401/403、非部署归属企业403
     */
    private void requireConfiguration() {
        com.code2knowledge.identity.domain.entity.AccountDO actor =
                identity.require("embedding.configure");
        if (!config.getManagementTenantId().equals(actor.getTenantId()))
            throw new ApiException(403, "DEPLOYMENT_CONFIGURATION_FORBIDDEN", "当前企业不能管理部署模型配置");
    }

    /**
     * @return 当前管理设置白名单，无密钥和本机文件路径 @throws ApiException 无管理动作403
     */
    public Map<String, Object> get() {
        requireConfiguration();
        synchronized (config) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put(
                    "tested",
                    config.isEnabled()
                            && validatedKey.equals(
                                    new EmbeddingService(config, mapper, json).modelKey()));
            result.put("source", config.getSource());
            result.put("builtinModelId", config.getBuiltinModelId());
            result.put("revision", revision);
            result.put("enabled", config.isEnabled());
            result.put("provider", config.getProvider());
            result.put("endpoint", config.getEndpoint());
            result.put("model", config.getModel());
            result.put("dimensions", config.getDimensions());
            result.put("authenticationRequired", config.isAuthenticationRequired());
            result.put("externalAuthorized", config.isExternalAuthorized());
            result.put("sendDimensions", config.isSendDimensions());
            result.put("secretConfigured", !config.getSecretFile().isEmpty());
            return result;
        }
    }

    /**
     * @return 已注册内置模型及实际安装状态；当前会话须有embedding.configure，无下载和配置副作用 @throws ApiException 未授权403
     */
    public List<Map<String, Object>> models() {
        requireConfiguration();
        return BuiltinEmbeddingService.list(config, json);
    }

    /**
     * @param input 完整模型设置，secret为空保留已有，仅固定测试句发送给模型
     * @param save 是否在测试成功后保存并启用；仅测试不改变运行设置
     * @return 设置白名单及测试维度；不返回模型原响应或凭证
     * @throws ApiException 无权403、版本冲突409、输入400、测试或文件失败503；失败不修改运行设置
     */
    public Map<String, Object> update(EmbeddingSettingsDTO input, boolean save) {
        requireConfiguration();
        String oldEndpoint;
        String oldSecret;
        synchronized (config) {
            if (input == null || input.getRevision() != revision)
                throw new ApiException(409, "SETTINGS_CHANGED", "模型配置已变化，请重新加载");
            if ("builtin".equals(input.getSource()))
                BuiltinEmbeddingService.resolve(input, config, json);
            else if (!"custom".equals(input.getSource()))
                throw new ApiException(400, "INVALID_MODEL_SOURCE", "请选择系统内置或其他模型");
            else input.setBuiltinModelId("");
            if ((!"builtin".equals(input.getSource()) && "local".equals(input.getProvider()))
                    || !Arrays.asList(
                                    "local",
                                    "openai-compatible",
                                    "openai",
                                    "dashscope",
                                    "gemini",
                                    "voyage")
                            .contains(input.getProvider())
                    || input.getEndpoint() == null
                    || input.getModel() == null
                    || input.getModel().trim().isEmpty()
                    || input.getModel().length() > 200
                    || input.getEndpoint().length() > 2000
                    || input.getDimensions() < 1
                    || input.getDimensions() > 4096
                    || (input.getSecret() != null
                            && (input.getSecret().length() > 8192
                                    || input.getSecret().contains("\n")
                                    || input.getSecret().contains("\r"))))
                throw new ApiException(400, "INVALID_EMBEDDING_SETTINGS", "请检查模型、地址、维度和凭证");
            oldEndpoint = config.getEndpoint();
            oldSecret = config.getSecretFile();
        }
        // Web配置不再提供停用操作；任何提交均须真实验证，保存成功后自动启用。
        input.setEnabled(true);
        validateEndpoint(input.getEndpoint());
        boolean changedEndpoint = !Objects.equals(oldEndpoint, input.getEndpoint());
        if (input.isAuthenticationRequired()
                && (changedEndpoint || oldSecret.isEmpty())
                && (input.getSecret() == null || input.getSecret().isEmpty()))
            throw new ApiException(400, "NEW_ENDPOINT_SECRET_REQUIRED", "此接口地址需要重新输入专用凭证");
        Path temporary = null;
        Path newSecret = null;
        boolean saved = false;
        try {
            Path root = Paths.get(directory).toAbsolutePath();
            Files.createDirectories(root);
            if (Files.isSymbolicLink(root)) throw new IllegalStateException();
            privatePermissions(root, true);
            String secretPath =
                    changedEndpoint || "builtin".equals(input.getSource()) ? "" : oldSecret;
            if (input.getSecret() != null && !input.getSecret().isEmpty()) {
                newSecret = Files.createTempFile(root, "credential-", ".key");
                privatePermissions(newSecret, false);
                Files.write(newSecret, input.getSecret().getBytes(StandardCharsets.UTF_8));
                secretPath = newSecret.toString();
            }
            EmbeddingProperties proposed = new EmbeddingProperties();
            apply(proposed, input, secretPath);
            if (input.isEnabled())
                new EmbeddingService(proposed, mapper, json)
                        .embed(Collections.singletonList("供应链商品与库存业务检索测试"), true);
            // 测试与磁盘写入后再次核验当前身份；不把浏览器携带的旧权限作为授权依据。
            requireConfiguration();
            synchronized (config) {
                if (input.getRevision() != revision)
                    throw new ApiException(409, "SETTINGS_CHANGED", "模型配置已变化，请重新加载");
                if (save) {
                    EmbeddingSettingsDTO persisted =
                            json.convertValue(input, EmbeddingSettingsDTO.class);
                    persisted.setSecret(null);
                    persisted.setRevision(revision + 1);
                    Map<String, Object> payload = new LinkedHashMap<>();
                    payload.put("settings", persisted);
                    payload.put("secretFile", secretPath);
                    String testedKey =
                            input.isEnabled()
                                    ? new EmbeddingService(proposed, mapper, json).modelKey()
                                    : "";
                    payload.put("validatedKey", testedKey);
                    temporary = Files.createTempFile(root, "settings-", ".tmp");
                    privatePermissions(temporary, false);
                    Files.write(temporary, json.writeValueAsBytes(payload));
                    Files.move(
                            temporary,
                            root.resolve("settings.json"),
                            StandardCopyOption.ATOMIC_MOVE,
                            StandardCopyOption.REPLACE_EXISTING);
                    apply(config, persisted, secretPath);
                    validatedKey = testedKey;
                    revision++;
                    saved = true;
                }
                Map<String, Object> result = get();
                result.put("tested", input.isEnabled());
                result.put("testedDimensions", input.isEnabled() ? input.getDimensions() : 0);
                return result;
            }
        } catch (ApiException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new ApiException(
                    503, "EMBEDDING_SETTINGS_UNAVAILABLE", "模型连接或私有配置写入失败，请检查服务与部署目录权限");
        } finally {
            try {
                if (temporary != null) Files.deleteIfExists(temporary);
                if (!saved && newSecret != null) Files.deleteIfExists(newSecret);
            } catch (Exception ignored) {
                /* 不覆盖原失败；临时凭证仍处于私有目录，不进入日志。 */
            }
        }
    }

    /**
     * @param value 管理员提供的完整嵌入接口地址，不得携带凭证或查询参数
     * @throws ApiException URI结构无效400；测试前验证，避免凭证落盘和回显
     */
    private void validateEndpoint(String value) {
        try {
            java.net.URI uri = java.net.URI.create(value);
            boolean loopback =
                    "http".equals(uri.getScheme())
                            && Arrays.asList("127.0.0.1", "[::1]").contains(uri.getHost());
            if ((!"https".equals(uri.getScheme()) && !loopback)
                    || uri.getHost() == null
                    || uri.getUserInfo() != null
                    || uri.getQuery() != null
                    || uri.getFragment() != null) throw new IllegalArgumentException();
        } catch (Exception failure) {
            throw new ApiException(
                    400, "INVALID_EMBEDDING_ENDPOINT", "接口地址须为HTTPS或本机回环HTTP，且不含凭证、查询或片段");
        }
    }

    /**
     * @param target 私有部署路径 @param folder 是否为目录 @throws Exception
     *     权限设置失败；POSIX使用0700/0600，Windows依赖部署账号私有目录ACL
     */
    private void privatePermissions(Path target, boolean folder) throws Exception {
        if (Files.getFileStore(target).supportsFileAttributeView("posix"))
            Files.setPosixFilePermissions(
                    target, PosixFilePermissions.fromString(folder ? "rwx------" : "rw-------"));
    }

    /**
     * @param target 要切换的完整配置 @param input 已验证设置 @param secret 专用凭证文件路径，空串不使用 @throws
     *     IllegalArgumentException 设置不能复制时失败
     */
    private void apply(EmbeddingProperties target, EmbeddingSettingsDTO input, String secret) {
        target.setSource(input.getSource());
        target.setBuiltinModelId(input.getBuiltinModelId());
        target.setEnabled(input.isEnabled());
        target.setProvider(input.getProvider());
        target.setEndpoint(input.getEndpoint());
        target.setModel(input.getModel());
        target.setDimensions(input.getDimensions());
        target.setSecretFile(secret);
        target.setAuthenticationRequired(input.isAuthenticationRequired());
        target.setExternalAuthorized(input.isExternalAuthorized());
        target.setSendDimensions(input.isSendDimensions());
    }
}
