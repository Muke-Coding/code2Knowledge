package com.code2knowledge.mcp.service;

import com.code2knowledge.knowledge.domain.vo.KnowledgeEntryVO;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** MCP公开投影适配器；检索返回摘要，详情保留业务条件和引用，不读证据列，不推断业务审核或运行通过。 */
@Component
@Profile("platform")
@RequiredArgsConstructor
public class McpResultPresenter {
    /** 解析已发布的脱敏业务JSON；损坏投影拒绝输出，不回退原始正文。 */
    private final ObjectMapper json;

    /**
     * @param row 已授权且不含证据列的条目
     * @param collection 局部查询集合UUID，跨库时由条目携带
     * @param detail true返回完整公开业务字段，false仅摘要
     * @param query 本次检索词，空串表示未提供
     * @return 版本、引用、三类独立状态及公开业务内容，不含原始body字符串和重复source_meta
     * @throws IllegalStateException 已发布投影损坏，禁止输出未经解析的文本
     */
    public Map<String, Object> present(
            KnowledgeEntryVO row, String collection, boolean detail, String query) {
        JsonNode root;
        try {
            root = json.readTree(row.getBody());
        } catch (Exception error) {
            throw new IllegalStateException("已发布知识投影不可用");
        }
        JsonNode item = root.path("item"), meta = root.path("source_meta");
        Map<String, Object> value = new LinkedHashMap<>();
        value.put(
                "collectionId",
                row.getCollectionId().isEmpty() ? collection : row.getCollectionId());
        if (!row.getCollectionName().isEmpty())
            value.put("collectionName", row.getCollectionName());
        value.put("releaseId", row.getReleaseId());
        value.put("packageId", row.getPackageId());
        value.put("originReleaseId", row.getOriginReleaseId());
        value.put("entryKey", row.getEntryKey());
        value.put("knowledgeId", row.getKnowledgeId());
        value.put("kind", row.getKind());
        value.put("title", row.getTitle());
        value.put("assetPath", row.getAssetPath());
        Map<String, Object> qualification = new LinkedHashMap<>();
        qualification.put("publication", "PUBLISHED");
        qualification.put("reportedCodeStatus", item.path("status").asText("UNKNOWN"));
        qualification.put(
                "reportedBusinessReview",
                item.path("review_status").asText(meta.path("review_status").asText("UNKNOWN")));
        qualification.put("runtimeValidation", "NOT_ESTABLISHED_BY_PUBLICATION");
        value.put("qualification", qualification);
        if (detail) {
            value.put("content", item);
            Map<String, Object> provenance = new LinkedHashMap<>();
            provenance.put(
                    "sourceAvailability",
                    meta.path("sources").isArray() && !meta.path("sources").isEmpty()
                            ? "REPORTED"
                            : "NOT_RECORDED");
            provenance.put("sources", meta.path("sources"));
            provenance.put("generatedAt", meta.path("generated_at"));
            provenance.put("checkedScope", item.path("checked_scope"));
            provenance.put("applicability", item.path("applicability"));
            value.put("provenance", provenance);
        } else {
            String summary = summary(item, row.getTitle());
            value.put("summary", summary.length() > 320 ? summary.substring(0, 320) : summary);
            value.put("summaryTruncated", summary.length() > 320);
            value.put(
                    "matchBasis",
                    !query.isEmpty()
                                    && row.getTitle()
                                            .toLowerCase(Locale.ROOT)
                                            .contains(query.toLowerCase(Locale.ROOT))
                            ? "TITLE_LITERAL"
                            : "RETRIEVAL_RANK");
            value.put("nextTool", "get_knowledge");
        }
        return value;
    }

    /**
     * 按业务语义选择摘要，流程保留范围与触发条件；无可用字段时使用条目标题。
     *
     * @param item 公开条目，不读取独立证据
     * @param title 非空展示标题
     * @return 未截断摘要，不推断缺失业务内容
     */
    private String summary(JsonNode item, String title) {
        for (String field : Arrays.asList("desc", "content", "meaning")) {
            String text = item.path(field).asText("").trim();
            if (!text.isEmpty()) return text;
        }
        String scope = item.path("scope").asText("").trim();
        String trigger = item.path("trigger").asText("").trim();
        String text = scope + (scope.isEmpty() || trigger.isEmpty() ? "" : "；") + trigger;
        return text.isEmpty() ? title : text;
    }
}
