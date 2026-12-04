package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;

import com.code2knowledge.mcp.domain.entity.McpEndpointDO;
import com.code2knowledge.mcp.service.McpAccessService;
import com.code2knowledge.platform.config.PlatformApplication;
import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport;
import io.modelcontextprotocol.spec.McpSchema;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;

/** 官方SDK客户端与真实Servlet互操作验收；合成发布投影只验证协议/权限，不代表真实模型知识质量。独立上下文关闭调度器避免跨测试对象存储。 */
@SpringBootTest(
        classes = PlatformApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("platform")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class McpIT {
    /** 随机本地HTTP端口，不占用开发服务。 */
    @LocalServerPort private int port;

    /** 测试专用建数SQL，不进入生产Mapper。 */
    @Autowired private JdbcTemplate database;

    /** 当前凭证服务用于摘要验证，不建立浏览器身份。 */
    @Autowired private McpAccessService access;

    /** 公开协议结果JSON解析，不读取或打印令牌。 */
    @Autowired private com.fasterxml.jackson.databind.ObjectMapper json;

    /**
     * @param token 本测试高熵凭证，不打印
     * @return 官方无状态Streamable HTTP客户端，调用方必须关闭
     */
    private McpSyncClient client(String token) {
        HttpClientStreamableHttpTransport transport =
                HttpClientStreamableHttpTransport.builder("http://127.0.0.1:" + port)
                        .endpoint("/mcp")
                        .openConnectionOnStartup(false)
                        .customizeRequest(
                                builder -> builder.header("Authorization", "Bearer " + token))
                        .build();
        return McpClient.sync(transport).requestTimeout(Duration.ofSeconds(10)).build();
    }

    /**
     * @param authorization Bearer或空串
     * @param origin 浏览器来源或空串
     * @param body 请求正文
     * @return 原始HTTP状态，不输出正文或凭证
     * @throws Exception HTTP连接失败
     */
    private int post(String authorization, String origin, String body) throws Exception {
        HttpRequest.Builder builder =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/mcp"))
                        .header("Content-Type", "application/json")
                        .header("Accept", "application/json, text/event-stream")
                        .POST(HttpRequest.BodyPublishers.ofString(body));
        if (!authorization.isEmpty()) builder.header("Authorization", authorization);
        if (!origin.isEmpty()) builder.header("Origin", origin);
        try (HttpClient http = HttpClient.newHttpClient()) {
            return http.send(builder.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
        }
    }

    /**
     * @param result 官方SDK工具结果，不含凭证
     * @return 可断言的结构化业务结果
     * @throws Exception 工具错误或JSON损坏
     */
    private com.fasterxml.jackson.databind.JsonNode payload(McpSchema.CallToolResult result)
            throws Exception {
        assertFalse(Boolean.TRUE.equals(result.isError()));
        return json.readTree(((McpSchema.TextContent) result.content().get(0)).text());
    }

    /**
     * 官方initialize/list/call完成；范围拒绝、证据隔离、错误输入、轮换与撤销即时生效，Origin和正文预算不能绕过。
     *
     * @throws Exception 夹具或断言失败
     */
    @Test
    void realClientScopeAndCredentialLifecycle() throws Exception {
        String tenant =
                database.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
        String owner =
                database.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String id = UUID.randomUUID().toString(),
                collection = UUID.randomUUID().toString(),
                release = UUID.randomUUID().toString();
        String candidate = UUID.randomUUID().toString(),
                review = UUID.randomUUID().toString(),
                device = UUID.randomUUID().toString();
        String token =
                "c2k_mcp_" + Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[32]);
        database.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at) VALUES(?,?,?,0,'MCP合成设备','test','test','1',?,now()+interval '1 hour')",
                device,
                tenant,
                owner,
                UUID.randomUUID().toString());
        database.update(
                "INSERT INTO c2k_candidate(id,tenant_id,owner_id,device_id,request_id,digest,archive_sha256,archive_bytes,report) VALUES(?,?,?,?,?,? ,?,1,'{}')",
                candidate,
                tenant,
                owner,
                device,
                UUID.randomUUID().toString(),
                "a".repeat(64),
                "b".repeat(64));
        database.update(
                "INSERT INTO c2k_review(id,tenant_id,candidate_id,digest,submitter_id,reviewer_id,method,request_id,state) VALUES(?,?,?,?,?,?,'SELF',?,'CONFIRMED')",
                review,
                tenant,
                candidate,
                "a".repeat(64),
                owner,
                owner,
                UUID.randomUUID().toString());
        database.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant,
                collection);
        database.update(
                "INSERT INTO c2k_knowledge_release(id,tenant_id,collection_id,candidate_id,review_id,digest,actor_id,expected_revision,state) VALUES(?,?,?,?,?,?,?,0,'READY')",
                release,
                tenant,
                collection,
                candidate,
                review,
                "a".repeat(64),
                owner);
        database.update(
                "UPDATE c2k_knowledge_collection SET active_release_id=? WHERE id=?",
                release,
                collection);
        database.update(
                "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence) VALUES(?,'rules#one','RULE:one','rules','退款规则','domains/rules.yaml','{\"item\":{\"desc\":\"退款金额必须为正\"}}','PROTECTED_MCP_EVIDENCE')",
                release);
        database.update(
                "INSERT INTO c2k_mcp_endpoint(id,tenant_id,name,token_hash,tools,expires_at) VALUES(?,?,?,?,'[\"search_knowledge\",\"get_knowledge\"]',now()+interval '1 hour')",
                id,
                tenant,
                "合成客户端",
                McpAccessService.hash(token));
        database.update(
                "INSERT INTO c2k_mcp_collection(tenant_id,endpoint_id,collection_id) VALUES(?,?,?)",
                tenant,
                id,
                collection);
        database.update(
                "UPDATE c2k_knowledge_entry SET package_id=?, origin_release_id=? WHERE release_id=?",
                candidate,
                release,
                release);
        database.update(
                "UPDATE c2k_knowledge_entry SET body=? WHERE release_id=? AND entry_key='rules#one'",
                "{\"item\":{\"id\":\"RULE:one\",\"desc\":\"退款金额必须为正\",\"status\":\"VERIFIED\",\"review_status\":\"pending\",\"applicability\":{\"conditions\":[\"仅退款\"]},\"tests\":{\"executions\":[]}},\"source_meta\":{\"review_status\":\"pending\",\"sources\":[{\"repository\":\"fixture\",\"commit\":\"fixed-commit\"}]}}",
                release);
        database.update(
                "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence,package_id,origin_release_id) VALUES(?,'mapping#one','RULE:one','rule_mappings','精确映射','mappings/rules.yaml','{\"item\":{\"rule_id\":\"RULE:one\",\"graph_nodes\":[\"FUNC:shared\"]}}','',?,?)",
                release,
                candidate,
                release);
        database.update(
                "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence,package_id,origin_release_id) VALUES(?,'mapping#unrelated','RULE:unrelated','rule_mappings','无关映射','mappings/rules.yaml','{\"item\":{\"rule_id\":\"RULE:unrelated\",\"graph_nodes\":[\"FUNC:shared\"]}}','',?,?)",
                release,
                candidate,
                release);
        database.update(
                "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence,package_id,origin_release_id) VALUES(?,'node#shared','FUNC:shared','nodes','共享函数','graph/main.yaml','{\"item\":{\"id\":\"FUNC:shared\",\"path\":\"src/Refund.java\"}}','',?,?)",
                release,
                candidate,
                release);
        assertEquals(401, post("", "", "{}"));
        assertEquals(401, post("Bearer device-token", "", "{}"));
        assertEquals(403, post("Bearer " + token, "https://untrusted.example", "{}"));
        assertEquals(413, post("Bearer " + token, "", "x".repeat(32769)));
        try (McpSyncClient client = client(token)) {
            assertEquals("code2knowledge", client.initialize().serverInfo().name());
            assertEquals(4, client.listTools().tools().size());
            McpSchema.CallToolResult searchResult =
                    client.callTool(
                            new McpSchema.CallToolRequest(
                                    "search_knowledge",
                                    Map.of(
                                            "collectionId",
                                            collection,
                                            "query",
                                            "退款",
                                            "mode",
                                            "keyword",
                                            "kind",
                                            "rules")));
            com.fasterxml.jackson.databind.JsonNode search = payload(searchResult);
            assertEquals("2.0", search.path("schemaVersion").asText());
            com.fasterxml.jackson.databind.JsonNode hit = search.path("items").get(0);
            assertFalse(hit.has("body"));
            assertFalse(hit.has("content"));
            assertFalse(hit.has("source_meta"));
            assertEquals("TITLE_LITERAL", hit.path("matchBasis").asText());
            assertEquals(
                    "pending", hit.path("qualification").path("reportedBusinessReview").asText());
            assertEquals(
                    "NOT_ESTABLISHED_BY_PUBLICATION",
                    hit.path("qualification").path("runtimeValidation").asText());
            McpSchema.CallToolResult detailed =
                    client.callTool(
                            new McpSchema.CallToolRequest(
                                    "get_knowledge",
                                    Map.of(
                                            "collectionId",
                                            collection,
                                            "key",
                                            hit.path("entryKey").asText(),
                                            "releaseId",
                                            release)));
            assertEquals("EXACT_ENTRY_KEY", payload(detailed).path("method").asText());
            com.fasterxml.jackson.databind.JsonNode detail = payload(detailed).path("items").get(0);
            assertEquals(
                    "仅退款",
                    detail.path("content")
                            .path("applicability")
                            .path("conditions")
                            .get(0)
                            .asText());
            assertEquals(
                    "fixed-commit",
                    detail.path("provenance").path("sources").get(0).path("commit").asText());
            assertFalse(detailed.content().toString().contains("PROTECTED_MCP_EVIDENCE"));
            assertTrue(
                    Boolean.TRUE.equals(
                            client.callTool(
                                            new McpSchema.CallToolRequest(
                                                    "get_knowledge",
                                                    Map.of(
                                                            "collectionId",
                                                            collection,
                                                            "key",
                                                            "rules#one",
                                                            "releaseId",
                                                            UUID.randomUUID().toString())))
                                    .isError()));
            // 临时只增加追溯工具到当前合成身份，后续未授权追溯断言前恢复。
            database.update(
                    "UPDATE c2k_mcp_endpoint SET tools='[\"search_knowledge\",\"get_knowledge\",\"trace_implementation\"]' WHERE id=?",
                    id);
            com.fasterxml.jackson.databind.JsonNode traced =
                    payload(
                            client.callTool(
                                    new McpSchema.CallToolRequest(
                                            "trace_implementation",
                                            Map.of(
                                                    "collectionId",
                                                    collection,
                                                    "knowledgeId",
                                                    "RULE:one",
                                                    "packageId",
                                                    candidate,
                                                    "releaseId",
                                                    release))));
            assertEquals("EXACT_DIRECT_MAPPING", traced.path("method").asText());
            assertEquals(2, traced.path("items").size());
            assertTrue(traced.toString().contains("src/Refund.java"));
            assertFalse(traced.toString().contains("RULE:unrelated"));
            assertTrue(traced.path("nextPage").isNull());
            // 超过一页的直接节点可完整翻页；共享函数不能引入无关规则。
            java.util.List<String> nodeIds = new java.util.ArrayList<>();
            for (int index = 0; index < 25; index++) {
                String nodeId = "FUNC:page:" + index;
                nodeIds.add(nodeId);
                database.update(
                        "INSERT INTO c2k_knowledge_entry(release_id,entry_key,knowledge_id,kind,title,asset_path,body,evidence,package_id,origin_release_id) VALUES(?,?,?,'nodes',?,'graph/main.yaml','{\"item\":{}}','',?,?)",
                        release,
                        "node#page:" + index,
                        nodeId,
                        nodeId,
                        candidate,
                        release);
            }
            database.update(
                    "UPDATE c2k_knowledge_entry SET body=? WHERE release_id=? AND entry_key='mapping#one'",
                    json.writeValueAsString(
                            Map.of("item", Map.of("rule_id", "RULE:one", "graph_nodes", nodeIds))),
                    release);
            com.fasterxml.jackson.databind.JsonNode firstPage =
                    payload(
                            client.callTool(
                                    new McpSchema.CallToolRequest(
                                            "trace_implementation",
                                            Map.of(
                                                    "collectionId",
                                                    collection,
                                                    "knowledgeId",
                                                    "RULE:one",
                                                    "packageId",
                                                    candidate))));
            assertEquals(20, firstPage.path("items").size());
            assertEquals(2, firstPage.path("nextPage").asInt());
            com.fasterxml.jackson.databind.JsonNode secondPage =
                    payload(
                            client.callTool(
                                    new McpSchema.CallToolRequest(
                                            "trace_implementation",
                                            Map.of(
                                                    "collectionId",
                                                    collection,
                                                    "knowledgeId",
                                                    "RULE:one",
                                                    "packageId",
                                                    candidate,
                                                    "page",
                                                    2))));
            assertEquals(6, secondPage.path("items").size());
            assertTrue(secondPage.path("nextPage").isNull());

            database.update(
                    "UPDATE c2k_mcp_endpoint SET tools='[\"search_knowledge\",\"get_knowledge\"]' WHERE id=?",
                    id);
            // 单库默认混合查询必须有可用模型和索引；此权限场景未配置模型，明确选择关键词。
            assertTrue(
                    Boolean.TRUE.equals(
                            client.callTool(
                                            new McpSchema.CallToolRequest(
                                                    "search_knowledge",
                                                    Map.of(
                                                            "collectionId",
                                                            collection,
                                                            "query",
                                                            "退款")))
                                    .isError()));
            McpSchema.CallToolResult found =
                    client.callTool(
                            new McpSchema.CallToolRequest(
                                    "search_knowledge",
                                    Map.of(
                                            "collectionId",
                                            collection,
                                            "query",
                                            "退款",
                                            "mode",
                                            "keyword")));
            assertFalse(Boolean.TRUE.equals(found.isError()));
            String text = found.content().toString();
            assertTrue(text.contains("退款规则"));
            assertTrue(text.contains(release));
            assertFalse(text.contains("PROTECTED_MCP_EVIDENCE"));
            McpSchema.CallToolResult all =
                    client.callTool(
                            new McpSchema.CallToolRequest(
                                    "search_knowledge", Map.of("query", "退款")));
            assertFalse(Boolean.TRUE.equals(all.isError()));
            assertTrue(all.content().toString().contains(release));
            assertFalse(all.content().toString().contains("PROTECTED_MCP_EVIDENCE"));
            assertTrue(
                    client.callTool(
                                    new McpSchema.CallToolRequest(
                                            "search_knowledge",
                                            Map.of("collectionId", UUID.randomUUID().toString())))
                            .isError());
            assertTrue(
                    client.callTool(
                                    new McpSchema.CallToolRequest(
                                            "trace_implementation",
                                            Map.of(
                                                    "collectionId",
                                                    collection,
                                                    "knowledgeId",
                                                    "RULE:one")))
                            .isError());
            assertTrue(
                    client.callTool(
                                    new McpSchema.CallToolRequest(
                                            "search_knowledge",
                                            Map.of("collectionId", collection, "page", -1)))
                            .isError());
            assertTrue(
                    client.callTool(
                                    new McpSchema.CallToolRequest(
                                            "get_knowledge",
                                            Map.of("collectionId", collection, "key", "absent")))
                            .isError());
        }
        assertTrue(
                database.queryForObject(
                                "SELECT count(*) FROM c2k_audit WHERE tenant_id=? AND actor_id=? AND event='mcp.search_knowledge.ok' AND target_id=?",
                                Integer.class,
                                tenant,
                                id,
                                collection)
                        > 0);
        String rotated =
                "c2k_mcp_"
                        + Base64.getUrlEncoder()
                                .withoutPadding()
                                .encodeToString(
                                        UUID.randomUUID()
                                                .toString()
                                                .substring(0, 32)
                                                .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        database.update(
                "UPDATE c2k_mcp_endpoint SET token_hash=?,revision=revision+1 WHERE id=?",
                McpAccessService.hash(rotated),
                id);
        assertEquals(401, post("Bearer " + token, "", "{}"));
        McpEndpointDO authenticated = access.authenticate(McpAccessService.hash(rotated));
        assertEquals(id, authenticated.getId());
        database.update("UPDATE c2k_mcp_endpoint SET enabled=false WHERE id=?", id);
        assertEquals(401, post("Bearer " + rotated, "", "{}"));
    }
}
