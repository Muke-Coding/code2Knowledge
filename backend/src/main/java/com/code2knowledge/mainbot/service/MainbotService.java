package com.code2knowledge.mainbot.service;

import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.security.LocalPrincipal;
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
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import java.util.function.Supplier;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 主助手持久化编排；平台存会话和确认记录，设备持专用轮次租约执行模型，工具复用业务服务，事务内无模型或Git调用。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class MainbotService {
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

    /** 账户事实和审计。 */
    private final IdentityMapper accounts;

    /** 企业互斥。 */
    private final AuthorizationMapper authorization;

    /** 固定业务工具。 */
    private final MainbotToolService tools;

    /** 固定调用边界；领域失败跨越事务后转换为安全工具结果。 */
    private final MainbotToolInvocationService invocation;

    /** 固定工具Schema。 */
    private final MainbotCatalogService catalog;

    /** 持久化规范JSON。 */
    private final ObjectMapper json;

    /**
     * @return 有系统分析范围或独立知识阅读范围的系统；不要求目录读取动作，不返回其他系统。
     */
    @Transactional
    public List<com.code2knowledge.catalog.domain.vo.SystemVO> systems() {
        AccountDO actor = actor();
        List<String> permissions = identity.permissions(actor);
        List<com.code2knowledge.catalog.domain.vo.SystemVO> result = new ArrayList<>();
        for (com.code2knowledge.catalog.domain.vo.SystemVO system :
                catalogAccess.list(actor.getTenantId(), actor.getId(), true)) {
            boolean analyze =
                    permissions.contains("source.analyze")
                            && catalogAccess.find(
                                            actor.getTenantId(),
                                            system.getId(),
                                            actor.getId(),
                                            false)
                                    != null;
            com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO collection =
                    knowledgeSystems.bySystem(actor.getTenantId(), system.getId());
            boolean read =
                    permissions.contains("knowledge.read")
                            && collection != null
                            && knowledgeAccess.allowed(
                                            actor.getTenantId(),
                                            actor.getId(),
                                            collection.getId(),
                                            "KNOWLEDGE")
                                    == 1;
            if (analyze || read) result.add(system);
        }
        return result;
    }

    /**
     * @return 当前本人有权读取的会话摘要，失权内容不返回。
     */
    @Transactional
    public List<MainbotSessionVO> list() {
        AccountDO actor = actor();
        mapper.expire(actor.getTenantId(), actor.getId());
        List<MainbotSessionVO> result = new ArrayList<>();
        for (MainbotSessionDO row : mapper.list(actor.getTenantId(), actor.getId())) {
            try {
                authorize(actor, row, false);
                result.add(view(row, false));
            } catch (ApiException ignored) {
                /* 当前失权会话不泄漏标题。 */
            }
        }
        return result;
    }

    /**
     * @param input 可选系统、固定设备和CLI @return 新会话或同输入幂等结果。
     */
    @Transactional
    public MainbotSessionVO create(MainbotCreateDTO input) {
        AccountDO actor = actor();
        if (input == null) invalid();
        uuid(input.getId());
        String title = IdentityService.text(input.getTitle(), 120, "会话名称");
        String systemId = input.getSystemId();
        if (systemId == null || systemId.isBlank()) systemId = null;
        else uuid(systemId);
        if (input.getAgentId() == null || !List.of("claude", "codex").contains(input.getAgentId()))
            invalid();
        MainbotSessionDO old = mapper.find(actor.getTenantId(), actor.getId(), input.getId());
        if (old != null) {
            if (!old.getTitle().equals(title)
                    || !Objects.equals(old.getSystemId(), systemId)
                    || !old.getDeviceId().equals(input.getDeviceId())
                    || !old.getAgentId().equals(input.getAgentId())) conflict();
            authorize(actor, old, true);
            return view(old, true);
        }
        MainbotSessionDO row = new MainbotSessionDO();
        row.setId(input.getId());
        row.setTenantId(actor.getTenantId());
        row.setOwnerId(actor.getId());
        row.setOwnerVersion(actor.getAuthVersion());
        row.setSystemId(systemId);
        row.setDeviceId(input.getDeviceId());
        row.setAgentId(input.getAgentId());
        row.setTitle(title);
        authorize(actor, row, true);
        List<AnalysisSourceVO> selected = snapshot(row);
        if (mapper.insert(row, encode(selected)) != 1) conflict();
        accounts.audit(actor.getTenantId(), actor.getId(), "mainbot.created", row.getId());
        return view(mapper.find(actor.getTenantId(), actor.getId(), row.getId()), true);
    }

    /**
     * @param id 本人会话 @return 刷新可恢复的会话内容，逐次重查全部来源。
     */
    @Transactional
    public MainbotSessionVO get(String id) {
        AccountDO actor = actor();
        mapper.expire(actor.getTenantId(), actor.getId());
        MainbotSessionDO row = owned(actor, id);
        authorize(actor, row, false);
        return view(row, true);
    }

    /**
     * @param id 本人会话 @param input 唯一用户消息 @return 已入队会话，不自动产生业务写入。
     */
    @Transactional
    public MainbotSessionVO message(String id, MainbotMessageDTO input) {
        AccountDO actor = actor();
        mapper.expire(actor.getTenantId(), actor.getId());
        MainbotSessionDO row = owned(actor, id);
        authorize(actor, row, true);
        if (input == null) invalid();
        uuid(input.getId());
        String content = IdentityService.text(input.getContent(), 100000, "消息");
        MainbotMessageVO old =
                mapper.messages(id).stream()
                        .filter(m -> m.getId().equals(input.getId()))
                        .findFirst()
                        .orElse(null);
        if (old != null) {
            if (!"user".equals(old.getRole()) || !old.getContent().equals(content)) conflict();
            return view(row, true);
        }
        if (mapper.message(input.getId()) != null) conflict();
        if (mapper.activeTurn(id) != null)
            throw new ApiException(409, "MAINBOT_BUSY", "请等待当前回复完成或先停止");
        MainbotTurnDO turn = new MainbotTurnDO();
        turn.setId(input.getId());
        turn.setSessionId(id);
        turn.setTenantId(actor.getTenantId());
        turn.setOwnerId(actor.getId());
        turn.setDeviceId(row.getDeviceId());
        mapper.turnInsert(turn);
        mapper.messageInsert(
                id,
                turn.getId(),
                new MainbotMessageVO(
                        input.getId(), "user", "message", content, "", "", "", "done"));
        mapper.state(id, "QUEUED", "");
        return view(owned(actor, id), true);
    }

    /**
     * @param id 本人会话；持企业写锁，逻辑删除、作废未确认操作和审计同事务提交，不撤回已执行的业务。 @throws ApiException 无权或执行中拒绝。
     */
    @Transactional
    public void delete(String id) {
        AccountDO actor = actor();
        mapper.expire(actor.getTenantId(), actor.getId());
        authorize(actor, owned(actor, id), false);
        if (mapper.removeHistory(actor.getTenantId(), actor.getId(), id) != 1)
            throw new ApiException(409, "MAINBOT_BUSY", "请先停止当前回复，再删除会话");
        for (MainbotActionDO action : mapper.actions(id)) {
            if ("PENDING".equals(action.getStatus()))
                mapper.actionFinish(action.getId(), "REJECTED", "{}");
        }
        accounts.audit(actor.getTenantId(), actor.getId(), "mainbot.deleted", id);
    }

    /**
     * @param id 本人会话 @return 已请求取消状态，后续设备续租返回false。
     */
    @Transactional
    public MainbotSessionVO cancel(String id) {
        AccountDO actor = actor();
        MainbotSessionDO row = owned(actor, id);
        authorize(actor, row, false);
        MainbotTurnDO turn = mapper.activeTurn(id);
        if (turn != null) {
            mapper.finish(turn.getId(), "CANCELLED");
            mapper.state(id, "CANCELLED", "");
            accounts.audit(actor.getTenantId(), actor.getId(), "mainbot.cancelled", id);
        }
        return view(owned(actor, id), true);
    }

    /**
     * @param id 会话 @param action 确认单 @param confirm true执行，false拒绝 @return 已更新会话；业务及回执原子提交。
     */
    @Transactional
    public MainbotSessionVO action(String id, String action, boolean confirm) {
        AccountDO actor = actor();
        MainbotSessionDO row = owned(actor, id);
        authorize(actor, row, false);
        MainbotActionDO request = mapper.action(id, action);
        if (request == null) missing();
        if (!"PENDING".equals(request.getStatus())) return view(row, true);
        if (mapper.activeTurn(id) != null)
            throw new ApiException(409, "MAINBOT_BUSY", "请等待当前回复完成后确认操作");
        if (confirm) {
            Map<String, Object> result =
                    tools.executeWrite(
                            row, action, request.getToolName(), object(request.getArgumentsJson()));
            mapper.actionFinish(action, "SUCCEEDED", encode(result));
            mapper.messageInsert(
                    id,
                    null,
                    new MainbotMessageVO(
                            UUID.randomUUID().toString(),
                            "tool",
                            "tool",
                            encode(result),
                            "",
                            request.getToolName(),
                            "",
                            "done"));
        } else {
            mapper.actionFinish(action, "REJECTED", "{}");
            // 拒绝同样进入设备可见历史，避免下一轮仍将旧确认单当待执行。
            mapper.messageInsert(
                    id,
                    null,
                    new MainbotMessageVO(
                            UUID.randomUUID().toString(),
                            "tool",
                            "tool",
                            encode(Map.of("actionId", action, "status", "REJECTED")),
                            "",
                            request.getToolName(),
                            "",
                            "done"));
        }
        accounts.audit(
                actor.getTenantId(),
                actor.getId(),
                confirm ? "mainbot.action_confirmed" : "mainbot.action_rejected",
                action);
        mapper.state(id, "IDLE", "");
        return view(owned(actor, id), true);
    }

    /**
     * @param header 设备Bearer @param version 固定协议 @return 容量1的当前设备轮次租约。
     */
    @Transactional
    public MainbotLeaseVO claim(String header, String version) {
        DeviceDO device = runtime.taskDevice(header);
        if (!"1".equals(version))
            throw new ApiException(409, "RUNTIME_UPGRADE_REQUIRED", "请升级设备运行时");
        mapper.expire(device.getTenantId(), device.getOwnerId());
        if (mapper.active(device.getTenantId(), device.getId()) > 0) return empty();
        MainbotTurnDO turn = mapper.pending(device.getTenantId(), device.getId());
        if (turn == null) return empty();
        return asOwner(
                device,
                () -> {
                    try {
                        AccountDO actor = actor();
                        MainbotSessionDO row = owned(actor, turn.getSessionId());
                        authorize(actor, row, true);
                        byte[] bytes = new byte[32];
                        new SecureRandom().nextBytes(bytes);
                        String token =
                                Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
                        if (mapper.claim(turn.getId(), hash(token)) != 1) conflict();
                        mapper.state(row.getId(), "RUNNING", "");
                        return new MainbotLeaseVO(
                                true,
                                row.getId(),
                                turn.getId(),
                                token,
                                row.getSystemId() == null ? "" : row.getSystemId(),
                                row.getDeviceId(),
                                row.getAgentId(),
                                mapper.messages(row.getId()),
                                selected(row));
                    } catch (ApiException failure) {
                        if (failure.getStatus() == 401) throw failure;
                        mapper.finish(turn.getId(), "FAILED");
                        mapper.state(
                                turn.getSessionId(), "FAILED", "会话的设备、CLI、仓库或当前授权已变化，请检查后重新创建会话");
                        return empty();
                    }
                });
    }

    /**
     * @param header 设备Bearer @param turn 轮次 @param input 当前租约 @return 当前权限及有效租约；撤权或取消时false。
     */
    @Transactional
    public MainbotAckVO renew(String header, String turn, MainbotRuntimeDTO input) {
        DeviceDO device = runtime.taskDevice(header);
        try {
            return asOwner(
                    device,
                    () -> {
                        validate(device, turn, input, false);
                        return new MainbotAckVO(mapper.renew(turn) == 1);
                    });
        } catch (ApiException failure) {
            return new MainbotAckVO(false);
        }
    }

    /**
     * @param header 设备Bearer @param turn 轮次 @param input 幂等事件 @return 持久化确认，相同UUID不同内容拒绝。
     */
    @Transactional
    public MainbotAckVO event(String header, String turn, MainbotRuntimeDTO input) {
        DeviceDO device = runtime.taskDevice(header);
        return asOwner(
                device,
                () -> {
                    MainbotSessionDO row = validate(device, turn, input, false);
                    uuid(input.getId());
                    if (!List.of("message", "thinking", "tool", "error").contains(input.getKind())
                            || !List.of("running", "done", "error").contains(input.getState())
                            || input.getContent() == null) invalid();
                    String name = input.getToolName() == null ? "" : input.getToolName();
                    if (name.length() > 80) invalid();
                    MainbotMessageVO value =
                            new MainbotMessageVO(
                                    input.getId(),
                                    "tool".equals(input.getKind()) ? "tool" : "assistant",
                                    input.getKind(),
                                    input.getContent(),
                                    "",
                                    name,
                                    input.getToolCallId() == null ? "" : input.getToolCallId(),
                                    input.getState());
                    MainbotMessageVO old = mapper.message(input.getId());
                    if (old != null) {
                        if (!mapper.messages(row.getId()).stream()
                                        .anyMatch(m -> m.getId().equals(old.getId()))
                                || mapper.eventOwned(input.getId(), turn) != 1
                                || !same(old, value)) conflict();
                    } else mapper.messageInsert(row.getId(), turn, value);
                    return new MainbotAckVO(true);
                });
    }

    /**
     * @param header 设备Bearer @param turn 轮次 @param input 当前租约 @return 固定Schema目录。
     */
    @Transactional
    public Map<String, Object> catalog(String header, String turn, MainbotRuntimeDTO input) {
        DeviceDO device = runtime.taskDevice(header);
        return asOwner(
                device,
                () -> {
                    MainbotSessionDO row = validate(device, turn, input, false);
                    return row.getSystemId() == null
                            ? Map.of("tools", Collections.emptyList())
                            : catalog.catalog();
                });
    }

    /**
     * @param header 设备Bearer @param turn 轮次 @param input 固定工具请求 @return 真实只读结果或待确认单，重复请求不重复提案。
     */
    @Transactional
    public MainbotToolResultVO tool(String header, String turn, MainbotRuntimeDTO input) {
        DeviceDO device = runtime.taskDevice(header);
        return asOwner(
                device,
                () -> {
                    MainbotSessionDO row = validate(device, turn, input, false);
                    uuid(input.getId());
                    if (input.getName() == null || input.getArguments() == null) invalid();
                    String args = encode(input.getArguments());
                    Map<String, Object> receipt = mapper.receipt(input.getId());
                    if (receipt != null) {
                        if (!turn.equals(receipt.get("turnId"))
                                || !input.getName().equals(receipt.get("name"))
                                || !jsonEqual(args, (String) receipt.get("args"))) conflict();
                        tools.access(row, input.getName(), input.getArguments());
                        try {
                            return json.readValue(
                                    (String) receipt.get("result"), MainbotToolResultVO.class);
                        } catch (Exception error) {
                            throw unavailable();
                        }
                    }
                    MainbotToolResultVO result;
                    try {
                        Map<String, Object> data;
                        if (tools.write(input.getName())) {
                            invocation.invoke(row, input.getName(), input.getArguments());
                            MainbotActionDO request = new MainbotActionDO();
                            request.setId(input.getId());
                            request.setSessionId(row.getId());
                            request.setToolName(input.getName());
                            request.setArgumentsJson(args);
                            mapper.actionInsert(request);
                            data =
                                    Map.of(
                                            "actionId",
                                            request.getId(),
                                            "status",
                                            "PENDING",
                                            "requiresConfirmation",
                                            true,
                                            "message",
                                            "操作尚未执行，请用户在Web确认；本轮可以结束");
                        } else data = invocation.invoke(row, input.getName(), input.getArguments());
                        result = new MainbotToolResultVO(true, data, "");
                        mapper.messageInsert(
                                row.getId(),
                                turn,
                                new MainbotMessageVO(
                                        UUID.randomUUID().toString(),
                                        "tool",
                                        "tool",
                                        encode(data),
                                        "",
                                        input.getName(),
                                        "",
                                        "done"));
                    } catch (ApiException failure) {
                        throw new MainbotToolFailure(failure.getMessage());
                    } catch (Exception failure) {
                        throw new MainbotToolFailure("工具暂不可用，请稍后重试");
                    }
                    mapper.receiptInsert(
                            input.getId(), turn, input.getName(), args, encode(result));
                    return result;
                });
    }

    /**
     * @param header 设备Bearer @param turn 轮次 @param input 完成状态 @return 已确认终态；相同终态ACK丢失可重放。
     */
    @Transactional
    public MainbotAckVO complete(String header, String turn, MainbotRuntimeDTO input) {
        DeviceDO device = runtime.taskDevice(header);
        return asOwner(
                device,
                () -> {
                    MainbotSessionDO row = validate(device, turn, input, true);
                    if (!List.of("IDLE", "FAILED", "CANCELLED").contains(input.getState()))
                        invalid();
                    MainbotTurnDO current = mapper.turn(turn);
                    if (!"RUNNING".equals(current.getState()))
                        return new MainbotAckVO(current.getState().equals(input.getState()));
                    String error =
                            "FAILED".equals(input.getState()) ? safeError(input.getError()) : "";
                    if (mapper.finish(turn, input.getState()) != 1) conflict();
                    mapper.state(row.getId(), input.getState(), error);
                    return new MainbotAckVO(true);
                });
    }

    /**
     * @return 当前有效助手使用者，写事务自动锁定企业。
     */
    private AccountDO actor() {
        return identity.require("mainbot.use");
    }

    /**
     * @param actor 当前成员 @param id 会话 @return 本人会话。
     */
    private MainbotSessionDO owned(AccountDO actor, String id) {
        MainbotSessionDO row = mapper.find(actor.getTenantId(), actor.getId(), id);
        if (row == null) missing();
        return row;
    }

    /**
     * @param actor 当前成员 @param row 会话 @param online 是否要求在线设备 @throws ApiException 当前资源、版本或所有权无效。
     */
    private void authorize(AccountDO actor, MainbotSessionDO row, boolean online) {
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
    private List<AnalysisSourceVO> snapshot(MainbotSessionDO row) {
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
    private List<AnalysisSourceVO> selected(MainbotSessionDO row) {
        try {
            return json.readValue(
                    mapper.sources(row.getId()), new TypeReference<List<AnalysisSourceVO>>() {});
        } catch (Exception error) {
            throw unavailable();
        }
    }

    /**
     * @param row 已授权会话 @param detail 是否附正文 @return 公开会话。
     */
    private MainbotSessionVO view(MainbotSessionDO row, boolean detail) {
        if (detail)
            for (Map<String, Object> footprint : mapper.footprints(row.getId()))
                tools.access(
                        row,
                        (String) footprint.get("name"),
                        object((String) footprint.get("args")));
        List<MainbotActionVO> actions = new ArrayList<>();
        if (detail)
            for (MainbotActionDO action : mapper.actions(row.getId()))
                actions.add(
                        new MainbotActionVO(
                                action.getId(),
                                action.getToolName(),
                                tools.title(action.getToolName()),
                                object(action.getArgumentsJson()),
                                action.getStatus(),
                                object(action.getResultJson()),
                                action.getError(),
                                action.getCreatedAt()));
        return new MainbotSessionVO(
                row.getId(),
                row.getTitle(),
                row.getSystemId() == null ? "" : row.getSystemId(),
                row.getDeviceId(),
                row.getAgentId(),
                row.getState(),
                row.getError(),
                row.getUpdatedAt(),
                detail ? mapper.messages(row.getId()) : Collections.emptyList(),
                actions);
    }

    /**
     * @param device 设备 @param turnId 轮次 @param input 租约 @param terminal 是否允许已完成重放 @return 当前已授权会话。
     */
    private MainbotSessionDO validate(
            DeviceDO device, String turnId, MainbotRuntimeDTO input, boolean terminal) {
        if (input == null || input.getClaimToken() == null) invalid();
        MainbotTurnDO turn = mapper.turn(turnId);
        if (turn == null
                || !device.getTenantId().equals(turn.getTenantId())
                || !device.getOwnerId().equals(turn.getOwnerId())
                || !device.getId().equals(turn.getDeviceId())
                || !MessageDigest.isEqual(
                        hash(input.getClaimToken()).getBytes(StandardCharsets.US_ASCII),
                        (turn.getClaimHash() == null ? "" : turn.getClaimHash())
                                .getBytes(StandardCharsets.US_ASCII))) missing();
        if ((!terminal && !"RUNNING".equals(turn.getState()))
                || ("RUNNING".equals(turn.getState()) && turn.isExpired()))
            throw new ApiException(409, "MAINBOT_LEASE_LOST", "会话执行已停止或设备租约失效");
        MainbotSessionDO row = owned(actor(), turn.getSessionId());
        authorize(identity.current(), row, false);
        return row;
    }

    /**
     * @param device 可信设备 @param operation 固定业务调用 @return 调用结果；原请求SecurityContext始终恢复。
     */
    private <T> T asOwner(DeviceDO device, Supplier<T> operation) {
        AccountDO account = accounts.findById(device.getOwnerId());
        if (account == null
                || !account.isEnabled()
                || account.getAuthVersion() != device.getOwnerVersion()
                || !account.getTenantId().equals(device.getTenantId())) missing();
        SecurityContext old = SecurityContextHolder.getContext();
        SecurityContext delegated = SecurityContextHolder.createEmptyContext();
        LocalPrincipal principal = new LocalPrincipal(account);
        delegated.setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        principal, null, principal.getAuthorities()));
        SecurityContextHolder.setContext(delegated);
        try {
            return operation.get();
        } finally {
            SecurityContextHolder.setContext(old);
        }
    }

    /**
     * @param left 已保存消息 @param right 重放消息 @return 是否完全相同业务事件。
     */
    private boolean same(MainbotMessageVO left, MainbotMessageVO right) {
        return left.getRole().equals(right.getRole())
                && left.getKind().equals(right.getKind())
                && left.getContent().equals(right.getContent())
                && left.getToolName().equals(right.getToolName())
                && left.getToolCallId().equals(right.getToolCallId())
                && left.getState().equals(right.getState());
    }

    /**
     * @return 无任务的固定空租约。
     */
    private MainbotLeaseVO empty() {
        return new MainbotLeaseVO(
                false, "", "", "", "", "", "", Collections.emptyList(), Collections.emptyList());
    }

    /**
     * @param value UUID输入 @throws ApiException 非UUID拒绝。
     */
    private void uuid(String value) {
        try {
            if (value == null || !UUID.fromString(value).toString().equals(value)) invalid();
        } catch (IllegalArgumentException error) {
            invalid();
        }
    }

    /**
     * @param value 私有租约 @return SHA256摘要，不落明文。
     */
    private String hash(String value) {
        try {
            return HexFormat.of()
                    .formatHex(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception error) {
            throw unavailable();
        }
    }

    /**
     * @param value 固定对象 @return JSON。
     */
    private String encode(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (Exception error) {
            throw unavailable();
        }
    }

    /**
     * @param value JSON对象 @return 固定参数映射。
     */
    private Map<String, Object> object(String value) {
        try {
            return json.readValue(value, new TypeReference<Map<String, Object>>() {});
        } catch (Exception error) {
            throw unavailable();
        }
    }

    /**
     * @param left JSON @param right JSON @return 语义相等，不依赖键顺序。
     */
    private boolean jsonEqual(String left, String right) {
        try {
            return json.readTree(left).equals(json.readTree(right));
        } catch (Exception error) {
            throw unavailable();
        }
    }

    /**
     * @param value 设备错误代码 @return 不含底层模型或凭证的说明。
     */
    private String safeError(String value) {
        if (value == null) return "设备助手执行失败，请检查设备诊断后重试";
        java.util.Set<String> errors =
                java.util.Set.of(
                        "设备无法保存本轮执行记录，请检查运行时磁盘空间与目录权限后重试。",
                        "所选CLI身份不可用，请在设备检查该CLI登录或专用模型配置后重试。",
                        "设备凭证已失效，请重新配对。",
                        "平台连接或当前授权失效，本轮已停止；已确认的业务操作不会重复执行。",
                        "所选CLI的ACP会话未正常完成，请检查设备CLI认证、模型连通性和本机诊断后重试。",
                        "本轮未完成，请检查设备连接、CLI配置和当前系统授权后重试。",
                        "代码拉取失败：Git未提供可识别原因，请在设备检查仓库访问、分支和网络",
                        "代码拉取超时：Git连接或操作超过时间预算，请检查设备网络、代理和远端服务后重试",
                        "代码拉取失败：无法解析Git服务器域名，请检查设备DNS和网络",
                        "代码拉取失败：连接中断、连接失败或远端无响应，请检查设备网络、代理和Git服务",
                        "代码拉取失败：Git认证或访问权限被拒绝，请在设备检查Git凭证或SSH权限",
                        "代码拉取失败：指定分支不存在，请检查工单的分支配置",
                        "代码拉取失败：TLS连接或证书校验失败，请检查设备证书、代理和Git服务",
                        "代码拉取失败：仓库不存在或当前身份不可见，请检查仓库地址和设备Git权限",
                        "代码拉取失败：设备无法启动Git，请检查Git安装、执行权限和服务PATH",
                        "Windows 配置权限检查失败，请核对文件所有者和访问权限",
                        "模型地址不符合要求，请使用 HTTPS 或本机回环地址",
                        "CLI 设置格式错误，请检查配置文件 JSON",
                        "设备已停用执行",
                        "CLI 版本探测失败或与专用配置不符",
                        "请检查 CLI 配置、目录权限和模型地址",
                        "请检查 CLI 登录或模型凭证",
                        "ACP 会话建立失败，请检查 CLI 安装与兼容性",
                        "设备工具桥接启动失败，请检查本机回环连接和目录权限",
                        "ACP 会话已建立，模型调用或会话结束失败，请检查模型连接和认证",
                        "本轮已停止。");
        return errors.contains(value) ? value : "设备助手执行失败，请检查设备诊断后重试";
    }

    /**
     * @throws ApiException 输入不合法。
     */
    private void invalid() {
        throw new ApiException(400, "INVALID_MAINBOT", "助手请求参数不正确");
    }

    /**
     * @throws ApiException 业务版本冲突。
     */
    private void conflict() {
        throw new ApiException(409, "MAINBOT_CHANGED", "请求已变化或幂等标识已使用，请刷新后重试");
    }

    /**
     * @throws ApiException 隐藏无权对象。
     */
    private void missing() {
        throw new ApiException(404, "NOT_FOUND", "会话、设备或资源不存在或无权限");
    }

    /**
     * @return 安全服务异常。
     */
    private ApiException unavailable() {
        return new ApiException(503, "MAINBOT_UNAVAILABLE", "助手暂不可用，请稍后重试");
    }
}
