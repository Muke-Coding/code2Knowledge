package com.code2knowledge.knowledge.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** 业务索引文本投影；只供平台发布与嵌入使用，排除证据、定位和维护字段，不读取仓库。 */
public final class KnowledgeTextService {
    /** 与业务语义无关或另行授权的字段，不进入向量和关键词文本。 */
    private static final Set<String> OMIT =
            new HashSet<>(
                    Arrays.asList(
                            "id",
                            "source_meta",
                            "evidence",
                            "snippet",
                            "snippets",
                            "code",
                            "source_code",
                            "excerpt",
                            "excerpts",
                            "raw",
                            "raw_content",
                            "prompt",
                            "signature",
                            "sha256",
                            "hash",
                            "digest",
                            "schema_version",
                            "created_at",
                            "updated_at",
                            "review_status",
                            "path",
                            "file",
                            "repository",
                            "line",
                            "line_start",
                            "line_end"));

    /** 禁止实例化无状态文本工具。 */
    private KnowledgeTextService() {}

    /**
     * @param value 已剥离证据的业务JSON，不为空
     * @return 可供检索的自然语言文本；无语义字段时为空串
     */
    public static String project(JsonNode value) {
        StringBuilder text = new StringBuilder();
        append(value, text);
        return text.toString().trim();
    }

    /**
     * @param value 当前业务字段
     * @param text 当前条目的累积文本，不跨包复用
     */
    private static void append(JsonNode value, StringBuilder text) {
        if (value.isObject()) {
            value.fields()
                    .forEachRemaining(
                            field -> {
                                String key = field.getKey().toLowerCase(java.util.Locale.ROOT);
                                if (!OMIT.contains(key)
                                        && !key.endsWith("_id")
                                        && !key.endsWith("_ids")) append(field.getValue(), text);
                            });
        } else if (value.isArray()) {
            for (JsonNode child : value) append(child, text);
        } else if (value.isTextual()) {
            text.append(value.asText()).append('\n');
        } else if (value.isNumber() || value.isBoolean()) text.append(value.asText()).append('\n');
    }

    /**
     * @param value 业务文本或配置身份，不为空
     * @return UTF8文本SHA256十六进制，不记录正文
     */
    public static String hash(String value) {
        try {
            byte[] digest =
                    MessageDigest.getInstance("SHA-256")
                            .digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder();
            for (byte item : digest) result.append(String.format("%02x", item & 255));
            return result.toString();
        } catch (java.security.NoSuchAlgorithmException failure) {
            throw new IllegalStateException("标准摘要不可用");
        }
    }
}
