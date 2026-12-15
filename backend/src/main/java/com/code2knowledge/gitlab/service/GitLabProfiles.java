package com.code2knowledge.gitlab.service;

import com.code2knowledge.common.exception.ApiException;
import com.fasterxml.jackson.databind.*;
import java.net.URI;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermission;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 部署维护的企业GitLab白名单；浏览器不能指定目标URL、令牌或私有文件路径，配置变化需重启部署。 */
@Service
@Profile("platform")
public class GitLabProfiles {
    /** 可信部署配置，仅服务内部使用，不序列化秘密。 */
    private final JsonNode profiles;

    /** 仅来自部署环境的连接令牌，独立于可列出的连接摘要。 */
    private final JsonNode tokens;

    /**
     * @param file 部署JSON绝对路径，空串表示未配置
     * @param credentials 环境变量中的连接ID到令牌的JSON对象，未配置可为空
     * @param json 固定JSON解析器
     * @throws Exception 字段、权限或URL非法时拒绝启动
     */
    public GitLabProfiles(
            @Value("${C2K_GITLAB_PROFILES_FILE:}") String file,
            @Value("${C2K_GITLAB_TOKENS:}") String credentials,
            ObjectMapper json)
            throws Exception {
        try {
            tokens = credentials.isEmpty() ? json.createObjectNode() : json.readTree(credentials);
        } catch (Exception ignored) {
            // JSON解析器异常可能包含原文，不能将部署令牌带入启动日志。
            throw new IllegalStateException("GitLab令牌环境变量须为连接ID到令牌的JSON对象");
        }
        if (tokens == null || !tokens.isObject())
            throw new IllegalStateException("GitLab令牌环境变量须为连接ID到令牌的JSON对象");
        profiles = file.isEmpty() ? json.createArrayNode() : json.readTree(readPrivate(file));
        if (!profiles.isArray()) throw new IllegalStateException("GitLab连接清单须为数组");
        Set<String> ids = new HashSet<>();
        for (JsonNode p : profiles) {
            Set<String> fields = new HashSet<>();
            p.fieldNames().forEachRemaining(fields::add);
            if (!fields.equals(
                            new HashSet<>(
                                    Arrays.asList("id", "name", "tenantId", "url", "writeEnabled")))
                    || !p.path("id").asText().matches("[A-Za-z0-9_-]{1,80}")
                    || !ids.add(p.path("id").asText())
                    || !p.path("name").isTextual()
                    || p.path("name").asText().isBlank()
                    || !p.path("tenantId").asText().matches("[a-fA-F0-9-]{36}")
                    || !p.path("writeEnabled").isBoolean())
                throw new IllegalStateException(
                        "GitLab部署连接字段不完整或重复；请移除旧tokenFile字段并配置C2K_GITLAB_TOKENS");
            token(p);
            URI uri = URI.create(p.path("url").asText());
            if (uri.getHost() == null
                    || uri.getUserInfo() != null
                    || uri.getQuery() != null
                    || uri.getFragment() != null
                    || !("https".equals(uri.getScheme())
                            || ("http".equals(uri.getScheme())
                                    && Arrays.asList("127.0.0.1", "[::1]").contains(uri.getHost())))
                    || !uri.getPath().matches("(?:/[A-Za-z0-9_-]+)*"))
                throw new IllegalStateException("GitLab须为HTTPS实例地址；数字回环HTTP仅用于隔离测试");
        }
    }

    /**
     * @param tenant 当前身份企业UUID
     * @return 非秘密连接摘要，无配置为空列表
     */
    public List<Map<String, Object>> list(String tenant) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (JsonNode p : profiles)
            if (tenant.equals(p.path("tenantId").asText())) {
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", p.path("id").asText());
                row.put("name", p.path("name").asText());
                row.put("writeEnabled", p.path("writeEnabled").asBoolean());
                result.add(row);
            }
        return result;
    }

    /**
     * @param tenant 当前企业
     * @param id 连接标识
     * @return 本企业可信配置，仅服务使用
     * @throws ApiException 未配置或跨企业404
     */
    public JsonNode get(String tenant, String id) {
        for (JsonNode p : profiles)
            if (tenant.equals(p.path("tenantId").asText()) && id.equals(p.path("id").asText()))
                return p;
        throw new ApiException(404, "GITLAB_PROFILE_UNAVAILABLE", "GitLab连接未配置或不属于当前企业");
    }

    /**
     * @param profile 已授权配置
     * @return 部署环境令牌，不记录或返回浏览器，轮换须重建后端容器
     * @throws IllegalStateException 对应连接令牌缺失或含非法字符
     */
    public String token(JsonNode profile) {
        JsonNode credential = tokens.path(profile.path("id").asText());
        String value = credential.asText();
        if (!credential.isTextual()
                || value.isEmpty()
                || value.chars().anyMatch(c -> c <= 32 || c >= 127))
            throw new IllegalStateException("GitLab连接令牌缺失或无效，请检查C2K_GITLAB_TOKENS");
        return value;
    }

    /**
     * @param file 部署指定的绝对私有文件
     * @return 最多16KiB字节，不跟随文件链接
     * @throws Exception 链接、宽权限、属主或路径非法
     */
    private byte[] readPrivate(String file) throws Exception {
        Path path = Paths.get(file);
        if (!path.isAbsolute()
                || Files.isSymbolicLink(path)
                || !Files.isRegularFile(path)
                || Files.size(path) > 16384) throw new IllegalStateException("GitLab私有配置文件无效");
        if (Files.getFileStore(path).supportsFileAttributeView("posix")) {
            for (PosixFilePermission permission : Files.getPosixFilePermissions(path))
                if (permission.name().startsWith("GROUP_")
                        || permission.name().startsWith("OTHERS_"))
                    throw new IllegalStateException("GitLab私有文件权限须为600");
            if (!Files.getOwner(path)
                    .equals(Files.getOwner(Paths.get(System.getProperty("user.home")))))
                throw new IllegalStateException("GitLab私有文件须归部署用户所有");
        }
        return Files.readAllBytes(path);
    }
}
