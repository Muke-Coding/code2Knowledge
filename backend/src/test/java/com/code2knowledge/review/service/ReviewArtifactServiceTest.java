package com.code2knowledge.review.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.domain.vo.CandidateContentVO;
import com.code2knowledge.candidate.service.CandidateContentService;
import com.code2knowledge.candidate.service.CandidateObjectStore;
import com.code2knowledge.review.domain.entity.ReviewArtifactDO;
import com.code2knowledge.review.mapper.ReviewArtifactMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Collections;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/** 审核副本变换验收；确认业务状态、保留代码及证据语义、正确重算摘要，禁止变更原包或读取时生成。 */
class ReviewArtifactServiceTest {
    /** 合成原包读取，不接触企业知识。 */
    private final CandidateContentService contents = mock(CandidateContentService.class);

    /** 对象写入观察端口，不对外网络请求。 */
    private final CandidateObjectStore objects = mock(CandidateObjectStore.class);

    /** 副本映射仅用于已生成引用，不授权。 */
    private final ReviewArtifactMapper mapper = mock(ReviewArtifactMapper.class);

    /** 合成清单JSON。 */
    private final ObjectMapper json = new ObjectMapper();

    /** 固定内核边界，变换本身由Node测试及真实集成复验覆盖。 */
    private final com.code2knowledge.candidate.service.SkillValidationService validator =
            mock(com.code2knowledge.candidate.service.SkillValidationService.class);

    /** 与生产相同变换器。 */
    private final ReviewArtifactService service =
            new ReviewArtifactService(contents, objects, json, validator, mapper);

    /**
     * @throws Exception 新对象具有独立摘要、清单来源保留，未生成引用不触发任何写入
     */
    @Test
    void newArtifactHasIndependentIntegrityAndReadDoesNotMutateOriginal() throws Exception {
        CandidateDO original = new CandidateDO();
        original.setId("original");
        original.setTenantId("tenant");
        original.setDigest("a".repeat(64));
        original.setArchiveSha256(
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        original.setReport(
                "{\"assets\":[{\"path\":\"domains/rules.yaml\",\"bytes\":20,\"sha256\":\"old\",\"meta\":{\"review_status\":\"pending\",\"sources\":[{\"repository\":\"fixture\"}]}}]}");
        when(contents.readMany(eq(original), anySet()))
                .thenReturn(
                        Collections.singletonMap(
                                "domains/rules.yaml",
                                new CandidateContentVO(
                                        "domains/rules.yaml",
                                        "old",
                                        "meta:\n  review_status: pending\n")));
        assertSame(original, service.reference(original, "review"));
        verifyNoInteractions(objects);
        byte[] archive =
                "synthetic-reviewed-archive".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        when(validator.review(any(), eq("reviewer"), eq("整包确认"))).thenReturn(archive);
        when(validator.validate(archive))
                .thenReturn(
                        json.readTree(
                                "{\"digest\":\""
                                        + "c".repeat(64)
                                        + "\",\"assets\":[{\"meta\":{\"review_status\":\"confirmed\",\"sources\":[{\"repository\":\"fixture\"}]}}]}"));
        when(objects.get("tenant", "original")).thenReturn(new byte[0]);
        ReviewArtifactDO artifact = service.generate(original, "review", "reviewer", "整包确认");
        assertNotEquals(original.getId(), artifact.getObjectId());
        assertNotEquals(original.getDigest(), artifact.getDigest());
        ArgumentCaptor<byte[]> saved = ArgumentCaptor.forClass(byte[].class);
        verify(objects).put(eq("tenant"), eq(artifact.getObjectId()), saved.capture());
        assertEquals(saved.getValue().length, artifact.getArchiveBytes());
        JsonNode report = json.readTree(artifact.getReport());
        assertEquals("confirmed", report.at("/assets/0/meta/review_status").asText());
        assertEquals("fixture", report.at("/assets/0/meta/sources/0/repository").asText());
        assertEquals(artifact.getDigest(), report.path("digest").asText());
        CandidateDO effective = service.reference(original, artifact);
        assertEquals("original", effective.getId());
        assertEquals(artifact.getObjectId(), effective.getReviewedObjectId());
        assertTrue(original.getReport().contains("pending"));
        assertNull(original.getReviewedObjectId());
        artifact.setTenantId("another-tenant");
        assertThrows(Exception.class, () -> service.reference(original, artifact));
    }
}
