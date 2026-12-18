package com.code2knowledge.automation.service;

import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.automation.domain.entity.UpdatePolicyDO;
import com.code2knowledge.automation.domain.entity.UpdateQueueDO;
import com.code2knowledge.automation.mapper.UpdatePolicyMapper;
import com.code2knowledge.catalog.service.CatalogService;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.security.LocalPrincipal;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.incremental.service.IncrementalService;
import com.code2knowledge.knowledge.service.SystemKnowledgeService;
import com.code2knowledge.runtime.service.RuntimeService;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** 只为显式启用的策略推进检查、草稿或执行。每次领取先锁企业再锁策略，与停用、改配、权限变化及工单创建串行。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class UpdateDispatcher {
    /** 已保存策略与持久化队列。 */
    private final UpdatePolicyMapper mapper;

    /** 先取企业写锁，避免与保存策略发生锁反转。 */
    private final AuthorizationMapper authorization;

    /** 恢复保存人的有效身份。 */
    private final IdentityMapper accounts;

    /** 重读角色与资格。 */
    private final IdentityService identity;

    /** 可见系统范围。 */
    private final CatalogService catalog;

    /** 固定系统归属。 */
    private final SystemKnowledgeService systems;

    /** 与手动入口相同的增量服务。 */
    private final IncrementalService incremental;

    /** 设备状态检查。 */
    private final UpdatePolicyService policies;

    /** CLI 本人清单。 */
    private final RuntimeService runtime;

    /** 受限清单解码。 */
    private final ObjectMapper json;

    /** 按系统独立事务，失败后在另一事务留存公开诊断。 */
    private final TransactionTemplate transaction;

    /** 仅轮询到期策略，不主动建立默认策略；每次最多为同一设备增加一项空闲工作，遇到其他任务让行。 */
    @Scheduled(scheduler = "updatePolicyScheduler", fixedDelay = 5000, initialDelay = 10000)
    public void tick() {
        for (UpdatePolicyDO snapshot : mapper.due()) {
            try {
                transaction.executeWithoutResult(status -> dispatch(snapshot));
            } catch (ApiException failure) {
                boolean pause = failure.getStatus() != 409;
                mapper.progress(
                        snapshot,
                        pause ? "授权或配置已失效，请检查并重新保存策略" : "等待执行条件恢复：" + failure.getCode(),
                        60,
                        pause);
            } catch (RuntimeException failure) {
                mapper.progress(snapshot, "调度异常，稍后重试", 60, false);
            }
        }
    }

    /**
     * @param snapshot 到期策略快照，非授权依据；取锁后再次验证配置和执行身份
     */
    private void dispatch(UpdatePolicyDO snapshot) {
        authorization.lockTenant(snapshot.getTenantId());
        UpdatePolicyDO row = mapper.claim(snapshot.getSystemId());
        if (row == null || row.getRevision() != snapshot.getRevision()) return;
        AccountDO actor = accounts.findById(row.getOwnerId());
        if (actor == null
                || !actor.isEnabled()
                || !actor.getTenantId().equals(row.getTenantId())
                || actor.getAuthVersion() != row.getOwnerVersion()) {
            mapper.progress(row, "策略保存人已失效，请重新保存策略", 0, true);
            return;
        }
        SecurityContext before = SecurityContextHolder.getContext();
        SecurityContext delegated = SecurityContextHolder.createEmptyContext();
        LocalPrincipal principal = new LocalPrincipal(actor);
        delegated.setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        principal, null, principal.getAuthorities()));
        SecurityContextHolder.setContext(delegated);
        try {
            identity.require("catalog.update");
            catalog.get(row.getSystemId());
            if (!"ONLINE".equals(policies.device(row).getStatus())) {
                mapper.progress(row, "等待设备上线", 30, false);
                return;
            }
            if (mapper.busy(row)) {
                mapper.progress(row, "等待设备空闲", 15, false);
                return;
            }
            step(row, systems.get(row.getSystemId()).getId());
        } finally {
            SecurityContextHolder.setContext(before);
        }
    }

    /**
     * @param row 已授权策略 @param collection 绑定知识库；消费通知时仅固化当时的发布，后续发布变化丢弃过期检查并重新排队
     */
    private void step(UpdatePolicyDO row, String collection) {
        String system = row.getSystemId();
        Map<String, Map<String, Object>> state = new LinkedHashMap<>();
        for (Map<String, Object> item : incremental.status(collection))
            state.put((String) item.get("packageId"), item);
        if (row.isTriggered()) {
            boolean hook = "WEBHOOK".equals(row.getTrigger());
            Set<String> affected = hook ? new HashSet<>(mapper.affected(system)) : Set.of();
            if (hook) mapper.acknowledge(system);
            mapper.consume(system);
            List<UpdateQueueDO> batch = new ArrayList<>();
            for (Map.Entry<String, Map<String, Object>> entry : state.entrySet()) {
                if ((hook && !affected.contains(entry.getKey()))
                        || "CALIBRATE".equals(entry.getValue().get("state"))) continue;
                batch.add(
                        new UpdateQueueDO(
                                entry.getKey(),
                                (String) entry.getValue().get("originReleaseId"),
                                UUID.randomUUID().toString(),
                                false));
            }
            if (!batch.isEmpty()) mapper.enqueue(system, batch);
        }
        List<UpdateQueueDO> queue = mapper.queue(system);
        if (queue.isEmpty()) {
            mapper.progress(row, "暂无可自动检查的知识包", 0, false);
            return;
        }
        for (UpdateQueueDO item : queue) {
            String pack = item.getPackageId();
            Map<String, Object> current = state.get(pack);
            if (current == null || "CALIBRATE".equals(current.get("state"))) {
                mapper.finish(system, pack);
                continue;
            }
            if (!item.getOriginReleaseId().equals(current.get("originReleaseId"))) {
                mapper.finish(system, pack);
                mapper.enqueue(
                        system,
                        List.of(
                                new UpdateQueueDO(
                                        pack,
                                        (String) current.get("originReleaseId"),
                                        UUID.randomUUID().toString(),
                                        false)));
                mapper.progress(row, "发布已变化，重新检查", 0, false);
                return;
            }
            String stage = (String) current.get("state");
            if ("DRAFT".equals(stage) || "RUNNING".equals(stage) || "CHECKING".equals(stage))
                continue;
            if (!item.isChecking()) {
                incremental.run(
                        collection,
                        pack,
                        row.getDeviceId(),
                        row.getAgentId(),
                        "CHECK",
                        item.getRequestId());
                mapper.checking(system, pack, UUID.randomUUID().toString());
                mapper.progress(row, "正在检查仓库更新", 5, false);
                return;
            }
            if ("CHANGED".equals(stage) && !"NOTIFY".equals(row.getAction())) {
                boolean run = "RUN".equals(row.getAction());
                if (run && !available(row)) {
                    mapper.progress(row, "等待设备 CLI 可用", 30, false);
                    return;
                }
                incremental.run(
                        collection,
                        pack,
                        row.getDeviceId(),
                        row.getAgentId(),
                        run ? "UPDATE" : "DRAFT",
                        item.getRequestId());
                mapper.finish(system, pack);
                mapper.progress(row, run ? "已提交增量工单" : "已生成增量草稿", 5, false);
                return;
            }
            mapper.finish(system, pack);
        }
        mapper.progress(
                row, mapper.queue(system).isEmpty() ? "已检查，请查看知识包状态" : "等待在途工单完成", 30, false);
    }

    /**
     * @param row 设备与 CLI 均经策略保存人指定 @return 最新清单声明可选时为真；探测异常不静默切换 CLI
     */
    private boolean available(UpdatePolicyDO row) {
        try {
            for (JsonNode agent :
                    json.readTree(runtime.agentInventory(row.getDeviceId()).getAgents()))
                if (row.getAgentId().equals(agent.path("id").asText())
                        && "FOUND".equals(agent.path("state").asText())) return true;
        } catch (JsonProcessingException failure) {
            return false;
        }
        return false;
    }
}
