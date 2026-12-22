package com.code2knowledge.review.service;

import com.code2knowledge.authorization.constant.PermissionCodes;
import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.service.CandidateAccessService;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.common.service.SearchKeywords;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.review.domain.dto.DecideReviewDTO;
import com.code2knowledge.review.domain.dto.SubmitReviewDTO;
import com.code2knowledge.review.domain.entity.ReviewDO;
import com.code2knowledge.review.domain.vo.ReviewPageVO;
import com.code2knowledge.review.domain.vo.ReviewVO;
import com.code2knowledge.review.domain.vo.ReviewerVO;
import com.code2knowledge.review.mapper.ReviewMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 审核短事务编排；先锁企业再重查角色及所有来源，幂等送审/CAS决定与审计原子提交，不执行对象IO或发布。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class ReviewService {
    /** 当前可信身份与企业锁。 */
    private final IdentityService identity;

    /** 审核SQL边界，逐项过滤来源。 */
    private final ReviewMapper mapper;

    /** 候选所有者授权；审核不能任意选择他人原包。 */
    private final CandidateAccessService candidates;

    /** 审计只记录身份和审核ID，不含正文意见。 */
    private final IdentityMapper audit;

    /** 审核副本落库与决定共用企业锁事务，不执行对象IO。 */
    private final com.code2knowledge.review.mapper.ReviewArtifactMapper artifacts;

    /**
     * @param input 候选/审核人/幂等键
     * @return 同输入幂等原结果；自审仍需审核动作
     * @throws ApiException 参数400、无动作403、对象404、不同输入/重复在途409；不改变候选
     */
    @Transactional
    public ReviewVO submit(SubmitReviewDTO input) {
        identity.require(PermissionCodes.REVIEW_SUBMIT);
        AccountDO actor = identity.require(PermissionCodes.REVIEW_READ);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        if (input == null) invalid();
        uuid(input.getRequestId());
        uuid(input.getCandidateId());
        uuid(input.getReviewerId());
        CandidateDO candidate = ownedCandidate(actor, input.getCandidateId());
        ReviewDO previous =
                mapper.request(actor.getTenantId(), actor.getId(), input.getRequestId());
        if (previous != null) {
            if (!previous.getCandidateId().equals(input.getCandidateId())
                    || !previous.getReviewerId().equals(input.getReviewerId())) conflict();
            return get(previous.getId());
        }
        if (mapper.eligible(actor.getTenantId(), candidate.getId(), input.getReviewerId()) != 1)
            throw new ApiException(404, "REVIEWER_UNAVAILABLE", "审核人不存在或缺少当前审核及来源权限");
        if (mapper.pending(actor.getTenantId(), candidate.getId()) != 0) conflict();
        ReviewDO value = new ReviewDO();
        value.setId(UUID.randomUUID().toString());
        value.setTenantId(actor.getTenantId());
        value.setCandidateId(candidate.getId());
        value.setDigest(candidate.getDigest());
        value.setSubmitterId(actor.getId());
        value.setReviewerId(input.getReviewerId());
        value.setMethod(actor.getId().equals(input.getReviewerId()) ? "SELF" : "ASSIGNED");
        value.setRequestId(input.getRequestId());
        mapper.insert(value);
        audit.audit(actor.getTenantId(), actor.getId(), "review.submitted", value.getId());
        return get(value.getId());
    }

    /**
     * @param candidateId 本人候选
     * @param keyword 姓名搜索，空串有效
     * @param page 起始1
     * @return 最多20个实际可选成员摘要，可选本人，不授予范围
     * @throws ApiException 403动作/404候选/400分页
     */
    @Transactional
    public List<ReviewerVO> reviewers(String candidateId, String keyword, int page) {
        identity.require(PermissionCodes.REVIEW_SUBMIT);
        AccountDO actor = identity.require(PermissionCodes.REVIEW_READ);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        ownedCandidate(actor, candidateId);
        page(page);
        if (keyword == null || keyword.length() > 80) invalid();
        return mapper.reviewers(actor.getTenantId(), candidateId, keyword.trim(), (page - 1) * 20);
    }

    /**
     * @param systemId 所属系统
     * @param field 字面搜索字段
     * @param scope ALL全部可读/PENDING待我审核/SUBMITTED我提交/HISTORY已决定；不扩大可见性
     * @param candidateId 可选成果UUID；空串不限定
     * @param keyword 检索关键词，null或空白不筛选；最多120字符，权限和计数均在分页前过滤
     * @param page 起始1
     * @return 当前全部来源有效的本人提交/受派审核分页
     * @throws ApiException 401身份/403分析动作/400页码
     */
    @Transactional
    public ReviewPageVO list(
            int page,
            String keyword,
            String scope,
            String candidateId,
            String systemId,
            String field) {
        if (!java.util.Set.of("NAME", "SUBMITTER", "REVIEWER", "DIGEST", "ALL").contains(field))
            throw new ApiException(400, "INVALID_INPUT", "审核筛选字段不合法");
        if (!java.util.Arrays.asList("ALL", "PENDING", "SUBMITTED", "HISTORY").contains(scope))
            throw new ApiException(400, "INVALID_INPUT", "审核范围不合法");
        if (candidateId == null) candidateId = "";
        if (candidateId.length() > 36) throw new ApiException(400, "INVALID_INPUT", "成果标识不合法");
        AccountDO actor = identity.require(PermissionCodes.REVIEW_READ);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        page(page);
        keyword = SearchKeywords.normalize(keyword);
        List<ReviewVO> rows = new ArrayList<>();
        for (ReviewDO item :
                mapper.list(
                        actor.getTenantId(),
                        actor.getId(),
                        (page - 1) * 20,
                        keyword,
                        scope,
                        candidateId,
                        systemId,
                        field)) rows.add(view(item));
        return new ReviewPageVO(
                rows,
                page,
                mapper.count(
                        actor.getTenantId(),
                        actor.getId(),
                        keyword,
                        scope,
                        candidateId,
                        systemId,
                        field));
    }

    /**
     * @param id 审核UUID
     * @return 本人范围或全资源动作允许的本企业审核快照
     * @throws ApiException 401/403/404
     */
    @Transactional
    public ReviewVO get(String id) {
        AccountDO actor = identity.require(PermissionCodes.REVIEW_READ);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        return view(visible(actor, id));
    }

    /**
     * @param id 受派审核UUID，不为空
     * @param input CAS版本、意见与整包确认决定，不为空
     * @param migration true为显式确认旧审核全部条目并生成副本，false为当前审核决定
     * @return 可在事务外读取的原候选；幂等已完成时仍返回同一固定原包
     * @throws ApiException 身份或动作403、非受派人404、版本/资格409、输入400
     */
    @Transactional
    public CandidateDO prepareDecision(String id, DecideReviewDTO input, boolean migration) {
        AccountDO actor = identity.require(PermissionCodes.REVIEW_DECIDE);
        identity.require(PermissionCodes.REVIEW_READ);
        ReviewDO value = visible(actor, id);
        if (!value.getReviewerId().equals(actor.getId()) && !identity.administrator(actor))
            throw new ApiException(404, "NOT_FOUND", "审核不存在或不可操作");
        if (input == null
                || input.getRevision() == null
                || input.getRevision() < 0
                || !("CONFIRMED".equals(input.getDecision())
                        || "REJECTED".equals(input.getDecision()))) invalid();
        String comment = IdentityService.text(input.getComment(), 2000, "审核意见");
        if (migration) {
            if (!"CONFIRMED".equals(value.getState())
                    || !"CONFIRMED".equals(input.getDecision())
                    || value.getRevision() != input.getRevision()) conflict();
        } else if (!"PENDING".equals(value.getState())) {
            if (!(value.getRevision() == input.getRevision() + 1
                    && value.getState().equals(input.getDecision())
                    && value.getComment().equals(comment))) conflict();
        } else if (value.getRevision() != input.getRevision()) conflict();
        if (mapper.eligible(actor.getTenantId(), value.getCandidateId(), actor.getId()) != 1)
            conflict();
        CandidateDO candidate = mapper.candidate(actor.getTenantId(), value.getCandidateId());
        if (candidate == null || !candidate.getDigest().equals(value.getDigest()))
            throw new ApiException(503, "REVIEW_CORRUPT", "审核快照完整性异常");
        return candidate;
    }

    /**
     * @param id 受派审核UUID，不为空
     * @param input 明确决定、版本和意见，不为空
     * @param artifact 事务外已写入的新审核副本；驳回或幂等已有副本时为null
     * @param migration true只显式生成历史审核副本，不改旧决定、旧发布及索引
     * @return 当前审核；副本、决定和审计同事务提交，失败由外层补偿新对象
     * @throws ApiException 当前权限或CAS失效时拒绝，确认缺副本时409
     */
    @Transactional
    public ReviewVO decide(
            String id,
            DecideReviewDTO input,
            com.code2knowledge.review.domain.entity.ReviewArtifactDO artifact,
            boolean migration) {
        CandidateDO candidate = prepareDecision(id, input, migration);
        AccountDO actor = identity.require(PermissionCodes.REVIEW_DECIDE);
        ReviewDO value = visible(actor, id);
        com.code2knowledge.review.domain.entity.ReviewArtifactDO existing =
                artifacts.get(actor.getTenantId(), id);
        if (existing != null || (!migration && !"PENDING".equals(value.getState())))
            return view(value);
        if ("CONFIRMED".equals(input.getDecision())) {
            if (artifact == null
                    || !id.equals(artifact.getReviewId())
                    || !candidate.getId().equals(artifact.getCandidateId())
                    || !candidate.getTenantId().equals(artifact.getTenantId())
                    || !candidate.getDigest().equals(artifact.getOriginalDigest()))
                throw new ApiException(409, "REVIEW_ARTIFACT_REQUIRED", "确认审核需要完整的审核版本");
            artifact.setGeneratedBy(actor.getId());
            artifact.setConfirmationComment(
                    IdentityService.text(input.getComment(), 2000, "整包确认意见"));
            artifacts.insert(artifact);
        }
        if (!migration) {
            value.setState(input.getDecision());
            value.setComment(IdentityService.text(input.getComment(), 2000, "审核意见"));
            if (mapper.decide(value) != 1) conflict();
        }
        audit.audit(
                actor.getTenantId(),
                actor.getId(),
                migration
                        ? "review.artifact.migrated"
                        : "review." + input.getDecision().toLowerCase(java.util.Locale.ROOT),
                id);
        return get(id);
    }

    /**
     * @param id 当前可见审核
     * @return 只供事务外对象读取的不可变候选引用；不授权下载
     * @throws ApiException 无当前范围404或摘要异常503
     */
    @Transactional
    public CandidateDO readable(String id) {
        AccountDO actor = identity.require(PermissionCodes.REVIEW_READ);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        ReviewDO value = visible(actor, id);
        CandidateDO candidate = mapper.candidate(actor.getTenantId(), value.getCandidateId());
        if (candidate == null || !candidate.getDigest().equals(value.getDigest()))
            throw new ApiException(503, "REVIEW_CORRUPT", "审核快照完整性异常");
        return candidate;
    }

    /**
     * 送审与审核人选择是作者写入口；全资源内容读取不能隐式授予对他人候选的送审权。
     *
     * @param actor 当前有效身份，不为空
     * @param id 候选UUID，不为空
     * @return 本人可读候选，不为空
     * @throws ApiException 非本人或不可读统一404
     */
    private CandidateDO ownedCandidate(AccountDO actor, String id) {
        CandidateDO candidate = candidates.readable(id);
        if (!candidate.getOwnerId().equals(actor.getId()) && !identity.administrator(actor))
            throw new ApiException(404, "NOT_FOUND", "候选不存在或不可送审");
        return candidate;
    }

    /**
     * @param actor 当前身份
     * @param id 审核标识
     * @return 当前来源有效快照
     * @throws ApiException 非提交/受派及来源失效统一404
     */
    private ReviewDO visible(AccountDO actor, String id) {
        ReviewDO value = mapper.visible(actor.getTenantId(), actor.getId(), id);
        if (value == null) throw new ApiException(404, "NOT_FOUND", "审核不存在或当前不可读");
        return value;
    }

    /**
     * @param value 当前可见实体
     * @return 不含企业和幂等键的响应
     */
    private ReviewVO view(ReviewDO value) {
        return new ReviewVO(
                value.getId(),
                value.getCandidateId(),
                value.getName(),
                value.getDigest(),
                value.getSubmitterId(),
                value.getReviewerId(),
                value.getSubmitterName(),
                value.getReviewerName(),
                value.getMethod(),
                value.getState(),
                value.getRevision(),
                value.getComment(),
                value.getCreatedAt(),
                value.getDecidedAt(),
                artifacts.get(value.getTenantId(), value.getId()) != null);
    }

    /**
     * @param value 页码
     * @throws ApiException 不在1至100000时400
     */
    private void page(int value) {
        if (value < 1 || value > 100000) invalid();
    }

    /**
     * @param value 必填UUID
     * @throws ApiException 格式不合法400
     */
    private void uuid(String value) {
        if (value == null
                || !value.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))
            invalid();
    }

    /**
     * @throws ApiException 不接受空字段或未知决定
     */
    private void invalid() {
        throw new ApiException(400, "INVALID_REVIEW", "请选择有效候选和审核人，并填写审核决定与意见");
    }

    /**
     * @throws ApiException 不覆盖当前审核状态或不同幂等请求
     */
    private void conflict() {
        throw new ApiException(409, "REVIEW_CONFLICT", "审核已变化或已有在途审核，请刷新后重试");
    }
}
