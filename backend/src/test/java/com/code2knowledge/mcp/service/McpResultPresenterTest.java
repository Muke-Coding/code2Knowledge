package com.code2knowledge.mcp.service;

import static org.junit.jupiter.api.Assertions.*;

import com.code2knowledge.knowledge.domain.vo.KnowledgeEntryVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** MCP摘要与证据状态投影验收；不把发布、自报VERIFIED或测试记录自动升级为业务与运行通过。 */
class McpResultPresenterTest {
    /** 无外部服务的公开结果投影器。 */
    private final McpResultPresenter presenter = new McpResultPresenter(new ObjectMapper());

    /**
     * @param body 已发布公开业务JSON，不含私有证据列
     * @return 固定版本合成条目，无真实企业数据
     */
    private KnowledgeEntryVO row(String body) {
        return new KnowledgeEntryVO(
                "release",
                "rules#one",
                "RULE:one",
                "rules",
                "退款规则",
                "domains/rules.yaml",
                body,
                "package",
                "origin",
                "",
                "");
    }

    /** 摘要明确标记截断，详情仍完整保留条件与例外；未知状态不猜测，源码引用不等于已读源码。 */
    @Test
    void summaryAndDetailKeepDifferentResponsibilities() {
        String description = "业务内容".repeat(100);
        String body =
                "{\"item\":{\"desc\":\""
                        + description
                        + "\",\"applicability\":{\"limitations\":[\"仅测试范围\"]}},\"source_meta\":{\"sources\":[{\"repository\":\"repo\",\"commit\":\"commit\"}]}}";
        Map<String, Object> summary = presenter.present(row(body), "collection", false, "退款");
        assertEquals(320, ((String) summary.get("summary")).length());
        assertEquals(true, summary.get("summaryTruncated"));
        assertFalse(summary.containsKey("provenance"));
        assertFalse(summary.containsKey("body"));
        assertEquals("collection", summary.get("collectionId"));
        Map<?, ?> qualification = (Map<?, ?>) summary.get("qualification");
        assertEquals("UNKNOWN", qualification.get("reportedCodeStatus"));
        assertEquals("UNKNOWN", qualification.get("reportedBusinessReview"));
        assertEquals("NOT_ESTABLISHED_BY_PUBLICATION", qualification.get("runtimeValidation"));
        Map<String, Object> detail = presenter.present(row(body), "collection", true, "");
        assertTrue(detail.get("content").toString().contains(description));
        assertTrue(detail.get("provenance").toString().contains("仅测试范围"));
        assertThrows(
                IllegalStateException.class,
                () -> presenter.present(row("malformed"), "collection", true, ""));
    }

    /** 术语释义与流程触发条件可发现；历史缺失溯源明确标记，不能编造仓库版本。 */
    @Test
    void semanticSummariesAndMissingProvenanceAreExplicit() {
        assertEquals(
                "短信通知",
                presenter
                        .present(row("{\"item\":{\"meaning\":\"短信通知\"}}"), "collection", false, "")
                        .get("summary"));
        assertEquals(
                "验证码；用户申请",
                presenter
                        .present(
                                row("{\"item\":{\"scope\":\"验证码\",\"trigger\":\"用户申请\"}}"),
                                "collection",
                                false,
                                "")
                        .get("summary"));
        Map<?, ?> provenance =
                (Map<?, ?>)
                        presenter
                                .present(row("{\"item\":{}}"), "collection", true, "")
                                .get("provenance");
        assertEquals("NOT_RECORDED", provenance.get("sourceAvailability"));
    }
}
