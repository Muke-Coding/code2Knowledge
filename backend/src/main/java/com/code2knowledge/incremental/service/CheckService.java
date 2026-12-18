package com.code2knowledge.incremental.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.incremental.domain.dto.CheckResultDTO;
import com.code2knowledge.incremental.domain.entity.IncrementalDO;
import com.code2knowledge.incremental.mapper.IncrementalMapper;
import com.code2knowledge.runtime.service.RuntimeService;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 检查与执行分离；只下发本人获授权的仓库快照，不分发模型身份。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class CheckService {
    /** 设备认证及企业互斥。 */
    private final RuntimeService runtime;

    /** 当前用户。 */
    private final IdentityMapper accounts;

    /** 检查持久化。 */
    private final IncrementalMapper jobs;

    /** 发布授权。 */
    private final BaselineService bases;

    /** 固定目标编码。 */
    private final ObjectMapper json;

    /**
     * @param row 检查记录
     * @return 当前仍获授权的提交及范围
     */
    private Map<String, Object> authorized(IncrementalDO row) {
        var actor = accounts.findById(row.getOwnerId());
        var system = bases.access(actor, row.getCollectionId());
        var candidate = bases.current(row);
        var selected = bases.scope(actor, system, candidate);
        var base = bases.commits(candidate, selected);
        if (base.isEmpty()) throw new ApiException(409, "NO_BASELINE", "请全量校准");
        return Map.of("base", base, "sources", selected);
    }

    /**
     * @param header 设备Bearer
     * @return 领取结果；租约过期后重领会使旧租约失效，权限撤销则结束本轮
     */
    @Transactional
    public Map<String, Object> claim(String header) {
        var d = runtime.taskDevice(header);
        var row = jobs.pending(d.getId(), d.getOwnerId());
        if (row != null) {
            try {
                var result = new HashMap<>(authorized(row));
                row.setLeaseId(UUID.randomUUID().toString());
                jobs.lease(row);
                result.put("available", true);
                result.put("requestId", row.getRequestId());
                result.put("leaseId", row.getLeaseId());
                return result;
            } catch (ApiException e) {
                row.setState("FAILED");
                jobs.finish(row);
            }
        }
        return Map.of("available", false);
    }

    /**
     * @param header 设备身份
     * @param input 摘要与当前租约
     * @return 确认结果
     * @throws Exception 参数、授权或编码失败时回滚
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Boolean> result(String header, CheckResultDTO input) throws Exception {
        var d = runtime.taskDevice(header);
        var row = jobs.request(input.getRequestId());
        if (row == null
                || !d.getOwnerId().equals(row.getOwnerId())
                || !d.getId().equals(row.getDeviceId())
                || row.getLeaseId() == null
                || !row.getLeaseId().equals(input.getLeaseId()))
            throw new ApiException(409, "LEASE_LOST", "检查租约已失效");
        var base = (Map<?, ?>) authorized(row).get("base");
        String state = input.getState();
        var targets = input.getTargets();
        Integer n = input.getChangedFiles();
        if (state == null
                || !Set.of("CURRENT", "CHANGED", "FAILED", "CALIBRATE").contains(state)
                || n == null
                || n < 0
                || ((n > 0) != "CHANGED".equals(state))
                || targets == null
                || !base.keySet().containsAll(targets.keySet())
                || targets.values().stream()
                        .anyMatch(v -> v == null || !v.matches("[a-f0-9]{40}([a-f0-9]{24})?"))
                || (("CURRENT".equals(state) || "CHANGED".equals(state))
                        && !base.keySet().equals(targets.keySet()))
                || ("CHANGED".equals(state) && base.equals(targets)))
            throw new ApiException(400, "INVALID_RESULT", "提交版本或变更统计与检查范围不匹配");
        row.setChangedFiles(n);
        row.setTargets(json.writeValueAsString(targets));
        row.setState(state);
        jobs.finish(row);
        return Map.of("ok", true);
    }
}
