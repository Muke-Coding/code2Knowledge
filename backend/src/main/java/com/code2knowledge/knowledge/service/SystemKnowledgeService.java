package com.code2knowledge.knowledge.service;

import com.code2knowledge.candidate.domain.dto.CandidateSourceDTO;
import com.code2knowledge.catalog.mapper.CatalogMapper;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.code2knowledge.knowledge.mapper.SystemKnowledgeMapper;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 系统知识业务归属；沿用独立知识ACL，不把系统分析权扩展成正文阅读权。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class SystemKnowledgeService {
    /** 当前会话及企业写锁。 */
    private final IdentityService identity;

    /** 系统绑定及归属SQL。 */
    private final SystemKnowledgeMapper mapper;

    /** 知识元数据与ACL。 */
    private final KnowledgeMapper knowledge;

    /** 系统分析范围，不因目录管理动作授予分析权。 */
    private final CatalogMapper catalog;

    /** 候选所有者及当前来源授权重查。 */
    private final com.code2knowledge.candidate.mapper.CandidateMapper candidates;

    /** 审计持久化。 */
    private final com.code2knowledge.identity.mapper.IdentityMapper audit;

    /**
     * @param system 系统UUID @return 已有系统知识库元数据，不自动授予正文权限 @throws ApiException 无动作403或系统404
     */
    @Transactional(readOnly = true)
    public KnowledgeCollectionVO get(String system) {
        AccountDO actor =
                identity.require(
                        "knowledge.read",
                        "knowledge.grant",
                        "knowledge.publish",
                        "analysis.create",
                        "candidate.import");
        List<String> actions = identity.permissions(actor);
        KnowledgeCollectionVO value = mapper.bySystem(actor.getTenantId(), system);
        if (value == null || mapper.systemExists(actor.getTenantId(), system) != 1)
            throw new ApiException(404, "NOT_FOUND", "系统知识库不存在");
        boolean manage =
                actions.contains("knowledge.grant") || actions.contains("knowledge.publish");
        boolean analyze =
                actions.contains("analysis.create") || actions.contains("candidate.import");
        boolean scope = catalog.find(actor.getTenantId(), system, actor.getId(), false) != null;
        if (!manage
                && !(analyze && scope)
                && !(actions.contains("knowledge.read")
                        && knowledge.allowed(
                                        actor.getTenantId(),
                                        actor.getId(),
                                        value.getId(),
                                        "KNOWLEDGE")
                                == 1)) throw new ApiException(404, "NOT_FOUND", "系统知识库不存在或无权限");
        return value;
    }

    /**
     * @param actor 当前身份 @param system 系统UUID @throws ApiException 未选择400或当前系统范围无权404
     */
    public void requireSystem(AccountDO actor, String system) {
        if (system == null || system.isEmpty())
            throw new ApiException(400, "SYSTEM_REQUIRED", "请选择所属系统");
        if (mapper.systemExists(actor.getTenantId(), system) != 1
                || catalog.find(actor.getTenantId(), system, actor.getId(), false) == null)
            throw new ApiException(404, "NOT_FOUND", "系统不存在或无分析授权");
    }

    /**
     * @param actor 当前身份 @param system 系统UUID @param source 来源UUID @throws ApiException
     *     未选择400、系统授权或仓库不属于系统404
     */
    public void requireSource(AccountDO actor, String system, String source) {
        requireSystem(actor, system);
        if (mapper.containsSource(actor.getTenantId(), system, source) != 1)
            throw new ApiException(404, "NOT_FOUND", "仓库不属于该系统");
    }

    /**
     * @param system 显式目标系统 @param bindings 当前全部来源 @throws ApiException 无导入动作403或范围不符404
     */
    public void validateImport(String system, List<CandidateSourceDTO> bindings) {
        AccountDO actor = identity.require("candidate.import");
        if (bindings == null || bindings.isEmpty())
            throw new ApiException(400, "INVALID_IMPORT", "请选择仓库映射");
        for (CandidateSourceDTO source : bindings)
            requireSource(actor, system, source.getSourceId());
    }

    /**
     * @param system 目标系统 @param candidate 已授权当前候选 @throws ApiException 幂等目标变化409；需在候选提交事务内调用
     */
    public void assign(String system, String candidate) {
        AccountDO actor = identity.require("candidate.import");
        if (mapper.assignCandidate(actor.getTenantId(), candidate, system) != 1)
            throw new ApiException(409, "IMPORT_CONFLICT", "该导入请求已用于其他系统");
    }

    /**
     * @param tenant 企业 @param candidate 已授权候选 @param collection 目标库 @throws ApiException
     *     归属不明确或跨系统发布409
     */
    public void validatePublication(
            String tenant, String candidate, KnowledgeCollectionVO collection) {
        String target = mapper.candidateSystem(tenant, candidate);
        if (collection.getSystemId().isEmpty()
                || target == null
                || !target.equals(collection.getSystemId()))
            throw new ApiException(409, "SYSTEM_MISMATCH", "成果与目标知识库的所属系统不一致或尚未关联，请先确认系统归属");
        if (mapper.systemExists(tenant, target) != 1)
            throw new ApiException(404, "NOT_FOUND", "所属系统已删除");
    }

    /**
     * @param candidate 已通过当前候选读取鉴权的ID @param system 用户显式选择系统 @return 固定归属的知识元数据 @throws
     *     ApiException 已归属冲突409或原料不符404
     */
    public KnowledgeCollectionVO assignLegacy(String candidate, String system) {
        AccountDO actor = identity.require("knowledge.publish");
        String existing = mapper.candidateSystem(actor.getTenantId(), candidate);
        if (existing != null && !existing.equals(system))
            throw new ApiException(409, "SYSTEM_MISMATCH", "该成果已归属其他系统");
        if (candidates.sources(candidate).isEmpty())
            throw new ApiException(409, "SYSTEM_REQUIRED", "历史成果缺少仓库映射，无法确认归属");
        for (com.code2knowledge.candidate.domain.dto.CandidateSourceDTO source :
                candidates.sources(candidate)) requireSource(actor, system, source.getSourceId());
        if (mapper.assignCandidate(actor.getTenantId(), candidate, system) != 1)
            throw new ApiException(409, "SYSTEM_MISMATCH", "成果归属已变化");
        audit.audit(actor.getTenantId(), actor.getId(), "candidate.system.assigned", candidate);
        return mapper.bySystem(actor.getTenantId(), system);
    }

    /**
     * @param tenant 当前企业 @param candidate 已授权候选 @return 目标库，历史未确认时409
     */
    public KnowledgeCollectionVO target(String tenant, String candidate) {
        String system = mapper.candidateSystem(tenant, candidate);
        if (system == null) throw new ApiException(409, "SYSTEM_REQUIRED", "请确认历史成果所属系统");
        KnowledgeCollectionVO value = mapper.bySystem(tenant, system);
        if (value == null || mapper.systemExists(tenant, system) != 1)
            throw new ApiException(404, "NOT_FOUND", "所属系统知识库不存在");
        return value;
    }

    /**
     * @param id 历史未关联集合 @param system 管理员选择的系统 @param revision 旧集合控制版本 @return 绑定后的系统知识库 @throws
     *     ApiException 无管理动作403、已有内容或版本冲突409
     */
    @Transactional
    public KnowledgeCollectionVO bind(String id, String system, int revision) {
        AccountDO actor = identity.require("knowledge.grant");
        identity.require("catalog.update");
        if (mapper.systemExists(actor.getTenantId(), system) != 1)
            throw new ApiException(404, "NOT_FOUND", "系统不存在");
        KnowledgeCollectionVO old = knowledge.collection(actor.getTenantId(), id);
        if (old == null) throw new ApiException(404, "NOT_FOUND", "知识库不存在");
        if (!old.getSystemId().isEmpty() || old.getRevision() != revision)
            throw new ApiException(409, "KNOWLEDGE_CHANGED", "知识库已关联或版本变化，请刷新");
        KnowledgeCollectionVO placeholder = mapper.bySystem(actor.getTenantId(), system);
        if (placeholder != null) {
            if (mapper.bindingBlockers(actor.getTenantId(), system) > 0)
                throw new ApiException(409, "SYSTEM_KNOWLEDGE_EXISTS", "该系统知识库已有配置或发布内容，不能替换");
            if (mapper.retirePlaceholder(actor.getTenantId(), system) != 1)
                throw new ApiException(409, "KNOWLEDGE_CHANGED", "系统知识库已变化，请刷新");
        }
        if (mapper.bind(actor.getTenantId(), system, id, revision) != 1)
            throw new ApiException(409, "KNOWLEDGE_CHANGED", "知识库已变化，请刷新");
        audit.audit(actor.getTenantId(), actor.getId(), "knowledge.system.bound", id);
        return knowledge.collection(actor.getTenantId(), id);
    }
}
