package com.code2knowledge.mainbot.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.source.service.SourceService;
import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 解析工具参数并校验工单定义。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
class MainbotToolArguments {
    /** 来源读取。 */
    private final SourceService sources;

    /** 参数与投影序列化。 */
    private final ObjectMapper json;

    /**
     * @param raw 固定草稿定义 @return 反序列化后的业务输入，未知字段拒绝。
     */
    AnalysisCreateDTO definition(Object raw) {
        try {
            Map<String, Object> input =
                    json.convertValue(raw, new TypeReference<Map<String, Object>>() {});
            exact(
                    input,
                    "systemId",
                    "name",
                    "product",
                    "domain",
                    "scope",
                    "documentsChoice",
                    "sources",
                    "deviceId",
                    "requestId",
                    "agentId");
            if (input.get("sources") instanceof List<?>) {
                List<?> sourceList = (List<?>) input.get("sources");
                for (Object source : sourceList) {
                    Map<String, Object> fields =
                            json.convertValue(source, new TypeReference<Map<String, Object>>() {});
                    exact(
                            fields,
                            "sourceId",
                            "revision",
                            "alias",
                            "branch",
                            "paths",
                            "directorySelectionId");
                }
            }
            return json.convertValue(input, AnalysisCreateDTO.class);
        } catch (IllegalArgumentException error) {
            throw new ApiException(400, "INVALID_TOOL_ARGUMENTS", "工单参数无效");
        }
    }

    /**
     * @param value 已授权公开VO @return 固定JSON对象。
     */
    Map<String, Object> object(Object value) {
        return json.convertValue(value, new TypeReference<Map<String, Object>>() {});
    }

    /**
     * @param args 工具参数 @param names 允许字段 @throws ApiException 未知字段拒绝。
     */
    void exact(Map<String, Object> args, String... names) {
        if (!new HashSet<>(Arrays.asList(names)).containsAll(args.keySet())) invalid();
    }

    /**
     * @param args 参数 @param key 必填字段 @return 非空字符串。
     */
    String text(Map<String, Object> args, String key) {
        String value = optional(args, key);
        if (value.isBlank()) invalid();
        return value;
    }

    /**
     * @param args 参数 @param key 可选字段 @return 字符串，缺省空串。
     */
    String optional(Map<String, Object> args, String key) {
        Object value = args.get(key);
        if (value == null) return "";
        if (!(value instanceof String)) invalid();
        return (String) value;
    }

    /**
     * @param args 参数 @param key 必填版本 @return 明确提供的非负整数。
     */
    int requiredInteger(Map<String, Object> args, String key) {
        if (!args.containsKey(key)) invalid();
        return integer(args, key, 0);
    }

    /**
     * @param args 参数 @param key 数字字段 @param fallback 缺省值 @return 非负整数。
     */
    int integer(Map<String, Object> args, String key, int fallback) {
        Object value = args.get(key);
        if (value == null) return fallback;
        if (!(value instanceof Number)
                || ((Number) value).doubleValue() != ((Number) value).intValue()
                || ((Number) value).intValue() < 0) invalid();
        return ((Number) value).intValue();
    }

    /**
     * @throws ApiException 参数无效，不执行写入。
     */
    void invalid() {
        throw new ApiException(400, "INVALID_TOOL_ARGUMENTS", "工具参数缺失或格式不正确");
    }
}
