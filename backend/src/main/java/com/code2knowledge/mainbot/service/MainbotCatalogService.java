package com.code2knowledge.mainbot.service;

import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 固定主助手工具目录；模型只得到声明参数，未知字段由工具服务再次拒绝，不支持任意HTTP或审核决定。 */
@Service
@Profile("platform")
public class MainbotCatalogService {
    /**
     * @return 标准MCP工具目录，不包含设备身份。
     */
    public Map<String, Object> catalog() {
        List<Map<String, Object>> tools = new ArrayList<>();
        add(tools, "list_systems", "列出当前成员获准查看的系统", Map.of());
        add(
                tools,
                "list_repositories",
                "分页查看当前系统仓库元数据；代码由设备本地工具读取",
                fields("page", number(), "keyword", string()));
        add(tools, "get_system_overview", "当前系统信息与知识库归属", Map.of());
        add(tools, "list_devices", "列出本人设备，不读取其他成员设备", Map.of());
        add(
                tools,
                "list_workorders",
                "分页列出本人当前系统工单",
                fields("page", number(), "keyword", string()));
        add(tools, "get_workorder", "读取本人工单", fields("workorderId", string()), "workorderId");
        add(tools, "get_execution_status", "读取本人执行实际状态", fields("taskId", string()), "taskId");
        add(
                tools,
                "get_execution_logs",
                "分页读取已授权执行日志",
                fields("taskId", string(), "after", number(), "attemptId", string()),
                "taskId");
        add(
                tools,
                "list_artifacts",
                "读取候选摘要与文件清单，传candidateId或taskId",
                fields("candidateId", string(), "taskId", string()));
        add(
                tools,
                "read_artifact",
                "读取当前系统私有成果文件",
                fields("candidateId", string(), "path", string()),
                "candidateId",
                "path");
        add(
                tools,
                "list_reviewers",
                "分页列出成果可指定的审核人",
                fields("candidateId", string(), "keyword", string(), "page", number()),
                "candidateId");
        add(tools, "get_review_status", "查询审核状态，不审核或驳回", fields("reviewId", string()), "reviewId");
        add(
                tools,
                "list_knowledge_updates",
                "列出当前系统已发布知识包的检查状态，读取真实 packageId、name、originReleaseId 及 checkedAt。未检查不等于无变化。",
                Map.of());
        add(
                tools,
                "check_knowledge_updates",
                "提议在本会话设备对单个已发布知识包检查仓库变化，不调用逆向模型；Web 确认后才执行。参数来自 list_knowledge_updates。",
                fields("packageId", string(), "packageName", string(), "originReleaseId", string()),
                "packageId",
                "packageName",
                "originReleaseId");
        add(
                tools,
                "update_knowledge",
                "仅针对当前 CHANGED 的包提议创建并执行增量工单；须逐包确认，使用 list_knowledge_updates 返回的原始版本和检查时间，不自动审核或发布。",
                fields(
                        "packageId",
                        string(),
                        "packageName",
                        string(),
                        "originReleaseId",
                        string(),
                        "checkedAt",
                        string()),
                "packageId",
                "packageName",
                "originReleaseId",
                "checkedAt");
        add(tools, "get_publish_status", "查询当前系统知识发布和索引状态", Map.of());
        add(
                tools,
                "search_knowledge",
                "检索当前系统已发布业务知识",
                fields("query", string(), "page", number(), "kind", string()),
                "query");
        add(
                tools,
                "get_business_flow",
                "检索当前系统已发布业务流程",
                fields("query", string(), "page", number()),
                "query");
        add(
                tools,
                "get_knowledge",
                "读取精确已发布条目和版本，引用releaseId及entryKey",
                fields("key", string(), "releaseId", string()),
                "key",
                "releaseId");
        add(
                tools,
                "trace_implementation",
                "读取精确条目的直接代码证据，要求独立证据阅读权限",
                fields("key", string(), "releaseId", string()),
                "key",
                "releaseId");
        Map<String, Object> ref =
                fields(
                        "sourceId",
                        string(),
                        "revision",
                        number(),
                        "alias",
                        string(),
                        "branch",
                        string(),
                        "paths",
                        Map.of("type", "array", "items", string()),
                        "directorySelectionId",
                        string());
        Map<String, Object> definition =
                fields(
                        "name",
                        string(),
                        "scope",
                        string(),
                        "product",
                        string(),
                        "domain",
                        string(),
                        "documentsChoice",
                        Map.of("type", "string", "enum", List.of("INCLUDE", "NONE")),
                        "sources",
                        Map.of(
                                "type",
                                "array",
                                "items",
                                schema(ref, "sourceId", "revision", "alias")));
        add(
                tools,
                "create_workorders",
                "提议批量创建工单草稿；返回待确认单，必须等待用户在Web确认，不能声称已创建",
                fields(
                        "workorders",
                        Map.of(
                                "type",
                                "array",
                                "minItems",
                                1,
                                "items",
                                schema(definition, "name", "scope", "documentsChoice", "sources"))),
                "workorders");
        add(
                tools,
                "start_workorder",
                "提议开始逆向，需用户确认，当前工单revision必须来自读取结果",
                fields("workorderId", string(), "revision", number()),
                "workorderId",
                "revision");
        add(
                tools,
                "cancel_execution",
                "提议取消当前执行，需用户确认",
                fields("taskId", string(), "revision", number()),
                "taskId",
                "revision");
        add(
                tools,
                "retry_execution",
                "提议重试失败执行，需用户确认，不自动重复任务",
                fields("taskId", string(), "revision", number()),
                "taskId",
                "revision");
        add(
                tools,
                "submit_review",
                "提议提交成果审核，reviewerId先由list_reviewers选择；Web确认才提交",
                fields("candidateId", string(), "reviewerId", string()),
                "candidateId",
                "reviewerId");
        add(
                tools,
                "publish_knowledge",
                "提议发布审核确认成果；Web确认才构建发布，不自动确认审核",
                fields(
                        "reviewId",
                        string(),
                        "revision",
                        number(),
                        "packageId",
                        string(),
                        "packageName",
                        string()),
                "reviewId",
                "revision");
        return Map.of("tools", tools);
    }

    /**
     * @return 字符串字段声明。
     */
    private Map<String, Object> string() {
        return Map.of("type", "string");
    }

    /**
     * @return 非负整数字段声明。
     */
    private Map<String, Object> number() {
        return Map.of("type", "integer", "minimum", 0);
    }

    /**
     * @param values 字段名及Schema成对排列 @return 有序字段集合。
     */
    private Map<String, Object> fields(Object... values) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < values.length; i += 2) result.put((String) values[i], values[i + 1]);
        return result;
    }

    /**
     * @param properties 字段 @param required 必填名称 @return 严格对象Schema。
     */
    private Map<String, Object> schema(Map<String, Object> properties, String... required) {
        return Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "properties",
                properties,
                "required",
                List.of(required));
    }

    /**
     * @param tools 目录 @param name 工具名 @param description 行为及边界 @param properties 参数 @param required
     *     必填字段 @return 无返回值。
     */
    private void add(
            List<Map<String, Object>> tools,
            String name,
            String description,
            Map<String, Object> properties,
            String... required) {
        tools.add(
                Map.of(
                        "name",
                        name,
                        "description",
                        description,
                        "inputSchema",
                        schema(properties, required)));
    }
}
