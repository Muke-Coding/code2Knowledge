package com.code2knowledge.mainbot.service;

import com.code2knowledge.candidate.service.CandidateService;
import com.code2knowledge.catalog.service.CatalogService;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.domain.dto.KnowledgePublishDTO;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.service.KnowledgeService;
import com.code2knowledge.knowledge.service.SystemKnowledgeService;
import com.code2knowledge.mainbot.domain.entity.MainbotSessionDO;
import com.code2knowledge.mainbot.mapper.MainbotMapper;
import com.code2knowledge.review.domain.dto.SubmitReviewDTO;
import com.code2knowledge.review.domain.vo.ReviewVO;
import com.code2knowledge.review.service.ReviewService;
import com.code2knowledge.runtime.service.RuntimeService;
import com.code2knowledge.source.service.SourceService;
import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import com.code2knowledge.task.domain.dto.TaskControlDTO;
import com.code2knowledge.task.domain.vo.AnalysisTaskVO;
import com.code2knowledge.task.service.AnalysisService;
import com.code2knowledge.workorder.domain.dto.WorkorderSaveDTO;
import com.code2knowledge.workorder.domain.vo.WorkorderVO;
import com.code2knowledge.workorder.service.WorkorderService;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 固定主助手业务工具；复用真实领域服务鉴权和事务，不代理任意HTTP，不暴露审核决定和管理配置写入。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class MainbotToolService {
    /** 解析工具参数并校验工单定义。 */
    private final MainbotToolArguments arguments;

    /** 系统读取及资源范围。 */
    private final CatalogService catalog;

    /** 来源读取。 */
    private final SourceService sources;

    /** 本人设备发现。 */
    private final RuntimeService runtime;

    /** 手动、助手及策略使用同一版本和授权边界。 */
    private final com.code2knowledge.incremental.service.IncrementalService incremental;

    /** 本人工单业务。 */
    private final WorkorderService workorders;

    /** 本人执行业务。 */
    private final AnalysisService analyses;

    /** 私有成果阅读。 */
    private final CandidateService candidates;

    /** 提交审核及状态，不使用决定入口。 */
    private final ReviewService reviews;

    /** 发布与阅读。 */
    private final KnowledgeService knowledge;

    /** 系统唯一知识归属。 */
    private final SystemKnowledgeService systems;

    /** 当前身份动作。 */
    private final IdentityService identity;

    /** 当前成果归属，只作额外范围限制。 */
    private final MainbotMapper mapper;

    /** 独立已发布知识与证据阅读范围，缓存仍逐次核验。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeMapper knowledgeAccess;

    /** 当前系统知识归属。 */
    private final com.code2knowledge.knowledge.mapper.SystemKnowledgeMapper knowledgeSystems;

    /** 固定写工具动作；模型调用只提出确认单。 */
    private static final Map<String, String> WRITES =
            Map.of(
                    "check_knowledge_updates",
                    "analysis.create",
                    "update_knowledge",
                    "analysis.create",
                    "create_workorders",
                    "analysis.create",
                    "start_workorder",
                    "analysis.create",
                    "cancel_execution",
                    "analysis.cancel",
                    "retry_execution",
                    "analysis.retry",
                    "submit_review",
                    "review.submit",
                    "publish_knowledge",
                    "knowledge.publish");

    /**
     * @param session 当前会话 @param name 固定工具 @throws ApiException 未选系统时拒绝业务数据及写入，设备清单仍独立鉴权。
     */
    private void requireSystem(MainbotSessionDO session, String name) {
        if ((session.getSystemId() == null || session.getSystemId().isBlank())
                && !"list_devices".equals(name))
            throw new ApiException(409, "MAINBOT_SYSTEM_REQUIRED", "请先选择系统，再查询系统数据或执行逆向操作");
    }

    /**
     * @param name 固定工具 @return 是否为需人工确认的写操作。
     */
    public boolean write(String name) {
        return WRITES.containsKey(name);
    }

    /**
     * @param name 工具名 @return 中文操作名称。
     */
    public String title(String name) {
        Map<String, String> names =
                Map.of(
                        "check_knowledge_updates",
                        "检查知识更新",
                        "update_knowledge",
                        "创建并执行增量工单",
                        "create_workorders",
                        "创建逆向工单草稿",
                        "start_workorder",
                        "开始逆向",
                        "cancel_execution",
                        "取消执行",
                        "retry_execution",
                        "重试执行",
                        "submit_review",
                        "提交审核",
                        "publish_knowledge",
                        "构建并发布");
        return names.getOrDefault(name, name);
    }

    /**
     * 对历史工具结果重查当前动作及对象范围，不重新执行检索或业务变更；确认单状态变化不影响历史可读性。
     *
     * @param session 固定会话 @param name 既有工具 @param args 已保存参数 @throws ApiException 撤权或删除后拒绝旧正文。
     */
    public void access(MainbotSessionDO session, String name, Map<String, Object> args) {
        requireSystem(session, name);
        if (write(name)) identity.require(WRITES.get(name));
        if (List.of("list_knowledge_updates", "check_knowledge_updates", "update_knowledge")
                .contains(name)) incremental.status(collection(session).getId());
        if ("list_systems".equals(name) || "get_system_overview".equals(name))
            identity.require("catalog.read", "catalog.read.all");
        if ("list_repositories".equals(name)) identity.require("source.read");
        if ("list_devices".equals(name)) identity.require("device.read");
        if ("list_workorders".equals(name)) identity.require("analysis.read");
        if (args.containsKey("workorderId"))
            sameWorkorder(session, arguments.text(args, "workorderId"));
        if ("get_execution_logs".equals(name)) identity.require("source.analyze");
        if (args.containsKey("taskId")) sameTask(session, arguments.text(args, "taskId"));
        if (args.containsKey("candidateId")) {
            sameCandidate(session, arguments.text(args, "candidateId"));
            candidates.summary(arguments.text(args, "candidateId"));
        }
        if (args.containsKey("reviewId")) {
            ReviewVO review = reviews.get(arguments.text(args, "reviewId"));
            sameCandidate(session, review.getCandidateId());
        }
        if (List.of(
                        "search_knowledge",
                        "get_business_flow",
                        "get_knowledge",
                        "trace_implementation")
                .contains(name)) {
            identity.require("knowledge.read");
            KnowledgeCollectionVO collection =
                    knowledgeSystems.bySystem(session.getTenantId(), session.getSystemId());
            if (collection == null
                    || knowledgeAccess.allowed(
                                    session.getTenantId(),
                                    session.getOwnerId(),
                                    collection.getId(),
                                    "KNOWLEDGE")
                            != 1) scope();
            if ("trace_implementation".equals(name)) {
                identity.require("knowledge.evidence.read");
                if (knowledgeAccess.allowed(
                                session.getTenantId(),
                                session.getOwnerId(),
                                collection.getId(),
                                "EVIDENCE")
                        != 1) scope();
            }
        }
        if ("get_publish_status".equals(name)) knowledge.get(collection(session).getId());
    }

    /**
     * 提案与确认都执行相同参数和当前对象校验；不写业务，源版本在正式工单执行时仍由原服务完整检查。
     *
     * @param session 固定会话 @param name 固定写工具 @param args 精确参数 @throws ApiException 非法字段、无权或范围不符。
     */
    public void validateWrite(MainbotSessionDO session, String name, Map<String, Object> args) {
        requireSystem(session, name);
        if (!write(name)) throw new ApiException(400, "UNKNOWN_TOOL", "工具未开放");
        identity.require(WRITES.get(name));
        if ("check_knowledge_updates".equals(name) || "update_knowledge".equals(name)) {
            boolean update = "update_knowledge".equals(name);
            if (update)
                arguments.exact(args, "packageId", "originReleaseId", "packageName", "checkedAt");
            else arguments.exact(args, "packageId", "originReleaseId", "packageName");
            String pack = arguments.text(args, "packageId"),
                    release = arguments.text(args, "originReleaseId"),
                    display = arguments.text(args, "packageName");
            Map<String, Object> item =
                    incremental.status(collection(session).getId()).stream()
                            .filter(
                                    row ->
                                            pack.equals(row.get("packageId"))
                                                    && release.equals(row.get("originReleaseId"))
                                                    && display.equals(row.get("name")))
                            .findFirst()
                            .orElseThrow(
                                    () -> new ApiException(409, "BASE_CHANGED", "知识版本已变化，请重新查询"));
            if (update
                    && (!"CHANGED".equals(item.get("state"))
                            || !arguments.text(args, "checkedAt").equals(item.get("checkedAt"))))
                throw new ApiException(409, "CHECK_REQUIRED", "更新检查结果已变化，请重新查询并确认");
            if (!update && List.of("CALIBRATE", "CHECKING", "RUNNING").contains(item.get("state")))
                throw new ApiException(409, "CHECK_UNAVAILABLE", "需要校准或已有操作进行中，请核对知识包状态");
        } else if ("create_workorders".equals(name)) {
            arguments.exact(args, "workorders");
            Object input = args.get("workorders");
            if (!(input instanceof List) || ((List<?>) input).isEmpty()) arguments.invalid();
            for (Object raw : (List<?>) input) {
                AnalysisCreateDTO definition = arguments.definition(raw);
                if (definition.getSystemId() != null
                        && !session.getSystemId().equals(definition.getSystemId())) scope();
                if (definition.getDeviceId() != null
                        && !session.getDeviceId().equals(definition.getDeviceId())) scope();
                if (definition.getAgentId() != null
                        && !session.getAgentId().equals(definition.getAgentId())) scope();
                if (definition.getName() == null || definition.getName().isBlank())
                    arguments.invalid();
                if (definition.getSources() != null)
                    for (com.code2knowledge.task.domain.dto.AnalysisSourceDTO ref :
                            definition.getSources()) {
                        if (ref == null) arguments.invalid();
                        systems.requireSource(
                                identity.current(), session.getSystemId(), ref.getSourceId());
                        com.code2knowledge.source.domain.vo.SourceVO source =
                                sources.get(ref.getSourceId());
                        if (!source.isCanAnalyze() || !source.isEnabled()) scope();
                        if (ref.getRevision() == null || ref.getRevision() != source.getRevision())
                            throw new ApiException(409, "SOURCE_CHANGED", "仓库配置已变化，请重新规划");
                    }
            }
        } else if ("start_workorder".equals(name)) {
            arguments.exact(args, "workorderId", "revision");
            WorkorderVO selected = sameWorkorder(session, arguments.text(args, "workorderId"));
            if (!session.getDeviceId().equals(selected.getDefinition().getDeviceId())
                    || !session.getAgentId().equals(selected.getDefinition().getAgentId()))
                throw new ApiException(
                        409, "WORKORDER_ENVIRONMENT_CHANGED", "工单执行环境与当前会话不一致，请使用工单页面处理");
            arguments.requiredInteger(args, "revision");
        } else if ("cancel_execution".equals(name) || "retry_execution".equals(name)) {
            arguments.exact(args, "taskId", "revision");
            sameTask(session, arguments.text(args, "taskId"));
            arguments.requiredInteger(args, "revision");
        } else if ("submit_review".equals(name)) {
            arguments.exact(args, "candidateId", "reviewerId");
            sameCandidate(session, arguments.text(args, "candidateId"));
            candidates.summary(arguments.text(args, "candidateId"));
            String reviewer = arguments.text(args, "reviewerId");
            if (!eligibleReviewer(arguments.text(args, "candidateId"), reviewer))
                throw new ApiException(400, "INVALID_REVIEWER", "请选择有权审核的成员");
        } else {
            arguments.exact(args, "reviewId", "revision", "packageId", "packageName");
            ReviewVO review = reviews.get(arguments.text(args, "reviewId"));
            sameCandidate(session, review.getCandidateId());
            arguments.requiredInteger(args, "revision");
            if (!"CONFIRMED".equals(review.getState()) || !review.isArtifactReady())
                throw new ApiException(409, "REVIEW_REQUIRED", "请先在待我审核完成审核确认");
            knowledge.get(collection(session).getId());
        }
    }

    /**
     * 用户确认后调用；外层事务包含确认单结果及业务变更，重复确认不会到达此处。
     *
     * @param session 固定会话 @param action 操作UUID，用作幂等派生 @param name 工具 @param args 已保存参数 @return
     *     实际结果。
     */
    public Map<String, Object> executeWrite(
            MainbotSessionDO session, String action, String name, Map<String, Object> args) {
        validateWrite(session, name, args);
        if ("check_knowledge_updates".equals(name) || "update_knowledge".equals(name))
            return incremental.run(
                    collection(session).getId(),
                    arguments.text(args, "packageId"),
                    session.getDeviceId(),
                    session.getAgentId(),
                    "update_knowledge".equals(name) ? "UPDATE" : "CHECK",
                    action);
        if ("create_workorders".equals(name)) {
            List<Object> items = new ArrayList<>();
            int index = 0;
            for (Object raw : (List<?>) args.get("workorders")) {
                AnalysisCreateDTO definition = arguments.definition(raw);
                definition.setSystemId(session.getSystemId());
                definition.setDeviceId(session.getDeviceId());
                definition.setAgentId(session.getAgentId());
                String id =
                        UUID.nameUUIDFromBytes(
                                        (action + ":" + index++)
                                                .getBytes(java.nio.charset.StandardCharsets.UTF_8))
                                .toString();
                definition.setRequestId(id);
                WorkorderSaveDTO save = new WorkorderSaveDTO();
                save.setRevision(0);
                save.setDefinition(definition);
                items.add(workorders.save(id, save));
            }
            return Map.of("items", items);
        }
        if ("start_workorder".equals(name))
            return arguments.object(
                    workorders.execute(
                            arguments.text(args, "workorderId"),
                            arguments.integer(args, "revision", 0)));
        if ("cancel_execution".equals(name) || "retry_execution".equals(name)) {
            TaskControlDTO input = new TaskControlDTO();
            input.setRevision(arguments.integer(args, "revision", 0));
            return arguments.object(
                    analyses.control(
                            arguments.text(args, "taskId"), input, "retry_execution".equals(name)));
        }
        if ("submit_review".equals(name)) {
            SubmitReviewDTO input = new SubmitReviewDTO();
            input.setCandidateId(arguments.text(args, "candidateId"));
            input.setReviewerId(arguments.text(args, "reviewerId"));
            input.setRequestId(action);
            return arguments.object(reviews.submit(input));
        }
        KnowledgePublishDTO input = new KnowledgePublishDTO();
        input.setReviewId(arguments.text(args, "reviewId"));
        input.setRevision(arguments.integer(args, "revision", 0));
        input.setPackageId(arguments.optional(args, "packageId"));
        input.setPackageName(arguments.optional(args, "packageName"));
        return arguments.object(knowledge.publish(collection(session).getId(), input));
    }

    /**
     * 只读工具固定映射到当前系统内真实服务；错误由上层安全映射，不泄露其他对象。
     *
     * @param session 固定会话 @param name 工具 @param args 参数 @return 固定投影。
     * @throws Exception 成果对象读取失败时由调用者统一处理。
     */
    public Map<String, Object> read(MainbotSessionDO session, String name, Map<String, Object> args)
            throws Exception {
        requireSystem(session, name);
        switch (name) {
            case "list_systems":
                arguments.exact(args);
                return Map.of("items", List.of(catalog.get(session.getSystemId())));
            case "list_repositories":
                arguments.exact(args, "page", "keyword");
                return arguments.object(
                        sources.list(
                                arguments.integer(args, "page", 1),
                                arguments.optional(args, "keyword"),
                                session.getSystemId()));
            case "get_system_overview":
                arguments.exact(args);
                return Map.of("system", catalog.get(session.getSystemId()));
            case "list_devices":
                arguments.exact(args);
                return Map.of("items", runtime.list());
            case "list_workorders":
                arguments.exact(args, "page", "keyword");
                com.code2knowledge.workorder.domain.vo.WorkorderPageVO page =
                        workorders.list(
                                arguments.integer(args, "page", 1),
                                arguments.optional(args, "keyword"),
                                session.getSystemId(),
                                "",
                                "");
                return Map.of(
                        "items",
                        page.getItems().stream()
                                .filter(
                                        w ->
                                                session.getSystemId()
                                                        .equals(w.getDefinition().getSystemId()))
                                .toList(),
                        "page",
                        page.getPage(),
                        "nextPage",
                        page.getItems().size() == 20 ? page.getPage() + 1 : 0);
            case "get_workorder":
                arguments.exact(args, "workorderId");
                return arguments.object(
                        sameWorkorder(session, arguments.text(args, "workorderId")));
            case "get_execution_status":
                arguments.exact(args, "taskId");
                return arguments.object(sameTask(session, arguments.text(args, "taskId")));
            case "get_execution_logs":
                arguments.exact(args, "taskId", "after", "attemptId");
                sameTask(session, arguments.text(args, "taskId"));
                return Map.of(
                        "items",
                        analyses.events(
                                arguments.text(args, "taskId"),
                                arguments.integer(args, "after", 0),
                                arguments.optional(args, "attemptId")));
            case "list_artifacts":
                arguments.exact(args, "candidateId", "taskId");
                String candidate = arguments.optional(args, "candidateId");
                if (candidate.isEmpty())
                    candidate = sameTask(session, arguments.text(args, "taskId")).getCandidateId();
                sameCandidate(session, candidate);
                return Map.of(
                        "candidate",
                        candidates.summary(candidate),
                        "report",
                        candidates.report(candidate));
            case "read_artifact":
                arguments.exact(args, "candidateId", "path");
                sameCandidate(session, arguments.text(args, "candidateId"));
                return arguments.object(
                        candidates.content(
                                arguments.text(args, "candidateId"), arguments.text(args, "path")));
            case "list_reviewers":
                arguments.exact(args, "candidateId", "keyword", "page");
                sameCandidate(session, arguments.text(args, "candidateId"));
                return Map.of(
                        "items",
                        reviews.reviewers(
                                arguments.text(args, "candidateId"),
                                arguments.optional(args, "keyword"),
                                arguments.integer(args, "page", 1)));
            case "get_review_status":
                arguments.exact(args, "reviewId");
                ReviewVO review = reviews.get(arguments.text(args, "reviewId"));
                sameCandidate(session, review.getCandidateId());
                return arguments.object(review);
            case "list_knowledge_updates":
                arguments.exact(args);
                return Map.of("items", incremental.status(collection(session).getId()));
            case "get_publish_status":
                arguments.exact(args);
                return Map.of(
                        "collection",
                        knowledge.get(collection(session).getId()),
                        "items",
                        knowledge.releases(collection(session).getId()),
                        "index",
                        knowledge.indexStatus(collection(session).getId()));
            case "search_knowledge":
            case "get_business_flow":
                arguments.exact(args, "query", "page", "kind");
                String kind =
                        "get_business_flow".equals(name)
                                ? "flows"
                                : arguments.optional(args, "kind");
                return Map.of(
                        "collectionId",
                        collection(session).getId(),
                        "items",
                        knowledge.hybrid(
                                collection(session).getId(),
                                arguments.integer(args, "page", 1),
                                arguments.text(args, "query"),
                                kind,
                                ""),
                        "page",
                        arguments.integer(args, "page", 1));
            case "get_knowledge":
                arguments.exact(args, "key", "releaseId");
                String key = arguments.text(args, "key");
                return Map.of(
                        "collectionId",
                        collection(session).getId(),
                        "entry",
                        knowledge.entry(collection(session).getId(), key),
                        "content",
                        knowledge.read(
                                collection(session).getId(),
                                key,
                                false,
                                arguments.text(args, "releaseId")));
            case "trace_implementation":
                arguments.exact(args, "key", "releaseId");
                return Map.of(
                        "collectionId",
                        collection(session).getId(),
                        "key",
                        arguments.text(args, "key"),
                        "releaseId",
                        arguments.text(args, "releaseId"),
                        "evidence",
                        knowledge.read(
                                collection(session).getId(),
                                arguments.text(args, "key"),
                                true,
                                arguments.text(args, "releaseId")));
            default:
                throw new ApiException(400, "UNKNOWN_TOOL", "工具未开放");
        }
    }

    /**
     * @param session 固定会话 @return 当前系统唯一知识集合，不扩大阅读权限。
     */
    private KnowledgeCollectionVO collection(MainbotSessionDO session) {
        return systems.get(session.getSystemId());
    }

    /**
     * @param session 会话 @param id 工单UUID @return 当前本人同系统工单。
     */
    private WorkorderVO sameWorkorder(MainbotSessionDO session, String id) {
        WorkorderVO value = workorders.get(id);
        if (!session.getSystemId().equals(value.getDefinition().getSystemId())) scope();

        return value;
    }

    /**
     * @param session 会话 @param id 任务UUID @return 当前本人同系统任务。
     */
    private AnalysisTaskVO sameTask(MainbotSessionDO session, String id) {
        AnalysisTaskVO value = analyses.get(id);
        for (com.code2knowledge.task.domain.vo.AnalysisSourceVO source : value.getSources())
            systems.requireSource(identity.current(), session.getSystemId(), source.getSourceId());
        return value;
    }

    /**
     * @param session 会话 @param id 成果UUID @throws ApiException 非当前系统成果404。
     */
    private void sameCandidate(MainbotSessionDO session, String id) {
        if (!session.getSystemId().equals(mapper.candidateSystem(session.getTenantId(), id)))
            scope();
    }

    /**
     * @param value 已授权公开VO @return 固定JSON对象。
     */
    public Map<String, Object> object(Object value) {
        return arguments.object(value);
    }

    /**
     * @param candidate 成果 @param reviewer 审核人 @return 全部分页内是否有当前有权审核人。
     */
    private boolean eligibleReviewer(String candidate, String reviewer) {
        int page = 1;
        while (true) {
            java.util.List<com.code2knowledge.review.domain.vo.ReviewerVO> values =
                    reviews.reviewers(candidate, "", page++);
            if (values.stream().anyMatch(value -> value.getId().equals(reviewer))) return true;
            if (values.size() < 20) return false;
        }
    }

    /**
     * @throws ApiException 隐藏非本会话系统对象。
     */
    private void scope() {
        throw new ApiException(404, "NOT_FOUND", "对象不存在或不属于当前系统");
    }
}
