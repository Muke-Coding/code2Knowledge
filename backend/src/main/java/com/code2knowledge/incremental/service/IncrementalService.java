package com.code2knowledge.incremental.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.incremental.domain.entity.IncrementalDO;
import com.code2knowledge.incremental.mapper.IncrementalMapper;
import com.code2knowledge.knowledge.domain.entity.KnowledgePackageDO;
import com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper;
import com.code2knowledge.runtime.mapper.RuntimeMapper;
import com.code2knowledge.task.domain.dto.*;
import com.code2knowledge.task.mapper.AnalysisMapper;
import com.code2knowledge.workorder.domain.dto.WorkorderSaveDTO;
import com.code2knowledge.workorder.service.WorkorderService;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 手动、定时和机器人共用入口；不在后台代替用户审核或发布。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class IncrementalService {
    /** 每次重新鉴权。 */
    private final IdentityService identity;

    /** 稳定快照。 */
    private final KnowledgeSnapshotMapper snapshots;

    /** 取证范围。 */
    private final BaselineService bases;

    /** 设备归属。 */
    private final RuntimeMapper devices;

    /** 任务事实。 */
    private final AnalysisMapper analyses;

    /** 新工单。 */
    private final WorkorderService orders;

    /** 租户内更新关联。 */
    private final IncrementalMapper jobs;

    /**
     * @param collectionId 集合
     * @return 当前已发布包的检测状态；不主动派发
     */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> status(String collectionId) {
        var actor = identity.require("analysis.read");
        String system = bases.access(actor, collectionId);
        var result = new ArrayList<Map<String, Object>>();
        for (var p : snapshots.packages(actor.getTenantId(), collectionId))
            if (!p.getOriginReleaseId().isEmpty())
                result.add(
                        view(
                                actor,
                                system,
                                p,
                                jobs.latest(
                                        actor.getTenantId(),
                                        actor.getId(),
                                        p.getId(),
                                        p.getOriginReleaseId())));
        return result;
    }

    /**
     * @param actor 本人
     * @param system 所属系统
     * @param p 包身份
     * @param job 可空检查
     * @return 不泄漏其他人设备及工单标识的展示结果
     */
    private Map<String, Object> view(
            AccountDO actor, String system, KnowledgePackageDO p, IncrementalDO job) {
        Map<String, Object> v = new LinkedHashMap<>();
        v.put("packageId", p.getId());
        v.put("name", p.getName());
        v.put("originReleaseId", p.getOriginReleaseId());
        v.put("message", "");
        v.put("changedFiles", job == null ? 0 : job.getChangedFiles());
        v.put("checkedAt", job == null ? "" : Objects.toString(job.getCheckedAt(), ""));
        v.put(
                "workorderId",
                job != null
                                && (actor.getId().equals(job.getOwnerId())
                                        || identity.administrator(actor))
                        ? Objects.toString(job.getWorkorderId(), "")
                        : "");
        v.put("canCalibrate", false);
        String state = job == null ? "UNCHECKED" : job.getState();
        try {
            var candidate = snapshots.publishedCandidate(p.getOriginReleaseId(), p.getId());
            var selected = bases.scope(actor, system, candidate);
            v.put("canCalibrate", !selected.isEmpty());
            if (!"RUNNING".equals(state) && bases.commits(candidate, selected).isEmpty()) {
                state = "CALIBRATE";
                v.put("message", selected.isEmpty() ? "未记录工单范围，请新建全量工单并发布至此包" : "含资料或缺少提交基线，请全量校准");
            }
        } catch (ApiException e) {
            state = "CALIBRATE";
            v.put("message", "请核对仓库配置和系统授权");
        }
        if ("CHANGED".equals(state)) v.put("relatedSystems", bases.related(actor, job));
        if ("FAILED".equals(state)) v.put("message", "检查失败，请确认设备的 Git 权限和网络后重试");
        // 草稿占用本次基线，但尚未派发，不应触发前端持续轮询。
        if ("RUNNING".equals(state) && job.getTaskId() == null && job.getWorkorderId() != null)
            state = "DRAFT";
        v.put("state", state);
        return v;
    }

    /**
     * @param collectionId 集合
     * @param packageId 知识包
     * @param deviceId 本人设备
     * @param agentId 选定CLI
     * @param mode 检查、更新或显式校准
     * @param requestId 幂等键
     * @return 操作结果
     * @throws ApiException 不可访问、参数冲突或基线失效
     */
    @Transactional
    public Map<String, Object> run(
            String collectionId,
            String packageId,
            String deviceId,
            String agentId,
            String mode,
            String requestId) {
        var actor = identity.require("analysis.create");
        String system = bases.access(actor, collectionId);
        String tenant = actor.getTenantId(), owner = actor.getId();
        if (mode == null
                || !Set.of("CHECK", "UPDATE", "CALIBRATE", "DRAFT").contains(mode)
                || !("CHECK".equals(mode) && Objects.toString(agentId, "").isEmpty()
                        || "codex".equals(agentId)
                        || "claude".equals(agentId))
                || requestId == null
                || !requestId.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"))
            throw new ApiException(400, "INVALID_UPDATE", "请检查更新参数");
        var device = devices.lockOwned(tenant, owner, deviceId);
        if (device == null || device.isRevoked())
            throw new ApiException(404, "NOT_FOUND", "请选择本人可用设备");
        var pack =
                snapshots.packages(tenant, collectionId).stream()
                        .filter(
                                p ->
                                        p.getId().equals(packageId)
                                                && !p.getOriginReleaseId().isEmpty())
                        .findFirst()
                        .orElseThrow(() -> new ApiException(404, "NOT_FOUND", "知识包未发布"));
        var old = jobs.request(requestId);
        if (old != null) {
            if (!owner.equals(old.getOwnerId())
                    || !packageId.equals(old.getPackageId())
                    || !deviceId.equals(old.getDeviceId())
                    || !("DRAFT".equals(mode) ? "UPDATE" : mode).equals(old.getMode())
                    || !Objects.toString(agentId, "").equals(old.getAgentId())
                    || !pack.getOriginReleaseId().equals(old.getOriginReleaseId()))
                throw new ApiException(409, "REQUEST_CHANGED", "请求已变化，请刷新");
            return view(actor, system, pack, old);
        }
        var previous = jobs.latest(tenant, owner, packageId, pack.getOriginReleaseId());
        // 管理员可查看他人的检查状态，但不能将他人设备生成的检查快照用于本人更新。
        if (previous != null
                && "CHECK".equals(previous.getMode())
                && !owner.equals(previous.getOwnerId())) previous = null;
        if (previous != null
                && ("RUNNING".equals(previous.getState())
                        || ("CHECKING".equals(previous.getState())
                                && deviceId.equals(previous.getDeviceId())
                                && "CHECK".equals(mode))))
            return view(actor, system, pack, previous);
        var candidate = snapshots.publishedCandidate(pack.getOriginReleaseId(), packageId);
        var selected = bases.scope(actor, system, candidate);
        if (selected.isEmpty()
                || (!"CALIBRATE".equals(mode) && bases.commits(candidate, selected).isEmpty()))
            throw new ApiException(409, "NO_BASELINE", "缺少可验证的代码基线，请先全量校准");
        var row = new IncrementalDO();
        row.setRequestId(requestId);
        row.setOwnerId(owner);
        row.setTenantId(tenant);
        row.setDeviceId(deviceId);
        row.setCollectionId(collectionId);
        row.setPackageId(packageId);
        row.setOriginReleaseId(pack.getOriginReleaseId());
        row.setMode("DRAFT".equals(mode) ? "UPDATE" : mode);
        row.setAgentId(Objects.toString(agentId, ""));
        row.setTargets("{}");
        row.setChangedFiles(0);
        row.setState("CHECKING");
        if (!"CHECK".equals(mode)) {
            if ("UPDATE".equals(row.getMode())) {
                if (previous == null || !"CHANGED".equals(previous.getState()))
                    throw new ApiException(409, "CHECK_REQUIRED", "请先检查代码更新");
                row.setTargets(previous.getTargets());
                row.setChangedFiles(previous.getChangedFiles());
            }
            var spec = analyses.spec(candidate.getTaskId());
            var def = new AnalysisCreateDTO();
            def.setSystemId(system);
            def.setName(
                    ("UPDATE".equals(row.getMode()) ? "增量更新 · " : "全量校准 · ")
                            + pack.getName().substring(0, Math.min(100, pack.getName().length())));
            def.setProduct(spec.getProduct());
            def.setDomain(spec.getDomain());
            def.setScope(spec.getScope());
            def.setDocumentsChoice(spec.getDocumentsChoice());
            def.setDeviceId(deviceId);
            def.setAgentId(agentId);
            def.setSources(
                    selected.stream()
                            .map(
                                    s -> {
                                        var d = new AnalysisSourceDTO();
                                        d.setSourceId(s.getSourceId());
                                        d.setRevision(s.getRevision());
                                        d.setAlias(s.getAlias());
                                        d.setBranch(s.getBranch());
                                        d.setPaths(s.getPaths());
                                        d.setDirectorySelectionId(s.getDirectorySelectionId());
                                        return d;
                                    })
                            .toList());
            var input = new WorkorderSaveDTO();
            input.setRevision(0);
            input.setDefinition(def);
            row.setWorkorderId(UUID.randomUUID().toString());
            if ("DRAFT".equals(mode)) orders.save(row.getWorkorderId(), input);
            else row.setTaskId(orders.submit(row.getWorkorderId(), input).getId());
            row.setState("RUNNING");
        }
        jobs.insert(row);
        return view(actor, system, pack, row);
    }
}
