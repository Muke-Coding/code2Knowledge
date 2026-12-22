package com.code2knowledge.review.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.review.domain.dto.DecideReviewDTO;
import com.code2knowledge.review.domain.entity.ReviewArtifactDO;
import com.code2knowledge.review.domain.vo.ReviewVO;
import com.code2knowledge.review.mapper.ReviewArtifactMapper;
import org.junit.jupiter.api.Test;

/** 审核协调器竞态与补偿验收；业务鉴权由集成测试覆盖，本组禁止重放遗留对象或误删已提交对象。 */
class ReviewDecisionServiceTest {
    /** 短事务授权端口。 */
    private final ReviewService access = mock(ReviewService.class);

    /** 只观察本次生成与补偿，不接触实际存储。 */
    private final ReviewArtifactService artifacts = mock(ReviewArtifactService.class);

    /** 企业限定的已提交对象引用。 */
    private final ReviewArtifactMapper mapper = mock(ReviewArtifactMapper.class);

    /** 实际审核决定者，确保代办副本不冒充受派成员。 */
    private final com.code2knowledge.identity.service.IdentityService identity =
            mock(com.code2knowledge.identity.service.IdentityService.class, RETURNS_DEEP_STUBS);

    /** 生产协调器。 */
    private final ReviewDecisionService service =
            new ReviewDecisionService(access, artifacts, mapper, identity);

    /**
     * @throws Exception 历史审核幂等重放应直接返回，不生成副本；迁移必须显式调用
     */
    @Test
    void legacyDecisionReplayDoesNotGenerateOrphan() throws Exception {
        CandidateDO candidate = mock(CandidateDO.class);
        ReviewVO current = mock(ReviewVO.class);
        DecideReviewDTO input = mock(DecideReviewDTO.class);
        when(candidate.getTenantId()).thenReturn("tenant");
        when(access.prepareDecision("review", input, false)).thenReturn(candidate);
        when(access.get("review")).thenReturn(current);
        when(current.getState()).thenReturn("CONFIRMED");
        when(input.getDecision()).thenReturn("CONFIRMED");
        when(access.decide("review", input, null, false)).thenReturn(current);
        assertSame(current, service.decide("review", input, false));
        verifyNoInteractions(artifacts);
    }

    /**
     * @throws Exception 生成期间其他事务先完成导致未插入本对象时，成功响应也必须补偿
     */
    @Test
    void successfulRaceWithoutReferenceDiscardsNewObject() throws Exception {
        CandidateDO candidate = mock(CandidateDO.class);
        ReviewVO current = mock(ReviewVO.class);
        DecideReviewDTO input = mock(DecideReviewDTO.class);
        ReviewArtifactDO generated = new ReviewArtifactDO();
        generated.setObjectId("new-object");
        when(candidate.getTenantId()).thenReturn("tenant");
        when(access.prepareDecision("review", input, false)).thenReturn(candidate);
        when(access.get("review")).thenReturn(current);
        when(current.getState()).thenReturn("PENDING");
        when(identity.current().getId()).thenReturn("actual-admin");
        when(input.getDecision()).thenReturn("CONFIRMED");
        when(input.getComment()).thenReturn("明确确认");
        when(artifacts.generate(candidate, "review", "actual-admin", "明确确认")).thenReturn(generated);
        when(access.decide("review", input, generated, false)).thenReturn(current);
        assertSame(current, service.decide("review", input, false));
        verify(artifacts).discard(generated);
    }

    /**
     * @throws Exception 提交已完成但响应失败时保留数据库已引用对象，不把正常审核变成坏引用
     */
    @Test
    void committedObjectSurvivesResponseFailure() throws Exception {
        CandidateDO candidate = mock(CandidateDO.class);
        ReviewVO current = mock(ReviewVO.class);
        DecideReviewDTO input = mock(DecideReviewDTO.class);
        ReviewArtifactDO generated = new ReviewArtifactDO();
        generated.setObjectId("committed-object");
        when(candidate.getTenantId()).thenReturn("tenant");
        when(access.prepareDecision("review", input, false)).thenReturn(candidate);
        when(access.get("review")).thenReturn(current);
        when(current.getState()).thenReturn("PENDING");
        when(identity.current().getId()).thenReturn("actual-admin");
        when(input.getDecision()).thenReturn("CONFIRMED");
        when(input.getComment()).thenReturn("明确确认");
        when(mapper.get("tenant", "review")).thenReturn(null, generated);
        when(artifacts.generate(candidate, "review", "actual-admin", "明确确认")).thenReturn(generated);
        when(access.decide("review", input, generated, false))
                .thenThrow(new IllegalStateException("synthetic response failure"));
        assertThrows(IllegalStateException.class, () -> service.decide("review", input, false));
        verify(artifacts, never()).discard(any());
    }
}
