package com.code2knowledge.workorder.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.common.service.SearchKeywords;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import com.code2knowledge.task.domain.vo.AnalysisTaskVO;
import com.code2knowledge.task.service.AnalysisService;
import com.code2knowledge.workorder.domain.dto.WorkorderSaveDTO;
import com.code2knowledge.workorder.domain.entity.WorkorderDO;
import com.code2knowledge.workorder.domain.vo.WorkorderPageVO;
import com.code2knowledge.workorder.domain.vo.WorkorderVO;
import com.code2knowledge.workorder.mapper.WorkorderMapper;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 本人工单聚合；沿用企业锁与现有逆向事务，保存不执行，执行再核全部来源和设备，无模型或文件IO。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class WorkorderService {
    /** 以可信任务关联固定增量版本。 */
    private final com.code2knowledge.incremental.service.BaselineService bases;

    /** 以可信任务关联固定增量版本。 */
    private final com.code2knowledge.incremental.mapper.IncrementalMapper updates;

    /** 系统归属与仓库边界。 */
    private final com.code2knowledge.knowledge.service.SystemKnowledgeService systemKnowledge;

    /** 同事务追加删除审计，不保存业务正文。 */
    private final com.code2knowledge.identity.mapper.IdentityMapper audit;

    /** 每次请求重查有效身份；写事务持企业互斥锁。 */
    private final IdentityService identity;

    /** 草稿与任务关联持久化，不提供越权查询。 */
    private final WorkorderMapper mapper;

    /** 复用来源校验、设备隔离、幂等及可靠调度。 */
    private final AnalysisService analyses;

    /** 类型化JSON编解码，不接受用户指定类型。 */
    private final ObjectMapper json;

    /**
     * @param actor 已鉴权工单所有者 @return 是否允许按可见候选进一步细分阶段；仓库授权仍由 SQL 逐项校验。
     */
    private boolean canReadCandidates(AccountDO actor) {
        List<String> permissions = identity.permissions(actor);
        return permissions.contains("candidate.read") && permissions.contains("source.analyze");
    }

    /**
     * @param page 起始1页码
     * @param keyword 可选名称关键词，null等同空串
     * @param systemId 所属系统UUID，空串不限
     * @param state 当前可见阶段，空串不限
     * @param creator 本人姓名或登录名关键词，空串不限
     * @return 本人固定20条分页
     * @throws ApiException 无动作403、非法页码400
     */
    @Transactional(readOnly = true)
    public WorkorderPageVO list(
            int page, String keyword, String systemId, String state, String creator) {
        AccountDO actor = identity.require("analysis.read");
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
        keyword =
                SearchKeywords.normalize(keyword)
                        .replace("\\", "\\\\")
                        .replace("%", "\\%")
                        .replace("_", "\\_");
        boolean candidates = canReadCandidates(actor);
        creator = SearchKeywords.normalize(creator);
        List<WorkorderVO> result = new ArrayList<>();
        for (WorkorderDO row :
                mapper.list(
                        actor.getTenantId(),
                        actor.getId(),
                        candidates,
                        systemId,
                        state,
                        creator,
                        keyword,
                        (page - 1) * 20)) result.add(view(row));
        return new WorkorderPageVO(
                result,
                page,
                mapper.count(
                        actor.getTenantId(),
                        actor.getId(),
                        candidates,
                        systemId,
                        state,
                        creator,
                        keyword));
    }

    /**
     * @param id 工单UUID
     * @return 本人工单，来源引用不代表当前分析授权
     * @throws ApiException 归属不符404、无动作403
     */
    @Transactional(readOnly = true)
    public WorkorderVO get(String id) {
        return view(readable(id));
    }

    /**
     * @param id 客户端预生成工单UUID，同一次网络重试保持不变
     * @param input 保存版本和允许未完成的业务字段
     * @return 保存后定义
     * @throws ApiException 参数400、并发或已执行409；企业锁内原子保存
     */
    @Transactional
    public WorkorderVO save(String id, WorkorderSaveDTO input) {
        AccountDO actor = identity.require("analysis.create");
        if (input != null)
            com.code2knowledge.task.service.AnalysisIdentifiers.normalize(
                    input.getDefinition(), id);
        validate(id, input);
        String system = input.getDefinition().getSystemId();
        if (system != null && !system.isEmpty()) systemKnowledge.requireSystem(actor, system);
        if (system != null && !system.isEmpty() && input.getDefinition().getSources() != null)
            for (com.code2knowledge.task.domain.dto.AnalysisSourceDTO source :
                    input.getDefinition().getSources())
                systemKnowledge.requireSource(actor, system, source.getSourceId());
        String encoded;
        try {
            encoded = json.writeValueAsString(input.getDefinition());
        } catch (JsonProcessingException failure) {
            throw new ApiException(400, "INVALID_WORKORDER", "工单格式无效");
        }
        WorkorderDO row =
                mapper.get(actor.getTenantId(), actor.getId(), canReadCandidates(actor), id);
        if (row == null) {
            if (input.getRevision() != 0)
                throw new ApiException(409, "WORKORDER_CHANGED", "工单已变化，请重新加载");
            row = new WorkorderDO();
            row.setId(id);
            row.setTenantId(actor.getTenantId());
            row.setOwnerId(actor.getId());
            row.setDefinition(encoded);
            if (mapper.insert(row) != 1) throw new ApiException(404, "NOT_FOUND", "工单不存在或不可访问");
        } else {
            if (row.getDefinition().equals(encoded)) return view(row);
            // JSONB会规范化键序，结构比较确保相同输入重试幂等；版本冲突不能覆盖新内容。
            try {
                if (json.readTree(row.getDefinition()).equals(json.readTree(encoded)))
                    return view(row);
            } catch (JsonProcessingException failure) {
                throw new ApiException(500, "WORKORDER_CORRUPT", "工单记录不可读取");
            }
            if (!"FULL".equals(row.getUpdateMode()))
                throw new ApiException(409, "FIXED_SCOPE", "增量草稿绑定原分析范围，请直接执行或删除后重新检查");
            row.setDefinition(encoded);
            row.setRevision(input.getRevision());
            if (mapper.update(row) != 1)
                throw new ApiException(409, "WORKORDER_CHANGED", "工单已执行或被修改，请重新加载");
        }
        return get(id);
    }

    /**
     * 直接执行时将配置写入和任务创建放在同一事务，失败回滚到手动保存前的数据库状态。
     *
     * @param id 本人工单UUID，兼作执行幂等键
     * @param input 本次完整配置与编辑版本
     * @return 已关联的任务，重复提交复用已有任务
     * @throws ApiException 配置错误、版本冲突或授权失效时回滚
     */
    @Transactional
    public AnalysisTaskVO submit(String id, WorkorderSaveDTO input) {
        WorkorderVO saved = save(id, input);
        return execute(id, saved.getRevision());
    }

    /**
     * @param id 本人工单UUID
     * @param revision 用户确认的草稿版本
     * @return 现有调度任务，重复提交返回已关联任务
     * @throws ApiException 版本409、来源或设备授权404、未完成输入400；任务与关联同事务
     */
    @Transactional
    public AnalysisTaskVO execute(String id, int revision) {
        identity.require("analysis.create");
        WorkorderDO row = readable(id);
        if (!row.getOwnerId().equals(identity.current().getId()))
            throw new ApiException(403, "EXECUTION_OWNER_REQUIRED", "请由工单所有者使用其设备开始逆向；管理员可查看和管理工单");
        if (row.getCurrentTaskId() != null) return analyses.get(row.getCurrentTaskId());
        if (row.getRevision() != revision)
            throw new ApiException(409, "WORKORDER_CHANGED", "请重新加载后执行当前工单");
        AnalysisCreateDTO definition = view(row).getDefinition();
        if (definition.getSystemId() == null || definition.getSystemId().isEmpty())
            throw new ApiException(400, "SYSTEM_REQUIRED", "请选择所属系统");
        if (definition.getSources() != null)
            for (com.code2knowledge.task.domain.dto.AnalysisSourceDTO source :
                    definition.getSources())
                systemKnowledge.requireSource(
                        identity.current(), definition.getSystemId(), source.getSourceId());
        com.code2knowledge.task.service.AnalysisIdentifiers.normalize(definition, id);
        definition.setRequestId(id);
        var draft = updates.draft(id);
        if (draft != null) {
            bases.access(identity.current(), draft.getCollectionId());
            bases.current(draft);
        }
        AnalysisTaskVO task = analyses.create(definition);
        if (draft != null && updates.bind(id, task.getId()) != 1)
            throw new ApiException(409, "BASE_CHANGED", "草稿已执行，请刷新");
        mapper.execution(id, task.getId(), revision);
        mapper.activate(id, task.getId());
        return task;
    }

    /**
     * @param id 工单UUID
     * @return 当前本人实体，不为空
     * @throws ApiException 不存在或归属不符404
     */
    private WorkorderDO readable(String id) {
        AccountDO actor = identity.require("analysis.read");
        WorkorderDO row =
                mapper.get(actor.getTenantId(), actor.getId(), canReadCandidates(actor), id);
        if (row == null) throw new ApiException(404, "NOT_FOUND", "工单不存在或不可访问");
        return row;
    }

    /**
     * @param row 已授权实体
     * @return 类型化公开定义及执行引用
     * @throws ApiException 内部记录不合契约时500，不泄露原JSON
     */
    private WorkorderVO view(WorkorderDO row) {
        try {
            return new WorkorderVO(
                    row.getId(),
                    row.getRevision(),
                    json.readValue(row.getDefinition(), AnalysisCreateDTO.class),
                    row.getCurrentTaskId() == null ? "" : row.getCurrentTaskId(),
                    mapper.executions(row.getId()),
                    row.getPublicationState(),
                    row.getState(),
                    row.getCreatedAt(),
                    row.getUpdatedAt(),
                    row.getUpdateMode(),
                    row.getPackageId());
        } catch (JsonProcessingException failure) {
            throw new ApiException(500, "WORKORDER_CORRUPT", "工单记录不可读取");
        }
    }

    /**
     * @param id 客户端UUID
     * @param input 类型化草稿
     * @throws ApiException 空输入、超长字段或来源超过16时400，草稿可未选择资料与设备
     */
    private void validate(String id, WorkorderSaveDTO input) {
        try {
            if (!UUID.fromString(id).toString().equals(id)) throw new IllegalArgumentException();
        } catch (RuntimeException failure) {
            throw new ApiException(400, "INVALID_WORKORDER", "工单标识无效");
        }
        if (input == null
                || input.getRevision() == null
                || input.getRevision() < 0
                || input.getDefinition() == null)
            throw new ApiException(400, "INVALID_WORKORDER", "请提供工单版本和业务配置");
        AnalysisCreateDTO value = input.getDefinition();
        bounded(value.getSystemId(), 36);
        bounded(value.getName(), 120);
        bounded(value.getProduct(), 80);
        bounded(value.getDomain(), 80);
        bounded(value.getScope(), 2000);
        bounded(value.getDeviceId(), 36);
        if (value.getAgentId() != null)
            com.code2knowledge.task.constant.ExecutionAgents.normalize(value.getAgentId());
        if (value.getDocumentsChoice() != null
                && !java.util.Arrays.asList("INCLUDE", "NONE").contains(value.getDocumentsChoice()))
            throw new ApiException(400, "INVALID_WORKORDER", "请明确资料选择");
        if (value.getSources() != null) {
            if (value.getSources().size() > 16)
                throw new ApiException(400, "INVALID_WORKORDER", "单工单最多16个来源");
            for (com.code2knowledge.task.domain.dto.AnalysisSourceDTO source : value.getSources()) {
                if (source == null) throw new ApiException(400, "INVALID_WORKORDER", "来源引用不能为空");
                bounded(source.getSourceId(), 36);
                bounded(source.getAlias(), 80);
                bounded(source.getBranch(), 200);
                bounded(source.getDirectorySelectionId(), 36);
                if (source.getDirectorySelectionId() != null
                        && !source.getDirectorySelectionId().isEmpty()) {
                    try {
                        if (!UUID.fromString(source.getDirectorySelectionId())
                                .toString()
                                .equals(source.getDirectorySelectionId()))
                            throw new IllegalArgumentException();
                    } catch (RuntimeException failure) {
                        throw new ApiException(400, "INVALID_WORKORDER", "资料目录选择标识无效");
                    }
                }
                if (source.getPaths() != null) {
                    if (source.getPaths().size() > 32)
                        throw new ApiException(400, "INVALID_WORKORDER", "路径范围超过32项");
                    for (String path : source.getPaths()) bounded(path, 500);
                }
            }
        }
        value.setRequestId(null);
    }

    /**
     * @param text 草稿文本，null表示未填写
     * @param maximum 字符上限
     * @throws ApiException 超限400，避免草稿成为任意对象存储
     */
    private void bounded(String text, int maximum) {
        if (text != null && text.length() > maximum)
            throw new ApiException(400, "INVALID_WORKORDER", "工单字段超过长度限制");
    }

    /**
     * @param id 本人工单UUID
     * @param revision 用户确认的修订次数
     * @throws ApiException 无删除动作403、归属404、在途任务/待审核/发布构建或版本冲突409；企业锁内逻辑删除，历史执行、审核与产物保留，无恢复
     */
    @Transactional
    public void delete(String id, int revision) {
        AccountDO actor = identity.require("workorder.delete");
        WorkorderDO row = readable(id);
        if (row.getRevision() != revision)
            throw new ApiException(409, "WORKORDER_CHANGED", "工单已变化，请刷新后重试");
        if (mapper.deletionBlockers(actor.getTenantId(), id) > 0)
            throw new ApiException(409, "RESOURCE_IN_USE", "工单存在在途任务、待审核或发布构建，不能删除");
        if (mapper.markDeleted(actor.getTenantId(), id, revision) != 1)
            throw new ApiException(409, "WORKORDER_CHANGED", "工单已变化，请刷新后重试");
        audit.audit(actor.getTenantId(), actor.getId(), "workorder.deleted", id);
    }
}
