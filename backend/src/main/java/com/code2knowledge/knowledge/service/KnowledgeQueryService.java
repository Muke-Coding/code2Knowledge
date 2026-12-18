package com.code2knowledge.knowledge.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.common.service.SearchKeywords;
import com.code2knowledge.knowledge.domain.entity.KnowledgeEntryDO;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.domain.vo.KnowledgeEntryVO;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** Web和MCP共用的固定版本查询；调用者先验证当前消费身份与集合权限，本服务不接受任意发布UUID、不读取证据。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class KnowledgeQueryService {
    /** 多包命名空间和独立向量索引。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper snapshots;

    /** 部署专用查询向量，不读取设备配置。 */
    private final EmbeddingService embeddings;

    /** 白名单业务投影查询，禁止加载证据列。 */
    private final KnowledgeMapper mapper;

    /**
     * @param tenant 已授权可信企业
     * @param collection 已核集合UUID
     * @param page 起始1，最多100000
     * @param query 中文字面关键词，空串不限
     * @param kind 精确类别，空串不限
     * @return 单一激活版本最多20条
     * @throws ApiException 参数400、无集合404、未发布409
     */
    public List<KnowledgeEntryVO> search(
            String tenant, String collection, int page, String query, String kind) {
        return search(tenant, collection, page, query, kind, "");
    }

    /**
     * @param tenant 已授权企业
     * @param collection 已授权集合
     * @param page 起始1页码
     * @param query 业务关键词
     * @param kind 可选类别
     * @param pack 可选包UUID
     * @return 同包过滤的关键词分页
     * @throws ApiException 参数或当前发布不可用
     */
    public List<KnowledgeEntryVO> search(
            String tenant, String collection, int page, String query, String kind, String pack) {
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
        String selected =
                kind == null || kind.isEmpty()
                        ? ""
                        : com.code2knowledge.identity.service.IdentityService.text(kind, 40, "类别");
        List<KnowledgeEntryVO> result = new ArrayList<>();
        List<KnowledgeEntryDO> rows =
                snapshots.ranked(
                        version(tenant, collection),
                        SearchKeywords.normalize(query),
                        selected,
                        pack == null ? "" : pack,
                        page * 20);
        for (int i = (page - 1) * 20; i < rows.size(); i++) result.add(view(rows.get(i)));
        return result;
    }

    /**
     * @param tenant 已授权企业
     * @param collection 已核集合UUID
     * @param page 起始1页码
     * @param query 非空业务问题，最多120字符
     * @param kind 精确类别，空串不限
     * @return 同一激活版本的最多20条语义命中，无向量时503
     * @throws ApiException 参数400、未发布409、未配置或模型失败503
     */
    public List<KnowledgeEntryVO> semantic(
            String tenant, String collection, int page, String query, String kind) {
        return semantic(tenant, collection, page, query, kind, "");
    }

    /**
     * @param tenant 已授权企业
     * @param collection 已授权集合
     * @param page 起始1页码
     * @param query 业务问题
     * @param kind 可选类别
     * @param pack 可选包UUID
     * @return 同包过滤的语义分页
     * @throws ApiException 参数无效或索引未就绪
     */
    public List<KnowledgeEntryVO> semantic(
            String tenant, String collection, int page, String query, String kind, String pack) {
        if (page < 1
                || page > 100000
                || query == null
                || query.trim().isEmpty()
                || query.length() > 120)
            throw new ApiException(400, "INVALID_QUERY", "请输入最多120字符的业务问题");
        String release = version(tenant, collection);
        String model = embeddings.modelKey();
        String index = snapshots.activeIndex(release, model);
        if (!embeddings.configured() || index == null)
            throw new ApiException(
                    503, "SEMANTIC_INDEX_UNAVAILABLE", "此发布版本尚无当前模型索引，请重新构建发布或使用关键词检索");
        String vector = embeddings.embed(Collections.singletonList(query), true, model).get(0);
        List<KnowledgeEntryVO> result = new ArrayList<>();
        List<KnowledgeEntryDO> rows =
                snapshots.vectorRanked(
                        release,
                        index,
                        vector,
                        kind == null ? "" : kind,
                        pack == null ? "" : pack,
                        page * 20);
        for (int i = (page - 1) * 20; i < rows.size(); i++) result.add(view(rows.get(i)));
        return result;
    }

    /**
     * @param tenant 已通过资源授权的企业
     * @param collection 已核知识集合
     * @param page 起始1页码
     * @param query 业务问题，可空；空串按目录列出
     * @param kind 可选精确类别
     * @param pack 可选知识包UUID，不跨命名空间推测关联
     * @return 关键词及向量排名融合后最多20条；空查询仅列目录
     * @throws ApiException 参数无效400、集合不可用404/409、模型或索引不可用503；不将关键词降级冒充混合检索
     */
    public List<KnowledgeEntryVO> hybrid(
            String tenant, String collection, int page, String query, String kind, String pack) {
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
        String text = SearchKeywords.normalize(query);
        String release = version(tenant, collection);
        String category = kind == null ? "" : kind;
        String selected = pack == null ? "" : pack;
        String model = embeddings.modelKey();
        String vector = null;
        if (!text.isEmpty()) {
            if (!embeddings.configured())
                throw new ApiException(503, "SEMANTIC_UNAVAILABLE", "检索模型尚未配置，请配置模型或使用关键词检索");
            if (snapshots.activeIndex(release, model) == null)
                throw new ApiException(
                        503, "SEMANTIC_INDEX_UNAVAILABLE", "当前发布版本尚无可用模型索引，请构建索引或使用关键词检索");
            vector = embeddings.embed(Collections.singletonList(text), true, model).get(0);
        }
        return fused(
                tenant,
                release,
                "",
                Collections.emptyList(),
                page,
                text,
                category,
                selected,
                vector,
                model);
    }

    /**
     * @param tenant 当前认证企业
     * @param actor 当前启用成员
     * @param page 起始1页码
     * @param query 业务问题
     * @param kind 可选类别
     * @return 全部可读集合内混合召回，按集合及条目去重，最多20条
     * @throws ApiException 页码无效400；模型不可用保留文字结果
     */
    public List<KnowledgeEntryVO> global(
            String tenant, String actor, int page, String query, String kind) {
        return global(tenant, actor, page, query, kind, "");
    }

    /**
     * @param tenant 当前企业 @param actor 当前成员 @param page 从1开始 @param query 关键词 @param kind
     *     可选类别 @param systemId 可选系统，按唯一知识容器收窄召回，仍在排名前校验Web ACL @return 已授权知识分页
     */
    public List<KnowledgeEntryVO> global(
            String tenant, String actor, int page, String query, String kind, String systemId) {
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
        String text = SearchKeywords.normalize(query);
        String category = kind == null ? "" : kind;
        List<String> collections = Collections.emptyList();
        if (!systemId.isEmpty()) {
            var visible = mapper.list(tenant, actor, false, "", 0, "KNOWLEDGE", systemId);
            if (visible.isEmpty()) return Collections.emptyList();
            collections = List.of(visible.get(0).getId());
        }
        String model = embeddings.modelKey();
        String vector = queryVector(text, model);
        return fused(tenant, "", actor, collections, page, text, category, "", vector, model);
    }

    /**
     * @param tenant 可信MCP企业
     * @param scopes 当前接入的非空集合范围
     * @param page 起始1页码
     * @param query 业务问题
     * @param kind 可选类别
     * @return 显式范围内混合分页，空范围不返回任何知识
     * @throws ApiException 页码或查询参数无效
     */
    public List<KnowledgeEntryVO> scoped(
            String tenant, List<String> scopes, int page, String query, String kind) {
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
        if (scopes == null || scopes.isEmpty()) return Collections.emptyList();
        String text = SearchKeywords.normalize(query);
        String model = embeddings.modelKey();
        return fused(
                tenant,
                "",
                "",
                scopes,
                page,
                text,
                kind == null ? "" : kind,
                "",
                queryVector(text, model),
                model);
    }

    /**
     * @param text 已清洗的业务问题
     * @param model 当前查询固定模型身份，不使用后续配置
     * @return 当前模型查询向量；未配置或模型故障时null，不伪造向量
     */
    private String queryVector(String text, String model) {
        if (text.isEmpty() || !embeddings.configured()) return null;
        try {
            return embeddings.embed(Collections.singletonList(text), true, model).get(0);
        } catch (ApiException failure) {
            if (Thread.currentThread().isInterrupted()) throw failure;
            return null;
        }
    }

    /**
     * @param tenant 可信企业
     * @param release 可选已核快照
     * @param actor 可选Web身份
     * @param scopes MCP范围
     * @param page 起始1页码
     * @param query 清洗问题
     * @param kind 类别
     * @param pack 包UUID
     * @param vector 可选查询向量
     * @param model 生成查询向量的固定模型身份
     * @return 在数据库完整排名后分页的结果，无证据
     */
    private List<KnowledgeEntryVO> fused(
            String tenant,
            String release,
            String actor,
            List<String> scopes,
            int page,
            String query,
            String kind,
            String pack,
            String vector,
            String model) {
        List<KnowledgeEntryVO> result = new ArrayList<>();
        for (KnowledgeEntryDO row :
                snapshots.fused(
                        tenant,
                        release,
                        actor,
                        scopes,
                        query,
                        kind,
                        pack,
                        model,
                        vector,
                        (page - 1) * 20)) result.add(view(row));
        return result;
    }

    /**
     * @param tenant 已授权企业
     * @param collection 已授权集合
     * @param key 选中的版本内条目键
     * @return 同包明确引用的相关知识；没有引用时空列表，不按相似名称造关系
     * @throws ApiException 当前条目不存在404或未发布409
     */
    public List<KnowledgeEntryVO> related(String tenant, String collection, String key) {
        String release = version(tenant, collection);
        KnowledgeEntryDO entry = mapper.one(release, key, false);
        if (entry == null) throw new ApiException(404, "NOT_FOUND", "知识条目不存在");
        List<KnowledgeEntryVO> result = new ArrayList<>();
        for (KnowledgeEntryDO row :
                snapshots.related(release, entry.getPackageId(), entry.getKnowledgeId()))
            if (!row.getEntryKey().equals(key)) result.add(view(row));
        return result;
    }

    /**
     * @param tenant 已授权企业
     * @param collection 已核集合
     * @param key 精确条目键，不为空
     * @return 单一激活版本条目，不含证据
     * @throws ApiException 未发布409、未命中404
     */
    public KnowledgeEntryVO get(String tenant, String collection, String key) {
        KnowledgeEntryDO row = mapper.one(version(tenant, collection), key, false);
        if (row == null) throw new ApiException(404, "NOT_FOUND", "知识条目不存在");
        return view(row);
    }

    /**
     * @param tenant 已授权企业
     * @param collection 已核集合
     * @param knowledgeId 原始知识ID，不接受通配符
     * @return 单版本最多20条精确映射，空列表表示无代码映射
     * @throws ApiException 未发布409或集合404
     */
    public List<KnowledgeEntryVO> trace(String tenant, String collection, String knowledgeId) {
        return trace(tenant, collection, knowledgeId, "");
    }

    /**
     * @param tenant 已授权企业
     * @param collection 已授权集合
     * @param knowledgeId 原知识ID
     * @param pack 可选包UUID，跨包同ID时必须指定
     * @return 当前包至多20条精确映射、入口及直接代码节点；需要分页的MCP使用tracePage，不含证据
     * @throws ApiException 同ID跨包歧义409
     */
    public List<KnowledgeEntryVO> trace(
            String tenant, String collection, String knowledgeId, String pack) {
        List<KnowledgeEntryVO> result = tracePage(tenant, collection, knowledgeId, pack, 1);
        return result.size() > 20 ? new ArrayList<>(result.subList(0, 20)) : result;
    }

    /**
     * @param tenant 已授权企业UUID
     * @param collection 已授权集合UUID
     * @param knowledgeId 精确知识ID，不为空
     * @param pack 可选包UUID，空串表示自动消歧
     * @param page 从1开始的页码，单位页
     * @return 至多21条直接映射与代码节点，多出一条表示下一页；无映射返回空列表
     * @throws ApiException 页码无效400、同ID跨包歧义409、集合404或未发布409
     */
    public List<KnowledgeEntryVO> tracePage(
            String tenant, String collection, String knowledgeId, String pack, int page) {
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
        String release = version(tenant, collection);
        Set<String> namespaces = new HashSet<>(snapshots.traceNamespaces(release, knowledgeId));
        String selected = pack == null ? "" : pack;
        if (selected.isEmpty() && namespaces.size() > 1)
            throw new ApiException(409, "AMBIGUOUS_KNOWLEDGE", "知识标识属于多个包，请指定packageId");
        if (selected.isEmpty() && namespaces.size() == 1) selected = namespaces.iterator().next();
        List<KnowledgeEntryVO> result = new ArrayList<>();
        if (selected.isEmpty()) return result;
        for (KnowledgeEntryDO row :
                snapshots.traceExact(release, selected, knowledgeId, (page - 1) * 20))
            result.add(view(row));
        return result;
    }

    /**
     * @param tenant 已授权企业UUID
     * @param collection 已授权集合UUID
     * @param expected 调用者上一轮结果的不可变发布UUID
     * @throws ApiException 集合已切版409，要求重新检索，不静默混用版本
     */
    public void requireVersion(String tenant, String collection, String expected) {
        if (!version(tenant, collection).equals(expected))
            throw new ApiException(409, "KNOWLEDGE_VERSION_CHANGED", "知识发布版本已变化，请重新检索");
    }

    /**
     * @param tenant 可信企业
     * @param collection 已核集合
     * @return 当前不可变版本UUID
     * @throws ApiException 集合404、未发布409
     */
    private String version(String tenant, String collection) {
        KnowledgeCollectionVO row = mapper.collection(tenant, collection);
        if (row == null) throw new ApiException(404, "NOT_FOUND", "知识集合不存在或不可访问");
        if (row.getActiveReleaseId().isEmpty())
            throw new ApiException(409, "NOT_PUBLISHED", "集合尚无已发布内容");
        return row.getActiveReleaseId();
    }

    /**
     * @param row 无证据业务投影
     * @return 带版本和包内引用的公开条目
     */
    private KnowledgeEntryVO view(KnowledgeEntryDO row) {
        return new KnowledgeEntryVO(
                row.getReleaseId(),
                row.getEntryKey(),
                row.getKnowledgeId(),
                row.getKind(),
                row.getTitle(),
                row.getAssetPath(),
                row.getBody(),
                row.getPackageId() == null ? "" : row.getPackageId(),
                row.getOriginReleaseId() == null ? row.getReleaseId() : row.getOriginReleaseId(),
                row.getCollectionId() == null ? "" : row.getCollectionId(),
                row.getCollectionName() == null ? "" : row.getCollectionName());
    }
}
