package com.code2knowledge.mainbot.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.service.SystemKnowledgeService;
import com.code2knowledge.mainbot.domain.dto.*;
import com.code2knowledge.mainbot.domain.entity.*;
import com.code2knowledge.mainbot.domain.vo.*;
import com.code2knowledge.mainbot.mapper.MainbotMapper;
import com.code2knowledge.runtime.domain.entity.DeviceDO;
import com.code2knowledge.runtime.mapper.RuntimeMapper;
import com.code2knowledge.runtime.service.RuntimeService;
import com.code2knowledge.source.domain.vo.SourceVO;
import com.code2knowledge.source.service.SourceService;
import com.code2knowledge.task.domain.vo.AnalysisSourceVO;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 校验会话资源范围并生成已授权仓库快照。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
class MainbotContextService {
    /** 当前浏览器身份及动作。 */
    private final IdentityService identity;

    /** 本人会话和不可变日志。 */
    private final MainbotMapper mapper;

    /** 当前系统范围。 */
    private final SystemKnowledgeService systems;

    /** 分析授权与知识阅读采用独立范围，不强制知识消费者拥有源码权限。 */
    private final com.code2knowledge.catalog.mapper.CatalogMapper catalogAccess;

    /** 系统对应的知识身份。 */
    private final com.code2knowledge.knowledge.mapper.SystemKnowledgeMapper knowledgeSystems;

    /** 独立已发布知识阅读授权。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeMapper knowledgeAccess;

    /** 仓库元数据快照。 */
    private final SourceService sources;

    /** 设备认证，锁定企业并核对所有者版本。 */
    private final RuntimeService runtime;

    /** 本人设备有效性。 */
    private final RuntimeMapper devices;

    /** 持久化规范JSON。 */
    private final ObjectMapper json;

    /**
     * @param actor 当前成员 @param row 会话 @param online 是否要求在线设备 @throws ApiException 当前资源、版本或所有权无效。
     */
    void authorize(AccountDO actor, MainbotSessionDO row, boolean online) {
        // 管理员仅阅读或停止历史会话时不依赖原设备在线及旧认证版本；新一轮执行仍严格要求本人设备。
        if (!online && identity.administrator(actor)) return;
        if (!actor.getId().equals(row.getOwnerId()))
            throw new ApiException(403, "EXECUTION_OWNER_REQUIRED", "请由会话所有者使用其设备继续对话；管理员可查看和停止会话");
        if (actor.getAuthVersion() != row.getOwnerVersion()) missing();
        if (row.getSystemId() != null
                && catalogAccess.find(actor.getTenantId(), row.getSystemId(), actor.getId(), false)
                        == null) {
            com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO collection =
                    knowledgeSystems.bySystem(actor.getTenantId(), row.getSystemId());
            if (collection == null
                    || !identity.permissions(actor).contains("knowledge.read")
                    || knowledgeAccess.allowed(
                                    actor.getTenantId(),
                                    actor.getId(),
                                    collection.getId(),
                                    "KNOWLEDGE")
                            != 1) missing();
        }
        DeviceDO device = devices.lockOwned(actor.getTenantId(), actor.getId(), row.getDeviceId());
        if (device == null
                || device.isRevoked()
                || device.getOwnerVersion() != actor.getAuthVersion()) missing();
        if (online
                && devices.list(actor.getTenantId(), actor.getId()).stream()
                        .noneMatch(
                                d ->
                                        d.getId().equals(row.getDeviceId())
                                                && "ONLINE".equals(d.getStatus())))
            throw new ApiException(409, "DEVICE_OFFLINE", "设备离线，请启动设备运行时");
        if (online) {
            try {
                com.code2knowledge.runtime.domain.vo.AgentInventoryVO inventory =
                        devices.agentInventory(
                                actor.getTenantId(), actor.getId(), row.getDeviceId());
                boolean found = false;
                if (inventory != null) {
                    for (com.fasterxml.jackson.databind.JsonNode agent :
                            json.readTree(inventory.getAgents())) {
                        if (row.getAgentId().equals(agent.path("id").asText())
                                && "FOUND".equals(agent.path("state").asText())) found = true;
                    }
                }
                if (!found)
                    throw new ApiException(409, "CLI_UNAVAILABLE", "设备尚未发现所选CLI，请检查安装并等待设备扫描");
            } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
                throw unavailable();
            }
        }
        if (row.getId() != null
                && mapper.find(actor.getTenantId(), actor.getId(), row.getId()) != null)
            for (AnalysisSourceVO source : selected(row)) {
                identity.require("source.analyze");
                systems.requireSource(actor, row.getSystemId(), source.getSourceId());
                SourceVO current = sources.get(source.getSourceId());
                if (!current.isCanAnalyze()
                        || current.getRevision() != source.getRevision()
                        || !current.isEnabled())
                    throw new ApiException(409, "SOURCE_CHANGED", "仓库或授权已变化，请新建会话");
            }
    }

    /**
     * @param row 新会话 @return 当前系统所有获授权代码仓库，不访问Git。
     */
    List<AnalysisSourceVO> snapshot(MainbotSessionDO row) {
        if (row.getSystemId() == null
                || !identity.permissions(identity.current())
                        .containsAll(List.of("source.analyze", "source.read"))
                || catalogAccess.find(row.getTenantId(), row.getSystemId(), row.getOwnerId(), false)
                        == null) return Collections.emptyList();
        List<AnalysisSourceVO> result = new ArrayList<>();
        int page = 1;
        while (true) {
            com.code2knowledge.source.domain.vo.SourcePageVO values =
                    sources.list(page++, "", row.getSystemId());
            for (SourceVO source : values.getItems())
                if (source.isEnabled()
                        && source.isCanAnalyze()
                        && "REPOSITORY".equals(source.getKind()))
                    result.add(
                            new AnalysisSourceVO(
                                    source.getId(),
                                    source.getRevision(),
                                    "repo-" + source.getId(),
                                    source.getKind(),
                                    source.getBranch(),
                                    source.getLocator(),
                                    Collections.emptyList(),
                                    ""));
            if ((page - 1) * 20 >= values.getTotal()) break;
        }
        return result;
    }

    /**
     * @param row 会话 @return 固定来源快照。
     */
    List<AnalysisSourceVO> selected(MainbotSessionDO row) {
        try {
            return json.readValue(
                    mapper.sources(row.getId()), new TypeReference<List<AnalysisSourceVO>>() {});
        } catch (Exception error) {
            throw unavailable();
        }
    }

    /**
     * @throws ApiException 隐藏无权对象。
     */
    void missing() {
        throw new ApiException(404, "NOT_FOUND", "会话、设备或资源不存在或无权限");
    }

    /**
     * @return 安全服务异常。
     */
    ApiException unavailable() {
        return new ApiException(503, "MAINBOT_UNAVAILABLE", "助手暂不可用，请稍后重试");
    }
}
