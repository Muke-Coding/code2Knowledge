package com.code2knowledge.incremental.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.mapper.CandidateMapper;
import com.code2knowledge.candidate.service.CandidateObjectStore;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.incremental.domain.entity.IncrementalDO;
import com.code2knowledge.incremental.mapper.IncrementalMapper;
import com.code2knowledge.knowledge.domain.entity.KnowledgePackageDO;
import com.code2knowledge.knowledge.mapper.*;
import com.code2knowledge.knowledge.service.SystemKnowledgeService;
import com.code2knowledge.source.mapper.SourceMapper;
import com.code2knowledge.task.domain.vo.AnalysisSourceVO;
import com.code2knowledge.task.mapper.AnalysisMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 发布快照即基线；不按仓库最新版本推测历史知识的实际取证范围。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class BaselineService {
    /** 快照归属。 */
    private final KnowledgeSnapshotMapper snapshots;

    /** 独立知识授权。 */
    private final KnowledgeMapper knowledge;

    /** 历史取证。 */
    private final CandidateMapper candidates;

    /** 固定分析范围。 */
    private final AnalysisMapper analyses;

    /** 当前仓库权限。 */
    private final SourceMapper sources;

    /** 企业身份。 */
    private final IdentityMapper accounts;

    /** 动作权限。 */
    private final IdentityService identity;

    /** 系统范围。 */
    private final SystemKnowledgeService systems;

    /** 更新上下文。 */
    private final IncrementalMapper jobs;

    /** 审核副本。 */
    private final CandidateObjectStore objects;

    /** 目标提交解码。 */
    private final ObjectMapper json;

    /**
     * @param actor 当前身份
     * @param id 集合
     * @return 包含证据在内的读取、来源和执行均授权的系统
     * @throws ApiException 权限不足时拒绝
     */
    public String access(AccountDO actor, String id) {
        if (actor == null
                || !actor.isEnabled()
                || !identity.permissions(actor)
                        .containsAll(
                                List.of(
                                        "analysis.read",
                                        "analysis.create",
                                        "source.analyze",
                                        "knowledge.read",
                                        "knowledge.evidence.read")))
            throw new ApiException(403, "FORBIDDEN", "需要逆向、知识及证据阅读权限");
        for (String capability : List.of("KNOWLEDGE", "EVIDENCE"))
            if (knowledge.allowed(actor.getTenantId(), actor.getId(), id, capability) != 1)
                throw new ApiException(403, "FORBIDDEN", "缺少知识或证据授权");
        String system = knowledge.collection(actor.getTenantId(), id).getSystemId();
        systems.requireSystem(actor, system);
        return system;
    }

    /**
     * @param actor 当前成员
     * @param system 系统
     * @param candidate 已发布包
     * @return 仍受授权的不可变任务范围，外部导入不猜测范围
     */
    public List<AnalysisSourceVO> scope(AccountDO actor, String system, CandidateDO candidate) {
        if (candidate == null || candidate.getTaskId() == null) return List.of();
        var selected = analyses.sources(candidate.getTaskId());
        for (var s : selected) {
            systems.requireSource(actor, system, s.getSourceId());
            var current =
                    sources.visible(
                            actor.getTenantId(), s.getSourceId(), actor.getId(), false, true);
            if (current == null
                    || current.getRevision() != s.getRevision()
                    || !current.getKind().equals(s.getKind()))
                throw new ApiException(409, "SOURCE_CHANGED", "仓库配置或授权已变更，请重新选择分析范围");
        }
        return selected;
    }

    /**
     * @param candidate 已审核候选
     * @param selected 任务范围
     * @return 按别名固定的真实提交；不完整时不允许增量
     */
    public Map<String, String> commits(CandidateDO candidate, List<AnalysisSourceVO> selected) {
        Map<String, String> result = new TreeMap<>();
        if (selected.isEmpty()) return result;
        var bindings = candidates.sources(candidate.getId());
        for (var s : selected) {
            if (!"REPOSITORY".equals(s.getKind())) return Map.of();
            for (var b : bindings)
                if (s.getSourceId().equals(b.getSourceId())
                        && s.getAlias().equals(b.getRepository())
                        && Objects.equals(s.getRevision(), b.getRevision())
                        && b.getCommit().matches("[0-9a-f]{40}([0-9a-f]{24})?"))
                    result.put(s.getAlias(), b.getCommit());
        }
        return result.size() == selected.size() ? result : Map.of();
    }

    /**
     * @param row 已认证请求
     * @return 仍为当前发布的原始候选
     * @throws ApiException 基线过期
     */
    public CandidateDO current(IncrementalDO row) {
        for (KnowledgePackageDO p : snapshots.packages(row.getTenantId(), row.getCollectionId()))
            if (p.getId().equals(row.getPackageId())
                    && p.getOriginReleaseId().equals(row.getOriginReleaseId()))
                return snapshots.publishedCandidate(p.getOriginReleaseId(), p.getId());
        throw new ApiException(409, "BASE_CHANGED", "知识包已更新，请重新检查变化");
    }

    /**
     * @param actor 当前请求人
     * @param row 检查结果
     * @return 可查看且获系统授权的关联知识库名称，不展示无权资源
     */
    public List<String> related(AccountDO actor, IncrementalDO row) {
        var names = new ArrayList<String>();
        for (String id :
                jobs.related(actor.getTenantId(), row.getOriginReleaseId(), row.getTargets())) {
            if (knowledge.allowed(actor.getTenantId(), actor.getId(), id, "KNOWLEDGE") != 1)
                continue;
            var other = knowledge.collection(actor.getTenantId(), id);
            try {
                systems.requireSystem(actor, other.getSystemId());
                names.add(other.getName());
            } catch (ApiException denied) {
                if (denied.getStatus() != 404) throw denied;
            }
        }
        return names;
    }

    /**
     * @param task 任务
     * @return 全量或仍具备授权且基线未变化；用于领取、续租和回传
     */
    public boolean eligible(String task) {
        var row = jobs.task(task);
        if (row == null) return true;
        try {
            var actor = accounts.findById(row.getOwnerId());
            scope(actor, access(actor, row.getCollectionId()), current(row));
            return true;
        } catch (ApiException denied) {
            return false;
        }
    }

    /**
     * @param task 已认证任务
     * @return 仅新设备领取时返回已核验的旧包和固定版本；普通全量为空
     */
    public Map<String, Object> payload(String task) {
        var row = jobs.task(task);
        if (row == null || !"UPDATE".equals(row.getMode())) return null;
        var actor = accounts.findById(row.getOwnerId());
        var system = access(actor, row.getCollectionId());
        var candidate = current(row);
        var base = commits(candidate, scope(actor, system, candidate));
        try {
            byte[] bytes =
                    objects.get(
                            row.getTenantId(),
                            candidate.getReviewedObjectId() == null
                                    ? candidate.getId()
                                    : candidate.getReviewedObjectId());
            if (bytes.length > 8388608
                    || !java.util.HexFormat.of()
                            .formatHex(
                                    java.security.MessageDigest.getInstance("SHA-256")
                                            .digest(bytes))
                            .equals(candidate.getArchiveSha256())) throw new java.io.IOException();
            return Map.of(
                    "base",
                    base,
                    "targets",
                    json.readTree(row.getTargets()),
                    "archive",
                    Base64.getEncoder().encodeToString(bytes));
        } catch (Exception e) {
            throw new ApiException(409, "BASE_UNAVAILABLE", "知识基线读取或校验失败");
        }
    }
}
