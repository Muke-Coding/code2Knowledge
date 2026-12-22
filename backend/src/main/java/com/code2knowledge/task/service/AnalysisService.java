package com.code2knowledge.task.service;

import com.code2knowledge.authorization.constant.PermissionCodes;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.common.service.SearchKeywords;
import com.code2knowledge.directory.mapper.DirectorySelectionMapper;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.source.domain.vo.SourceVO;
import com.code2knowledge.source.mapper.SourceMapper;
import com.code2knowledge.task.domain.dto.*;
import com.code2knowledge.task.domain.entity.AnalysisSpecDO;
import com.code2knowledge.task.domain.vo.*;
import com.code2knowledge.task.mapper.*;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 多来源逆向短事务编排；共享既有任务租约和私有设备容量，模型配置仅在设备本机，无模型/文件/对象IO。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class AnalysisService {
    /** 以可信任务关联固定增量版本。 */
    private final com.code2knowledge.incremental.service.BaselineService bases;

    /** 就绪检查和正式任务共用的范围规范化。 */
    private final com.code2knowledge.task.service.AnalysisSelectionService selection;

    /** 目录关联筛选前重查目录可见；不赋予任何来源或内容权限。 */
    private final com.code2knowledge.catalog.service.CatalogService catalogAccess;

    /** 当前来源动作资格与企业互斥。 */
    private final IdentityService identity;

    /** 既有可靠尝试、控制及领取。 */
    private final TaskService tasks;

    /** 不可变业务范围与全部来源。 */
    private final AnalysisMapper mapper;

    /** 同一任务表的逆向分页。 */
    private final TaskMapper taskMapper;

    /** 当前逐项分析资格。 */
    private final SourceMapper sources;

    /** 设备资料目录选择完成事实；目录路径不进入平台。 */
    private final DirectorySelectionMapper directorySelections;

    /**
     * @param input 明确多仓库、资料选择、范围与本人设备
     * @return 201语义的本人任务，相同请求原样返回
     * @throws ApiException 参数400/动作403/来源404/版本或幂等409；全部定义同事务
     */
    @Transactional
    public AnalysisTaskVO create(AnalysisCreateDTO input) {
        AccountDO actor = identity.require(PermissionCodes.ANALYSIS_CREATE);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        if (input == null) invalid("请提供逆向任务配置");
        if (input.getSources() == null || input.getSources().isEmpty()) invalid("请至少选择一个代码仓库");
        if (input.getSources().size() > 16) invalid("单工单最多选择16个仓库或资料");
        if (!("INCLUDE".equals(input.getDocumentsChoice())
                || "NONE".equals(input.getDocumentsChoice()))) invalid("请选择添加资料或仅代码");
        String agentId =
                com.code2knowledge.task.constant.ExecutionAgents.normalize(input.getAgentId());
        String name = IdentityService.text(input.getName(), 120, "任务名称");
        String product = knowledgeSlug(input.getProduct(), "产品标识"),
                domain = knowledgeSlug(input.getDomain(), "业务域标识"),
                scope = IdentityService.text(input.getScope(), 2000, "业务范围");
        List<AnalysisSourceVO> selected = new ArrayList<>();
        Set<String> ids = new HashSet<>(), aliases = new HashSet<>();
        int documents = 0;
        for (AnalysisSourceDTO reference : input.getSources()) {
            if (reference == null || reference.getSourceId() == null) invalid("存在未选择仓库或资料的条目");
            if (!ids.add(reference.getSourceId())) invalid("仓库或资料重复选择，请移除重复条目");
            String alias = slug(reference.getAlias());
            if (!aliases.add(alias)) invalid("仓库或资料内部别名重复，请重新保存工单后执行");
            SourceVO source =
                    sources.visible(
                            actor.getTenantId(),
                            reference.getSourceId(),
                            actor.getId(),
                            false,
                            true);
            if (source == null) throw new ApiException(404, "NOT_FOUND", "来源不存在或无分析授权");
            if (reference.getRevision() == null || reference.getRevision() != source.getRevision())
                throw new ApiException(409, "SOURCE_CHANGED", "来源已变化，请重新选择");
            String selectionId =
                    reference.getDirectorySelectionId() == null
                            ? ""
                            : reference.getDirectorySelectionId();
            if (!selectionId.isEmpty()) {
                if (!"DOCUMENT".equals(source.getKind())
                        || input.getDeviceId() == null
                        || directorySelections.completed(
                                        actor.getTenantId(),
                                        actor.getId(),
                                        input.getDeviceId(),
                                        source.getId(),
                                        source.getRevision(),
                                        selectionId)
                                != 1)
                    throw new ApiException(
                            409, "DIRECTORY_SELECTION_REQUIRED", "设备资料目录尚未完成选择，请重新选择");
            }
            if ("DOCUMENT".equals(source.getKind())) documents++;
            selected.add(selection.select(reference, source));
        }
        if (documents == selected.size()) invalid("请至少选择一个代码仓库，不能仅选择资料");
        if ("INCLUDE".equals(input.getDocumentsChoice()) && documents == 0)
            invalid("已选择添加资料，请选择资料及设备目录，或改为仅代码");
        if ("NONE".equals(input.getDocumentsChoice()) && documents != 0)
            invalid("已选择仅代码，请移除资料条目，或改为添加资料");
        selected.sort(Comparator.comparing(AnalysisSourceVO::getAlias));
        com.code2knowledge.task.domain.entity.TaskDO previous =
                taskMapper.request(actor.getTenantId(), actor.getId(), input.getRequestId());
        if (previous != null) {
            AnalysisSpecDO spec = mapper.spec(previous.getId());
            if (spec == null
                    || !Objects.equals(spec.getAgentId(), agentId)
                    || !Objects.equals(previous.getName(), name)
                    || !Objects.equals(previous.getDeviceId(), input.getDeviceId())
                    || !spec.getProduct().equals(product)
                    || !spec.getDomain().equals(domain)
                    || !spec.getScope().equals(scope)
                    || !spec.getDocumentsChoice().equals(input.getDocumentsChoice())
                    || !mapper.sources(previous.getId()).equals(selected))
                throw new ApiException(409, "TASK_CONFLICT", "创建幂等键已用于其他输入");
            return get(previous.getId());
        }
        AnalysisSourceVO first =
                selected.stream()
                        .filter(value -> "REPOSITORY".equals(value.getKind()))
                        .findFirst()
                        .get();
        CreateTaskDTO base = new CreateTaskDTO();
        base.setName(name);
        base.setDeviceId(input.getDeviceId());
        base.setRequestId(input.getRequestId());
        base.setSourceId(first.getSourceId());
        base.setSourceRevision(first.getRevision());
        TaskVO task = tasks.createAnalysis(base);
        AnalysisSpecDO spec = new AnalysisSpecDO();
        spec.setTaskId(task.getId());
        spec.setProduct(product);
        spec.setDomain(domain);
        spec.setScope(scope);
        spec.setDocumentsChoice(input.getDocumentsChoice());
        spec.setAgentId(agentId);
        mapper.insert(spec);
        for (AnalysisSourceVO source : selected) mapper.source(task.getId(), source);
        return get(task.getId());
    }

    /**
     * @param state 可选尝试状态，空串不限定，未知值拒绝
     * @param systemId 可选可读系统UUID；空串不筛选，关联不扩大内容权限
     * @param keyword 检索关键词，null或空白不筛选；最多120字符，权限和计数均在分页前过滤
     * @param page 从1开始页码
     * @return 本人任务分页；保留历史可见以便取消/重试，创建仍需当前授权
     * @throws ApiException 身份401/参数400
     */
    @Transactional
    public AnalysisPageVO list(int page, String keyword, String systemId, String state) {
        if (state == null) state = "";
        if (!state.isEmpty()
                && !java.util.Arrays.asList(
                                "QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED")
                        .contains(state)) invalid();
        if (systemId == null) systemId = "";
        if (!systemId.isEmpty()) catalogAccess.get(systemId);
        AccountDO actor = identity.require(PermissionCodes.ANALYSIS_READ);
        if (page < 1 || page > 100000) invalid();
        keyword = SearchKeywords.normalize(keyword);
        taskMapper.expire(actor.getTenantId(), actor.getId());
        List<AnalysisTaskVO> result = new ArrayList<>();
        for (com.code2knowledge.task.domain.entity.TaskDO row :
                taskMapper.listAnalysis(
                        actor.getTenantId(),
                        actor.getId(),
                        (page - 1) * 20,
                        keyword,
                        systemId,
                        state)) result.add(get(row.getId()));
        return new AnalysisPageVO(
                result,
                page,
                taskMapper.countAnalysis(
                        actor.getTenantId(), actor.getId(), keyword, systemId, state));
    }

    /**
     * @param id 本人逆向任务UUID
     * @return 私有固定范围与当前尝试；不含租约或本地模型配置
     * @throws ApiException 不存在或非本人404
     */
    @Transactional
    public AnalysisTaskVO get(String id) {
        TaskVO task = tasks.get(id);
        AnalysisSpecDO spec = mapper.spec(id);
        if (spec == null) throw new ApiException(404, "NOT_FOUND", "逆向任务不存在");
        String candidate = mapper.candidate(task.getAttemptId());
        return new AnalysisTaskVO(
                task.getId(),
                task.getSourceId(),
                task.getSourceName(),
                task.getSourceRevision(),
                task.getBranch(),
                task.getDeviceId(),
                task.getDeviceName(),
                task.getName(),
                task.getRevision(),
                task.getAttemptNumber(),
                task.getAttemptId(),
                task.getState(),
                task.getCommitId(),
                task.getArchiveSha256(),
                task.getFileCount(),
                task.getArchiveBytes(),
                task.getMessage(),
                task.getCreatedAt(),
                task.getUpdatedAt(),
                spec.getProduct(),
                spec.getDomain(),
                spec.getScope(),
                spec.getDocumentsChoice(),
                mapper.sources(id),
                candidate == null ? "" : candidate,
                spec.getAgentId());
    }

    /**
     * @param id 本人逆向UUID
     * @param input 控制版本
     * @param retry 是否手动重试
     * @return 当前状态；与预检相同短事务fencing，重试重新核全部来源
     */
    @Transactional
    public AnalysisTaskVO control(String id, TaskControlDTO input, boolean retry) {
        get(id);
        tasks.control(id, input, retry);
        return get(id);
    }

    /**
     * @param header 专用设备Bearer
     * @param input 版本1
     * @return 只含逆向固定输入的独立租约，不下发模型、命令或绝对路径
     * @throws ApiException 设备401/协议409
     */
    public AnalysisLeaseVO claim(String header, TaskClaimDTO input) {
        TaskLeaseVO lease = tasks.claimAnalysis(header, input);
        if (!lease.isAvailable())
            return new AnalysisLeaseVO(
                    false,
                    "",
                    "",
                    "",
                    0,
                    "",
                    0,
                    "",
                    "",
                    "",
                    "",
                    "",
                    Collections.emptyList(),
                    "",
                    null);
        AnalysisSpecDO spec = mapper.spec(lease.getTaskId());
        var payload = bases.payload(lease.getTaskId());
        if (payload != null && !bases.eligible(lease.getTaskId()))
            throw new ApiException(409, "BASE_CHANGED", "增量授权或基线已变化");
        return new AnalysisLeaseVO(
                true,
                lease.getTaskId(),
                lease.getAttemptId(),
                lease.getLeaseId(),
                lease.getFence(),
                lease.getSourceId(),
                lease.getSourceRevision(),
                lease.getBranch(),
                spec.getProduct(),
                spec.getDomain(),
                spec.getScope(),
                spec.getDocumentsChoice(),
                mapper.sources(lease.getTaskId()),
                spec.getAgentId(),
                payload);
    }

    /** 全来源当前权限用于Agent输出读取；不让任务历史查看权扩大为来源内容权。 */
    private final TaskSourceService taskSourceAccess;

    /**
     * 同事务复用设备认证、当前动作、来源和租约fence校验，当前授权通过才写分页Agent输出；不投递外部消息。
     *
     * @param header 设备专用Bearer，不记录
     * @param id 当前逆向任务UUID
     * @param input 当前尝试身份及输出片段
     * @return 有效确认；失效返回valid=false，不写事件；同序号同字节重放幂等，新增片段独立计量，已结束尝试仍可在当前授权下补传
     * @throws ApiException 参数400、设备401、对象404、序号冲突409；不会回显设备输入
     */
    @Transactional
    public TaskAckVO event(String header, String id, ExecutionEventDTO input) {
        if (input == null
                || input.getSequence() == null
                || input.getSequence() < 1
                || !Arrays.asList("stdout", "stderr", "runtime").contains(input.getStream())
                || input.getData() == null
                || input.getData().length() > 5464)
            throw new ApiException(400, "INVALID_OUTPUT", "Agent输出片段格式或大小无效");
        int decodedBytes;
        try {
            byte[] bytes = java.util.Base64.getDecoder().decode(input.getData());
            if (bytes.length < 1
                    || bytes.length > 4096
                    || !java.util.Base64.getEncoder().encodeToString(bytes).equals(input.getData()))
                throw new IllegalArgumentException("invalid output");
            decodedBytes = bytes.length;
        } catch (IllegalArgumentException invalid) {
            throw new ApiException(400, "INVALID_OUTPUT", "Agent输出编码无效");
        }
        TaskReportDTO receipt = new TaskReportDTO();
        receipt.setAttemptId(input.getAttemptId());
        receipt.setLeaseId(input.getLeaseId());
        receipt.setFence(input.getFence());
        TaskAckVO ack = tasks.authorizeOutput(header, id, receipt);
        if (ack.isValid()
                || "SUCCEEDED".equals(ack.getState())
                || "FAILED".equals(ack.getState())) {
            if (mapper.spec(id) == null) throw new ApiException(404, "NOT_FOUND", "逆向任务不存在");
            if (!mapper.sameEvent(
                            input.getAttemptId(),
                            input.getSequence(),
                            input.getStream(),
                            input.getData())
                    && mapper.appendEvent(
                                    input.getAttemptId(),
                                    input.getSequence(),
                                    input.getStream(),
                                    input.getData(),
                                    decodedBytes)
                            != 1)
                throw new ApiException(409, "EXECUTION_LOG_CONFLICT", "日志序号已被不同内容占用");
            return new TaskAckVO(true, ack.getState());
        }
        return ack;
    }

    /**
     * @param id 本人逆向UUID
     * @param attemptId 可选历史尝试UUID；空字符串使用当前尝试，不能跨任务访问
     * @param after 已读取的输出序号，0表示从头读取
     * @return 最多200片指定尝试输出；空列表表示暂无后续输出，历史读取仍复核当前权限
     * @throws ApiException 身份401、动作403、对象或全部来源当前授权失效404；读取不执行模型
     */
    @Transactional
    public List<ExecutionEventVO> events(String id, int after, String attemptId) {
        if (after < 0) throw new ApiException(400, "INVALID_CURSOR", "输出游标无效");
        AnalysisTaskVO current = get(id);
        AccountDO actor = identity.require(PermissionCodes.SOURCE_ANALYZE);
        com.code2knowledge.task.domain.entity.TaskDO task =
                taskMapper.find(actor.getTenantId(), actor.getId(), id);
        if (task == null || !taskSourceAccess.eligible(task))
            throw new ApiException(404, "NOT_FOUND", "任务或来源不可用");
        String selected = current.getAttemptId();
        if (!attemptId.isEmpty() && !attemptId.equals(selected)) {
            boolean found = false;
            for (TaskVO attempt : tasks.attempts(id)) {
                if (attemptId.equals(attempt.getAttemptId())) {
                    selected = attemptId;
                    found = true;
                    break;
                }
            }
            if (!found) throw new ApiException(404, "NOT_FOUND", "执行记录不存在");
        }
        return mapper.events(selected, after);
    }

    /**
     * @param value 产品或业务域标识
     * @param field 可读字段名称
     * @return 固定Skill支持的小写单短横分隔标识，最大80字符
     * @throws ApiException 不符契约400，在模型调用之前拒绝
     */
    private String knowledgeSlug(String value, String field) {
        if (value == null || value.length() > 80 || !value.matches("[a-z0-9]+(?:-[a-z0-9]+)*"))
            invalid(field + "格式无效，请重新保存工单后执行");
        return value;
    }

    /**
     * @param value 用户材料slug
     * @return 1至80字符小写稳定别名
     * @throws ApiException 不接受路径/命令/空值400
     */
    private String slug(String value) {
        if (value == null || !value.matches("[a-z0-9][a-z0-9_-]{0,79}"))
            invalid("仓库或资料内部别名格式无效，请重新保存工单后执行");
        return value;
    }

    /**
     * @throws ApiException 任务操作或分页参数不合法时400，不推断业务范围
     */
    private void invalid() {
        invalid("任务操作或分页参数无效，请刷新后重试");
    }

    /**
     * @param message 固定字段提示，不拼入仓库内容、密钥或原始异常 @throws ApiException 参数不符时返回400。
     */
    private void invalid(String message) {
        throw new ApiException(400, "INVALID_ANALYSIS", message);
    }
}
