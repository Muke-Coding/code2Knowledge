package com.code2knowledge.automation.service;

import com.code2knowledge.automation.domain.dto.UpdatePolicyDTO;
import com.code2knowledge.automation.domain.entity.UpdatePolicyDO;
import com.code2knowledge.automation.domain.vo.UpdatePolicyVO;
import com.code2knowledge.automation.mapper.UpdatePolicyMapper;
import com.code2knowledge.catalog.service.CatalogService;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.incremental.service.BaselineService;
import com.code2knowledge.knowledge.service.SystemKnowledgeService;
import com.code2knowledge.runtime.domain.vo.DeviceVO;
import com.code2knowledge.runtime.service.RuntimeService;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 企业内逐系统配置，读取不建策略。保存时撤销旧排队意图；已下发任务仍受正常工单权限控制。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class UpdatePolicyService {
    /** 当前身份与企业写锁。 */
    private final IdentityService identity;

    /** 目录可见性。 */
    private final CatalogService catalog;

    /** 系统知识库关联。 */
    private final SystemKnowledgeService systems;

    /** 当前知识阅读及分析权限。 */
    private final BaselineService bases;

    /** 本人设备可用性。 */
    private final RuntimeService runtime;

    /** 策略存储。 */
    private final UpdatePolicyMapper mapper;

    /** 操作审计，不记录令牌。 */
    private final IdentityMapper audit;

    /**
     * @param id 系统标识 @return 当前策略或默认手动模式 @throws ApiException 系统无权管理或不可见
     */
    @Transactional(readOnly = true)
    public UpdatePolicyVO read(String id) {
        AccountDO actor = identity.require("catalog.update");
        catalog.get(id);
        return view(mapper.find(id, false), actor);
    }

    /**
     * @param row 策略，可空 @param actor 已鉴权用户 @return 屏蔽摘要及非本人设备的响应
     */
    private UpdatePolicyVO view(UpdatePolicyDO row, AccountDO actor) {
        if (row == null)
            return new UpdatePolicyVO("MANUAL", "NOTIFY", "02:00", "", "", false, "", 0);
        boolean mine = actor.getId().equals(row.getOwnerId()) || identity.administrator(actor);
        return new UpdatePolicyVO(
                row.getTrigger(),
                row.getAction(),
                row.getTime(),
                mine ? row.getDeviceId() : "",
                mine ? row.getAgentId() : "",
                !row.getSecretDigest().isEmpty(),
                row.getState(),
                row.getRevision());
    }

    /**
     * @param id 当前可见系统 @param input 明确选择的触发和动作 @return 已保存策略 @throws ApiException
     *     未授权、配置错误或版本冲突，整体回滚
     */
    @Transactional
    public UpdatePolicyVO save(String id, UpdatePolicyDTO input) {
        AccountDO actor = identity.require("catalog.update");
        catalog.get(id);
        if (input == null
                || !Arrays.asList("MANUAL", "DAILY", "WEBHOOK").contains(input.getTrigger())
                || !Arrays.asList("NOTIFY", "DRAFT", "RUN").contains(input.getAction()))
            throw invalid("请选择触发方式和动作");
        UpdatePolicyDO existing = mapper.find(id, true);
        if (!Objects.equals(input.getRevision(), existing == null ? 0 : existing.getRevision()))
            throw new ApiException(409, "POLICY_CHANGED", "更新策略已修改，请重新打开");
        boolean auto = !"MANUAL".equals(input.getTrigger());
        UpdatePolicyDO row = new UpdatePolicyDO();
        row.setTenantId(actor.getTenantId());
        row.setOwnerId(actor.getId());
        row.setOwnerVersion(actor.getAuthVersion());
        row.setSystemId(id);
        row.setTrigger(input.getTrigger());
        row.setAction(auto ? input.getAction() : "NOTIFY");
        row.setAgentId(auto ? input.getAgentId() : "");
        row.setDeviceId(auto ? input.getDeviceId() : "");
        row.setTime("DAILY".equals(input.getTrigger()) ? input.getTime() : "02:00");
        if (row.getTime() == null || !row.getTime().matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]"))
            throw invalid("检查时间应为 HH:mm");
        if (auto) {
            bases.access(actor, systems.get(id).getId());
            device(row);
            if (!Arrays.asList("claude", "codex").contains(input.getAgentId()))
                throw invalid("请选择设备 CLI");
        }
        row.setSecretDigest("");
        if ("WEBHOOK".equals(row.getTrigger())) {
            String secret = input.getSecret();
            if (secret != null && !secret.isEmpty()) {
                if (!secret.matches("[!-~]{24,256}"))
                    throw invalid("Secret Token 应为 24 至 256 个可见 ASCII 字符");
                row.setSecretDigest(GitlabSignalService.digest(secret));
            } else if (existing != null) row.setSecretDigest(existing.getSecretDigest());
            if (row.getSecretDigest().isEmpty()) throw invalid("请先设置 GitLab Secret Token");
        }
        row.setState(auto ? "等待触发" : "");
        mapper.save(row);
        mapper.clear(id);
        mapper.acknowledge(id);
        audit.audit(actor.getTenantId(), actor.getId(), "knowledge.update.policy", id);
        return view(mapper.find(id, false), actor);
    }

    /**
     * @param row 已绑定的设备配置 @return 当前保存人名下未撤销的设备 @throws ApiException 非本人或不可用时拒绝
     */
    DeviceVO device(UpdatePolicyDO row) {
        return runtime.list().stream()
                .filter(
                        d ->
                                d.getId().equals(row.getDeviceId())
                                        && !"REVOKED".equals(d.getStatus()))
                .findFirst()
                .orElseThrow(() -> new ApiException(404, "DEVICE_MISSING", "请选择本人未撤销的设备"));
    }

    /**
     * @param message 固定字段诊断 @return 不携带用户输入的业务错误
     */
    private ApiException invalid(String message) {
        return new ApiException(400, "INVALID_POLICY", message);
    }
}
