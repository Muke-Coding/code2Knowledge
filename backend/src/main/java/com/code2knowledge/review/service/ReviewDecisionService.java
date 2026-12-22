package com.code2knowledge.review.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.review.domain.dto.DecideReviewDTO;
import com.code2knowledge.review.domain.entity.ReviewArtifactDO;
import com.code2knowledge.review.domain.vo.ReviewVO;
import com.code2knowledge.review.mapper.ReviewArtifactMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 审核写协调器；授权与提交各自短事务，慢对象IO在事务外，提交失败只补偿本次未被引用的新对象。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class ReviewDecisionService {
    /** 企业锁内权限、CAS和审核副本元数据提交。 */
    private final ReviewService access;

    /** 只读原包、生成新对象，不代替业务授权。 */
    private final ReviewArtifactService artifacts;

    /** 幂等查询，必须在授权之后使用。 */
    private final ReviewArtifactMapper mapper;

    /** 审核副本记录实际决定者，而不是被代办的受派成员。 */
    private final com.code2knowledge.identity.service.IdentityService identity;

    /**
     * @param id 已登录用户受派的审核UUID，不为空
     * @param input 版本、意见和决定，不为空
     * @param migration true表示显式确认历史整包并生成副本，不修改旧发布
     * @return 审核结果，不自动发布；相同确认幂等复用原副本
     * @throws Exception 原包或存储失败503，权限/版本变化拒绝；新对象补偿失败不覆盖原异常
     */
    public ReviewVO decide(String id, DecideReviewDTO input, boolean migration) throws Exception {
        CandidateDO candidate = access.prepareDecision(id, input, migration);
        ReviewVO current = access.get(id);
        ReviewArtifactDO artifact = null;
        if ("CONFIRMED".equals(input.getDecision())
                && (migration || "PENDING".equals(current.getState()))
                && mapper.get(candidate.getTenantId(), id) == null)
            artifact =
                    artifacts.generate(
                            candidate, id, identity.current().getId(), input.getComment().trim());
        try {
            ReviewVO result = access.decide(id, input, artifact, migration);
            if (artifact != null) {
                ReviewArtifactDO saved = mapper.get(candidate.getTenantId(), id);
                if (saved == null || !artifact.getObjectId().equals(saved.getObjectId()))
                    artifacts.discard(artifact);
            }
            return result;
        } catch (Exception failure) {
            if (artifact != null) {
                // 提交后响应异常时不误删已被数据库引用的对象；补偿失败由运维处理孤立对象。
                try {
                    ReviewArtifactDO saved = mapper.get(candidate.getTenantId(), id);
                    if (saved == null || !artifact.getObjectId().equals(saved.getObjectId()))
                        artifacts.discard(artifact);
                } catch (Exception cleanup) {
                    failure.addSuppressed(cleanup);
                }
            }
            throw failure;
        }
    }
}
