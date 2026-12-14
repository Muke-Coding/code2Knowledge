package com.code2knowledge.knowledge.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.domain.vo.CandidateContentVO;
import com.code2knowledge.candidate.service.CandidateContentService;
import com.code2knowledge.knowledge.domain.entity.KnowledgeEntryDO;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 知识投影单元测试；只替代已验证资产读取，验证证据隔离、未知版本和损坏结构，不冒充原包或模型验收。 */
class KnowledgePackageServiceTest {
    /**
     * 超过SnakeYAML旧3MiB默认预算的合法资产仍可构建发布条目并预览，条目正文限制继续由既有投影控制。
     *
     * @throws Exception 合成解析或断言失败
     */
    @Test
    void largeYamlAssetBuildsAndPreviews() throws Exception {
        String yaml =
                "meta: {schema_version: '2.0'}\n#"
                        + "a".repeat(3200000)
                        + "\nrules:\n  - id: RULE:large\n    name: 大型业务资产\n    desc: 可读业务规则\n";
        assertEquals(1, build(yaml).size());
        CandidateContentService contents = mock(CandidateContentService.class);
        CandidateDO candidate = new CandidateDO();
        when(contents.read(candidate, "domains/rules.yaml"))
                .thenReturn(new CandidateContentVO("domains/rules.yaml", "a", yaml));
        assertTrue(
                new KnowledgePackageService(contents, new ObjectMapper())
                        .publishedFile(candidate, "domains/rules.yaml")
                        .contains("大型业务资产"));
    }

    /**
     * 多文件导出只读取一次原包，仍对每个文件校验摘要并过滤嵌套证据；在线单文件投影保持相同结果。
     *
     * @throws Exception 合成ZIP生成或投影失败
     */
    @Test
    void exportedProjectionReadsArchiveOnceAndMatchesOnlineFiles() throws Exception {
        ObjectMapper json = new ObjectMapper();
        java.util.Map<String, String> files = new java.util.LinkedHashMap<>();
        files.put("domains/overview.md", "# 知识总览\n\n```java\nPRIVATE_CODE\n```\n");
        files.put("domains/rules.yaml", "rules:\n  - name: 退款金额\n    evidence: PRIVATE_EVIDENCE\n");
        files.put("private/secret.md", "PRIVATE_MATERIAL");
        java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
        com.fasterxml.jackson.databind.node.ArrayNode assets = json.createArrayNode();
        try (java.util.zip.ZipOutputStream zip = new java.util.zip.ZipOutputStream(bytes)) {
            for (java.util.Map.Entry<String, String> entry : files.entrySet()) {
                byte[] content = entry.getValue().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                assets.addObject()
                        .put("path", entry.getKey())
                        .put("bytes", content.length)
                        .put("sha256", digest(content));
                zip.putNextEntry(new java.util.zip.ZipEntry(entry.getKey()));
                zip.write(content);
                zip.closeEntry();
            }
        }
        CandidateDO candidate = new CandidateDO();
        candidate.setTenantId("tenant");
        candidate.setId("candidate");
        candidate.setReport(json.createObjectNode().set("assets", assets).toString());
        candidate.setArchiveSha256(digest(bytes.toByteArray()));
        com.code2knowledge.candidate.service.CandidateObjectStore objects =
                mock(com.code2knowledge.candidate.service.CandidateObjectStore.class);
        when(objects.get("tenant", "candidate")).thenReturn(bytes.toByteArray());
        KnowledgePackageService service =
                new KnowledgePackageService(new CandidateContentService(objects, json), json);
        java.util.Map<String, String> exported = service.publishedFiles(candidate);
        assertEquals(2, exported.size());
        assertFalse(exported.toString().contains("PRIVATE_"));
        verify(objects, times(1)).get("tenant", "candidate");
        assertEquals(
                service.publishedFile(candidate, "domains/overview.md"),
                exported.get("domains/overview.md"));
        assertEquals(
                service.publishedFile(candidate, "domains/rules.yaml"),
                exported.get("domains/rules.yaml"));
        candidate.setArchiveSha256("corrupt");
        assertThrows(Exception.class, () -> service.publishedFiles(candidate));
    }

    /**
     * @param bytes 合成文件原始字节 @return 小写SHA256 @throws Exception 标准摘要算法不可用
     */
    private String digest(byte[] bytes) throws Exception {
        StringBuilder value = new StringBuilder();
        for (byte item : java.security.MessageDigest.getInstance("SHA-256").digest(bytes))
            value.append(String.format("%02x", item & 255));
        return value.toString();
    }

