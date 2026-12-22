package com.code2knowledge.task.service;

import com.code2knowledge.authorization.constant.PermissionCodes;
import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.common.service.SearchKeywords;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.runtime.domain.entity.DeviceDO;
import com.code2knowledge.runtime.domain.vo.DeviceVO;
import com.code2knowledge.runtime.mapper.RuntimeMapper;
import com.code2knowledge.runtime.service.RuntimeService;
import com.code2knowledge.source.domain.vo.SourceVO;
import com.code2knowledge.source.mapper.SourceMapper;
import com.code2knowledge.task.constant.ExecutionAgents;
import com.code2knowledge.task.domain.dto.CreateTaskDTO;
import com.code2knowledge.task.domain.dto.TaskClaimDTO;
import com.code2knowledge.task.domain.dto.TaskControlDTO;
import com.code2knowledge.task.domain.dto.TaskReportDTO;
import com.code2knowledge.task.domain.entity.AnalysisSpecDO;
import com.code2knowledge.task.domain.entity.TaskDO;
import com.code2knowledge.task.domain.vo.TaskAckVO;
import com.code2knowledge.task.domain.vo.TaskLeaseVO;
import com.code2knowledge.task.domain.vo.TaskPageVO;
import com.code2knowledge.task.domain.vo.TaskVO;
import com.code2knowledge.task.mapper.AnalysisMapper;
import com.code2knowledge.task.mapper.TaskMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 私有来源预检编排；事务锁序企业→账户→设备，容量1、租约45秒、过期惰性结算，取消/撤权拒绝旧提交。
 * 只存无正文来源清单；创建和提交幂等，无自动重试、软删除、事件、Agent或发布，不保证离线宿主物理停止。
 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class TaskService {
    /** 校验设备回传并生成平台允许的任务消息。 */
    private final TaskReportPolicy reports;

    /** 任务与尝试事实。 */
    private final TaskMapper mapper;

    /** 逆向任务固定CLI，只在新增尝试前校验，不改写历史任务。 */
    private final AnalysisMapper analyses;

    /** 浏览器当前身份。 */
    private final IdentityService identity;

    /** 账户锁与事务审计。 */
    private final IdentityMapper accounts;

    /** 来源当前版本和逐项范围。 */
    private final SourceMapper sources;

    /** 角色动作与企业互斥。 */
    private final AuthorizationMapper authorization;

    /** 私有设备所有权。 */
    private final RuntimeMapper devices;

    /** 专用设备认证，禁止浏览器身份替代。 */
    private final RuntimeService runtime;

    /** 多来源当前授权，预检不增加额外来源。 */
    private final TaskSourceService taskSources;

    /**
     * @param input 明确名称、来源版本、设备和幂等UUID
     * @return 本人新任务或同请求原任务
     * @throws ApiException 参数400/动作403/对象404/冲突409
     */
    @Transactional
    public TaskVO create(CreateTaskDTO input) {
        return createBase(input, "PREFLIGHT");
    }

    /**
     * @param input 逆向领域已验证的基础输入
     * @return 仅供逆向服务同事务建立任务
     * @throws ApiException 缺逆向创建或分析资格403
     */
    @Transactional
    public TaskVO createAnalysis(CreateTaskDTO input) {
        return createBase(input, "ANALYSIS");
    }

    /**
     * @param input 显式基础输入
     * @param kind PREFLIGHT或ANALYSIS
     * @return 当前类别任务
     * @throws ApiException 无动作403或来源/设备失效
     */
    private TaskVO createBase(CreateTaskDTO input, String kind) {
        boolean analysis = !"PREFLIGHT".equals(kind);
        AccountDO actor =
                identity.require(
                        analysis ? PermissionCodes.ANALYSIS_CREATE : PermissionCodes.TASK_CREATE);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        lockOwner(actor);
        String name = IdentityService.text(input.getName(), 120, "任务名称");
        uuid(input.getRequestId());
        TaskDO previous = mapper.request(actor.getTenantId(), actor.getId(), input.getRequestId());
        if (previous != null) {
            if (!kind.equals(previous.getKind())
                    || !previous.getName().equals(name)
                    || !previous.getSourceId().equals(input.getSourceId())
                    || !previous.getDeviceId().equals(input.getDeviceId())
                    || input.getSourceRevision() == null
                    || previous.getSourceRevision() != input.getSourceRevision())
                conflict("创建幂等键已用于其他配置");
            return view(previous);
        }
        SourceVO source =
                sources.visible(
                        actor.getTenantId(), input.getSourceId(), actor.getId(), false, true);
        if (source == null || !"REPOSITORY".equals(source.getKind())) missing();
        if (input.getSourceRevision() == null || input.getSourceRevision() != source.getRevision())
            conflict("来源已变化，请重新选择");
        DeviceVO device = device(actor, input.getDeviceId());
        TaskDO task = new TaskDO();
        task.setId(UUID.randomUUID().toString());
        task.setKind(kind);
        task.setTenantId(actor.getTenantId());
        task.setOwnerId(actor.getId());
        task.setSourceId(source.getId());
        task.setSourceName(source.getName());
        task.setSourceRevision(source.getRevision());
        task.setBranch(source.getBranch());
        task.setDeviceId(device.getId());
        task.setDeviceName(device.getName());
        task.setName(name);
        task.setRequestId(input.getRequestId());
        mapper.insert(task);
        mapper.attempt(UUID.randomUUID().toString(), task.getId(), 1);
        accounts.audit(actor.getTenantId(), actor.getId(), "task.created", task.getId());
        return view(owned(actor, task.getId()));
    }

    /**
     * @param keyword 检索关键词，null或空白不筛选；最多120字符，权限和计数均在分页前过滤
     * @param page 从1开始页码
     * @return 本人分页；GET仅惰性结算到期
     * @throws ApiException 身份401/参数400
     */
    @Transactional
    public TaskPageVO list(int page, String keyword) {
        AccountDO actor = owner();
        identity.require(PermissionCodes.TASK_READ);
        if (page < 1 || page > 100000) reports.invalid();
        keyword = SearchKeywords.normalize(keyword);
        mapper.expire(actor.getTenantId(), actor.getId());
        List<TaskVO> result = new ArrayList<>();
        for (TaskDO task :
                mapper.list(actor.getTenantId(), actor.getId(), (page - 1) * 20, keyword))
            result.add(view(task));
        return new TaskPageVO(
                result, page, mapper.count(actor.getTenantId(), actor.getId(), keyword));
    }

    /**
     * @param id 本人任务UUID
     * @return 当前任务，GET仅结算到期
     * @throws ApiException 身份401/隐藏对象404
     */
    @Transactional
    public TaskVO get(String id) {
        AccountDO actor = owner();
        mapper.expire(actor.getTenantId(), actor.getId());
        TaskDO task = owned(actor, id);
        readPermission(task);
        return view(task);
    }

    /**
     * @param id 本人任务UUID
     * @return 全部尝试，新尝试在前，GET仅结算到期
     * @throws ApiException 隐藏对象404
     */
    @Transactional
    public List<TaskVO> attempts(String id) {
        AccountDO actor = owner();
        readPermission(owned(actor, id));
        mapper.expire(actor.getTenantId(), actor.getId());
        List<TaskVO> result = new ArrayList<>();
        for (TaskDO task : mapper.history(actor.getTenantId(), actor.getId(), id))
            result.add(view(task));
        return result;
    }

    /**
     * @param id 本人任务
     * @param input 当前控制版本
     * @param retry true新增尝试，false取消
     * @return 最新状态
     * @throws ApiException 身份401/对象404/版本或状态409；取消不保证物理停止
     */
    @Transactional
    public TaskVO control(String id, TaskControlDTO input, boolean retry) {
        AccountDO actor = owner();
        mapper.expire(actor.getTenantId(), actor.getId());
        TaskDO task = owned(actor, id);
        identity.require(
                "PREFLIGHT".equals(task.getKind())
                        ? (retry ? PermissionCodes.TASK_RETRY : PermissionCodes.TASK_CANCEL)
                        : (retry
                                ? PermissionCodes.ANALYSIS_RETRY
                                : PermissionCodes.ANALYSIS_CANCEL));
        if (input.getRevision() == null || input.getRevision() != task.getRevision())
            conflict("任务已变化，请刷新后重新确认");
        if (retry) {
            if (!actor.getId().equals(task.getOwnerId()))
                throw new ApiException(
                        403, "EXECUTION_OWNER_REQUIRED", "请由任务所有者使用其设备重试；管理员可查看和取消任务");
            if ("ANALYSIS".equals(task.getKind())) {
                AnalysisSpecDO spec = analyses.spec(task.getId());
                if (spec == null) conflict("逆向任务配置不存在，请重新创建");
                if (!ExecutionAgents.LEGACY_AGENT.equals(spec.getAgentId()))
                    ExecutionAgents.normalize(spec.getAgentId());
            }
            if (!("FAILED".equals(task.getState())
                    || "EXPIRED".equals(task.getState())
                    || "CANCELLED".equals(task.getState()))) conflict("仅失败、过期或取消任务可以重试");
            if (eligibleSource(task) == null) conflict("来源配置或分析授权已变化，请重新创建任务");
            device(actor, task.getDeviceId());
            mapper.bump(id, true);
            mapper.attempt(UUID.randomUUID().toString(), id, task.getAttemptNumber() + 1);
        } else {
            if ("CANCELLED".equals(task.getState())) return view(task);
            if (!active(task)) conflict("任务已结束，不能取消");
            finish(task, "CANCELLED", "平台已取消；离线设备可能尚未停止");
            mapper.bump(id, false);
        }
        accounts.audit(
                actor.getTenantId(), actor.getId(), retry ? "task.retried" : "task.cancelled", id);
        return view(owned(actor, id));
    }

    /**
     * @param header 设备Bearer
     * @param input 协议版本，1为旧本地预检、2携带来源定位
     * @return 原子容量1领取结果，无任务available=false
     * @throws ApiException 凭证401/版本409
     */
    @Transactional
    public TaskLeaseVO claim(String header, TaskClaimDTO input) {
        return claimKind(header, input, "PREFLIGHT");
    }

    /**
     * @param header 专用设备Bearer
     * @param input 版本1；逆向领取独立路由，不让旧客户端误执行
     * @return 原子共享容量的租约
     * @throws ApiException 设备401/协议409
     */
    @Transactional
    public TaskLeaseVO claimAnalysis(String header, TaskClaimDTO input) {
        return claimKind(header, input, "ANALYSIS");
    }

    /**
     * @param header 设备Bearer
     * @param input 协议版本
     * @param kind PREFLIGHT或ANALYSIS领取类别
     * @return 原子容量1领取；调用方事务保护
     */
    private TaskLeaseVO claimKind(String header, TaskClaimDTO input, String kind) {
        boolean analysis = !"PREFLIGHT".equals(kind);
        DeviceDO device = runtime.taskDevice(header);
        boolean includeLocator = !analysis && "2".equals(input.getVersion());
        if (analysis
                ? !"4".equals(input.getVersion())
                : !includeLocator && !"1".equals(input.getVersion())) conflict("任务协议不支持，请升级运行时");
        mapper.expire(device.getTenantId(), device.getOwnerId());
        if (mapper.active(device.getTenantId(), device.getId()) > 0) return empty(includeLocator);
        List<TaskDO> pending =
                "PREFLIGHT".equals(kind)
                        ? mapper.pending(device.getTenantId(), device.getOwnerId(), device.getId())
                        : mapper.pendingAnalysis(
                                input.isIncremental(),
                                device.getTenantId(),
                                device.getOwnerId(),
                                device.getId());
        for (TaskDO task : pending) {
            SourceVO source = eligibleSource(task);
            if (source == null) {
                finish(task, "FAILED", "来源配置或分析授权已失效");
                continue;
            }
            String lease = UUID.randomUUID().toString();
            if (mapper.lease(task.getAttemptId(), lease) == 1) {
                accounts.audit(task.getTenantId(), task.getOwnerId(), "task.leased", task.getId());
                return new TaskLeaseVO(
                        true,
                        task.getId(),
                        task.getAttemptId(),
                        lease,
                        task.getAttemptNumber(),
                        task.getSourceId(),
                        task.getSourceRevision(),
                        task.getBranch(),
                        includeLocator ? source.getLocator() : null);
            }
        }
        return empty(includeLocator);
    }

    /**
     * 重新认证设备和当前动作/范围/版本/租约，valid=false同事务结算，不抛异常回滚失效状态；同结果重放幂等。
     *
     * @param header 设备Bearer，不记录
     * @param id 任务UUID
     * @param input 尝试、租约、清单或固定失败码
     * @param complete true提交false续租
     * @return 当前确认，valid=false必须停止，不允许旧尝试继续提交
     * @throws ApiException 身份401/对象404/字段400/不同终态结果409
     */
    @Transactional
    public TaskAckVO report(String header, String id, TaskReportDTO input, boolean complete) {
        return reportInternal(header, id, input, complete, true);
    }

    /**
     * 核验日志归属与当前来源授权，不延长任务租约；补传不能使已失去执行器的任务保持运行。
     *
     * @param header 当前设备Bearer，不记录
     * @param id 任务UUID
     * @param input 固定尝试、租约与fence，不包含业务结果
     * @return 当前授权事实；终态仍需调用方明确决定可否补传
     * @throws ApiException 设备身份无效401或任务归属不匹配404
     */
    @Transactional
    public TaskAckVO authorizeOutput(String header, String id, TaskReportDTO input) {
        return reportInternal(header, id, input, false, false);
    }

    /**
     * @param header 设备Bearer，不记录
     * @param id 任务UUID
     * @param input 固定尝试与可选结果
     * @param complete 是否提交业务终态
     * @param renew 是否延长活动租约；日志仅校验身份
     * @return 当前任务确认，失效时拒绝旧执行器
     * @throws ApiException 身份、对象、字段或幂等冲突时抛出对应错误
     */
    private TaskAckVO reportInternal(
            String header, String id, TaskReportDTO input, boolean complete, boolean renew) {
        DeviceDO device = runtime.taskDevice(header);
        mapper.expire(device.getTenantId(), device.getOwnerId());
        TaskDO task = mapper.find(device.getTenantId(), device.getOwnerId(), id);
        if (task == null || !device.getId().equals(task.getDeviceId())) missing();
        if (input.getFence() == null
                || input.getFence() != task.getAttemptNumber()
                || !task.getAttemptId().equals(input.getAttemptId())
                || !task.getLeaseId().equals(input.getLeaseId()))
            return new TaskAckVO(false, "REJECTED");
        if (eligibleSource(task) == null) {
            if (active(task)) finish(task, "FAILED", "来源配置或分析授权已失效");
            return new TaskAckVO(false, "REJECTED");
        }
        if ("SUCCEEDED".equals(task.getState()) || "FAILED".equals(task.getState())) {
            if (!complete) return new TaskAckVO(false, task.getState());
            reports.validateReport(input);
            if (task.getState().equals(input.getOutcome())
                    && task.getCommitId().equals(input.getCommitId())
                    && task.getArchiveSha256().equals(input.getArchiveSha256())
                    && task.getFileCount() == input.getFileCount()
                    && task.getArchiveBytes() == input.getArchiveBytes()
                    && task.getMessage().equals(reports.reportMessage(input, task)))
                return new TaskAckVO(true, task.getState());
            conflict("该尝试已提交不同结果，禁止覆盖");
        }
        if (complete && "ANALYSIS".equals(task.getKind()) && !"FAILED".equals(input.getOutcome()))
            reports.invalid();
        if (!"RUNNING".equals(task.getState()) || task.isExpired())
            return new TaskAckVO(false, task.getState());
        if (!complete)
            return new TaskAckVO(!renew || mapper.renew(task.getAttemptId()) == 1, "RUNNING");
        reports.validateReport(input);
        if (mapper.finish(
                        task.getAttemptId(),
                        input.getOutcome(),
                        reports.reportMessage(input, task),
                        input.getCommitId(),
                        input.getArchiveSha256(),
                        input.getFileCount(),
                        input.getArchiveBytes())
                == 0) return new TaskAckVO(false, "EXPIRED");
        accounts.audit(task.getTenantId(), task.getOwnerId(), "task.completed", task.getId());
        return new TaskAckVO(true, input.getOutcome());
    }

    /**
     * @param task 当前任务
     * @return 动作、版本、类型及逐项范围全部有效时返回已授权来源，否则null
     */
    private SourceVO eligibleSource(TaskDO task) {
        if (!authorization
                        .effective(task.getTenantId(), task.getOwnerId())
                        .contains(PermissionCodes.SOURCE_ANALYZE)
                || !authorization
                        .effective(task.getTenantId(), task.getOwnerId())
                        .contains(
                                "PREFLIGHT".equals(task.getKind())
                                        ? PermissionCodes.TASK_CREATE
                                        : PermissionCodes.ANALYSIS_CREATE)) return null;
        SourceVO source =
                sources.visible(
                        task.getTenantId(), task.getSourceId(), task.getOwnerId(), false, true);
        return taskSources.eligible(task)
                        && source != null
                        && source.getRevision() == task.getSourceRevision()
                        && source.getBranch().equals(task.getBranch())
                        && "REPOSITORY".equals(source.getKind())
                ? source
                : null;
    }

    /**
     * @param actor 当前身份
     * @param id 本人设备UUID
     * @return 有效设备，可离线排队
     * @throws ApiException 非本人404/已失效409
     */
    private DeviceVO device(AccountDO actor, String id) {
        DeviceDO locked = devices.lockOwned(actor.getTenantId(), actor.getId(), id);
        if (locked == null) missing();
        for (DeviceVO value : devices.list(actor.getTenantId(), actor.getId()))
            if (value.getId().equals(id)) {
                if ("REVOKED".equals(value.getStatus())) conflict("设备已失效，请重新选择");
                return value;
            }
        missing();
        return null;
    }

    /**
     * @return 有效本人身份，企业→账户锁；撤权后仍可查看历史和取消
     * @throws ApiException 身份401
     */
    private AccountDO owner() {
        AccountDO actor = identity.current();
        authorization.lockTenant(actor.getTenantId());
        actor = identity.current();
        lockOwner(actor);
        return actor;
    }

    /**
     * @param actor 当前身份
     * @throws ApiException 等待锁期间失效401
     */
    private void lockOwner(AccountDO actor) {
        AccountDO latest = accounts.lockById(actor.getId());
        if (latest == null
                || !latest.isEnabled()
                || latest.getAuthVersion() != actor.getAuthVersion())
            throw new ApiException(401, "UNAUTHENTICATED", "请重新登录");
    }

    /**
     * @param actor 当前身份
     * @param id 本人任务
     * @return 私有任务事实
     * @throws ApiException 隐藏对象404
     */
    private TaskDO owned(AccountDO actor, String id) {
        TaskDO task = mapper.find(actor.getTenantId(), actor.getId(), id);
        if (task == null) missing();
        return task;
    }

    /**
     * @param task 当前尝试
     * @return 是否仍可取消或结算
     */
    private boolean active(TaskDO task) {
        return "QUEUED".equals(task.getState()) || "RUNNING".equals(task.getState());
    }

    /**
     * @param task 当前尝试
     * @param state 固定终态
     * @param message 固定中文提示，不含设备日志
     */
    private void finish(TaskDO task, String state, String message) {
        mapper.finish(task.getAttemptId(), state, message, "", "", 0, 0);
    }

    /**
     * @param task 内部事实
     * @return 去掉租约、企业、幂等键的公开视图
     */
    private TaskVO view(TaskDO task) {
        return new TaskVO(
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
                task.getUpdatedAt());
    }

    /**
     * @param includeLocator 是否为预检协议2
     * @return 无任务租约，仅协议2包含空定位
     */
    private TaskLeaseVO empty(boolean includeLocator) {
        return new TaskLeaseVO(false, "", "", "", 0, "", 0, "", includeLocator ? "" : null);
    }

    /**
     * @param value 客户端创建幂等UUID
     * @throws ApiException 非法格式400
     */
    private void uuid(String value) {
        if (value == null
                || !value.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))
            reports.invalid();
    }

    /**
     * @param message 固定恢复提示
     * @throws ApiException 409，不自动覆盖或重试
     */
    private void conflict(String message) {
        throw new ApiException(409, "TASK_CONFLICT", message);
    }

    /**
     * @throws ApiException 404，不泄漏他人任务或设备
     */
    private void missing() {
        throw new ApiException(404, "NOT_FOUND", "任务或关联对象不存在或无权访问");
    }

    /**
     * @param task 已核所有者的任务
     * @throws ApiException 当前类别历史读取动作失效403；不以预检读取替代逆向读取
     */
    private void readPermission(TaskDO task) {
        identity.require(
                "PREFLIGHT".equals(task.getKind())
                        ? PermissionCodes.TASK_READ
                        : PermissionCodes.ANALYSIS_READ);
    }
}