    /**
     * @param yaml 合成2.0资产正文
     * @return 使用有界合成清单的投影结果
     * @throws Exception 解析或校验失败
     */
    private List<KnowledgeEntryDO> build(String yaml) throws Exception {
        CandidateDO candidate = new CandidateDO();
        candidate.setReport("{\"assets\":[{\"path\":\"domains/rules.yaml\"}]}");
        CandidateContentService contents = mock(CandidateContentService.class);
        when(contents.read(candidate, "domains/rules.yaml"))
                .thenReturn(new CandidateContentVO("domains/rules.yaml", "a", yaml));
        return new KnowledgePackageService(contents, new ObjectMapper())
                .build(candidate, "release");
    }

    /**
     * 嵌套证据及描述中的代码围栏不进入普通正文，同时保留原始业务状态与限制。
     *
     * @throws Exception 投影或断言失败
     */
    @Test
    void nestedEvidenceIsSeparated() throws Exception {
        String yaml =
                "meta:\n  schema_version: '2.0'\n  review_status: pending\nrules:\n  - id: RULE:amount\n    name: 退款金额\n    desc: |\n      金额必须为正数\n      ```java\n      SECRET_SNIPPET\n      ```\n    status: VERIFIED\n    evidence:\n      - snippet: PRIVATE_EVIDENCE\n    applicability:\n      limitations: [仅验证局部]\n      nested:\n        evidence: DEEP_SECRET\n";
        KnowledgeEntryDO row = build(yaml).get(0);
        assertTrue(row.getBody().contains("金额必须为正数"));
        assertTrue(row.getBody().contains("pending"));
        assertFalse(row.getBody().contains("SECRET_SNIPPET"));
        assertFalse(row.getBody().contains("PRIVATE_EVIDENCE"));
        assertFalse(row.getBody().contains("DEEP_SECRET"));
        assertTrue(row.getEvidence().contains("SECRET_SNIPPET"));
        assertTrue(row.getEvidence().contains("PRIVATE_EVIDENCE"));
        assertTrue(row.getEvidence().contains("DEEP_SECRET"));
    }

    /**
     * 同一能力的不同入口保留，完全重复入口去重，字段和条目顺序变化不影响入口键。
     *
     * @throws Exception 合成投影失败
     */
    @Test
    void entryRelationsHaveStableIndependentIdentity() throws Exception {
        String prefix = "meta: {schema_version: '2.0'}\nentry_points:\n";
        List<KnowledgeEntryDO> rows =
                build(
                        prefix
                                + "  - {capability_id: CAP:one, node_id: NODE:a}\n  - {node_id: NODE:b, capability_id: CAP:one}\n  - {node_id: NODE:a, capability_id: CAP:one}\n");
        assertEquals(2, rows.size());
        assertNotEquals(rows.get(0).getEntryKey(), rows.get(1).getEntryKey());
        List<KnowledgeEntryDO> reordered =
                build(
                        prefix
                                + "  - {capability_id: CAP:one, node_id: NODE:b}\n  - {node_id: NODE:a, capability_id: CAP:one}\n");
        assertEquals(rows.get(0).getEntryKey(), reordered.get(1).getEntryKey());
        assertEquals(rows.get(1).getEntryKey(), reordered.get(0).getEntryKey());
    }

    /** 同一入口身份内容冲突时提供安全条目位置，不回传描述正文。 */
    @Test
    void conflictingEntryReportsSafeLocation() {
        Exception failure =
                assertThrows(
                        Exception.class,
                        () ->
                                build(
                                        "meta: {schema_version: '2.0'}\nentry_points:\n  - {capability_id: C, node_id: N, desc: PRIVATE_ONE}\n  - {capability_id: C, node_id: N, desc: PRIVATE_TWO}\n"));
        assertTrue(failure.getMessage().contains("ENTRY_CONFLICT"));
        assertTrue(failure.getMessage().contains("entry_points[2]"));
        assertFalse(failure.getMessage().contains("PRIVATE"));
    }

    /**
     * 显式入口ID优先使用，相同ID的不同内容不能通过代码定位差异绕过冲突检查。
     *
     * @throws Exception 合成投影或断言失败
     */
    @Test
    void explicitEntryIdIsAuthoritative() throws Exception {
        assertEquals(
                "ENTRY:one",
                build(
                                "meta: {schema_version: '2.0'}\nentry_points: [{id: 'ENTRY:one', node_id: N}]\n")
                        .get(0)
                        .getKnowledgeId());
        assertTrue(
                assertThrows(
                                Exception.class,
                                () ->
                                        build(
                                                "meta: {schema_version: '2.0'}\nentry_points: [{id: E, node_id: A}, {id: E, node_id: B}]\n"))
                        .getMessage()
                        .contains("ENTRY_CONFLICT"));
    }

    /** 元数据围栏错误必须带安全资产位置，不能泄露围栏内正文。 */
    @Test
    void metadataFailureHasSafeLocation() {
        Exception failure =
                assertThrows(
                        Exception.class,
                        () ->
                                build(
                                        "meta: {schema_version: '2.0', desc: '```PRIVATE'}\nrules: [{id: R}]\n"));
        assertTrue(failure.getMessage().contains("ENTRY_CONTENT_INVALID"));
        assertTrue(failure.getMessage().contains("domains/rules.yaml"));
        assertFalse(failure.getMessage().contains("PRIVATE"));
    }

    /** 未知版本、重复键、重复条目和未闭合围栏必须失败，不能生成部分有效版本。 */
    @Test
    void invalidPackageFailsClosed() {
        assertThrows(
                Exception.class, () -> build("meta: {schema_version: '3.0'}\nrules: [{id: x}]\n"));
        assertThrows(
                Exception.class,
                () -> build("meta: {schema_version: '2.0'}\nrules: [{id: x, name: 一, name: 二}]\n"));
        assertThrows(
                Exception.class,
                () -> build("meta: {schema_version: '2.0'}\nrules: [{id: x}, {id: x}]\n"));
        assertThrows(
                Exception.class,
                () ->
                        build(
                                "meta: {schema_version: '2.0'}\nrules: [{id: x, desc: '```secret'}]\n"));
    }

    /**
     * Markdown按章节切分并保留定位，围栏证据不进入检索文本；业务投影不嵌入ID及维护字段。
     *
     * @throws Exception 资产读取或投影失败
     */
    @Test
    void documentsAndBusinessTextAreIndexedWithoutEvidence() throws Exception {
        CandidateDO candidate = new CandidateDO();
        candidate.setReport("{\"assets\":[{\"path\":\"domains/overview.md\"}]}");
        CandidateContentService contents = mock(CandidateContentService.class);
        when(contents.read(candidate, "domains/overview.md"))
                .thenReturn(
                        new CandidateContentVO(
                                "domains/overview.md",
                                "hash",
                                "---\nprivate_meta: PRIVATE_METADATA\n---\n# 退款\n退款失败需要补偿\n```java\nPRIVATE_CODE\n```\n# 库存\n库存归还"));
        List<KnowledgeEntryDO> rows =
                new KnowledgePackageService(contents, new ObjectMapper())
                        .build(candidate, "release");
        assertEquals(2, rows.size());
        assertEquals("documents", rows.get(0).getKind());
        assertTrue(rows.get(0).getSearchText().contains("退款失败需要补偿"));
        assertFalse(rows.get(0).getSearchText().contains("PRIVATE_CODE"));
        assertFalse(rows.get(0).getSearchText().contains("PRIVATE_METADATA"));
        assertTrue(rows.get(0).getEvidence().contains("PRIVATE_CODE"));
        String text =
                KnowledgeTextService.project(
                        new ObjectMapper()
                                .readTree(
                                        "{\"id\":\"PRIVATE_ID\",\"name\":\"退款\",\"evidence\":\"PRIVATE_EVIDENCE\",\"path\":\"PRIVATE_PATH\",\"conditions\":[\"金额为正\"]}"));
        assertTrue(text.contains("金额为正"));
        assertFalse(text.contains("PRIVATE"));
    }

    /**
     * Markdown发布保留白名单来源与审核状态，元数据不进入检索正文，任意头部字段不公开。
     *
     * @throws Exception 合成文档投影失败
     */
    @Test
    void markdownRetainsOnlyPublicProvenance() throws Exception {
        CandidateDO candidate = new CandidateDO();
        candidate.setReport("{\"assets\":[{\"path\":\"domains/overview.md\"}]}");
        CandidateContentService contents = mock(CandidateContentService.class);
        String document =
                "---\nschema_version: '2.0'\nreview_status: pending\nsources:\n  - kind: code\n    repository: fixture-core\n    commit: fixed-version\n    private_note: DO_NOT_EXPOSE\nprivate_note: DO_NOT_EXPOSE\n---\n# 业务总览\n短信发送逻辑\n";
        when(contents.read(candidate, "domains/overview.md"))
                .thenReturn(new CandidateContentVO("domains/overview.md", "a", document));
        List<KnowledgeEntryDO> entries =
                new KnowledgePackageService(contents, new ObjectMapper())
                        .build(candidate, "release");
        assertFalse(entries.isEmpty());
        for (KnowledgeEntryDO entry : entries) {
            assertTrue(entry.getBody().contains("fixed-version"));
            assertTrue(entry.getBody().contains("pending"));
            assertFalse(entry.getBody().contains("DO_NOT_EXPOSE"));
            assertFalse(entry.getSearchText().contains("fixed-version"));
        }
    }
}
