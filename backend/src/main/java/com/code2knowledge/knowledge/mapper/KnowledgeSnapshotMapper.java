package com.code2knowledge.knowledge.mapper;

import com.code2knowledge.knowledge.domain.entity.KnowledgeEntryDO;
import com.code2knowledge.knowledge.domain.entity.KnowledgeIndexDO;
import com.code2knowledge.knowledge.domain.entity.KnowledgePackageDO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 多包快照与独立向量索引持久化；所有SQL在XML，写入由服务控制企业锁与租约事务。 */
@Mapper
public interface KnowledgeSnapshotMapper {
    /**
     * @param release 已授权的完整发布快照UUID
     * @param pack 同一快照中的稳定包UUID
     * @return 原始发布绑定的不可变候选；不检查候选作者资格，无成员则null
     */
    com.code2knowledge.candidate.domain.entity.CandidateDO publishedCandidate(
            @Param("release") String release, @Param("pack") String pack);

    /**
     * @param tenant 可信企业
     * @param collection 同企业集合
     * @return 全部包身份及当前快照内版本，不读取正文
     */
    List<KnowledgePackageDO> packages(
            @Param("tenant") String tenant, @Param("collection") String collection);

    /**
     * @param tenant 当前会话企业UUID
     * @param collection 已授权集合UUID
     * @param release 已确认完整发布快照UUID，不依赖当前激活指针
     * @return 仅该快照的稳定包身份，名称仅用于展示；无正文，无写入或行锁
     */
    List<KnowledgePackageDO> snapshotPackages(
            @Param("tenant") String tenant,
            @Param("collection") String collection,
            @Param("release") String release);

    /**
     * @param tenant 可信企业
     * @param task 候选关联任务UUID，可空
     * @return 所属工单UUID；无工单为null
     */
    String lineage(@Param("tenant") String tenant, @Param("task") String task);

    /**
     * @param row 已核集合的稳定包身份；企业锁事务内创建，不按名称覆盖
     */
    void createPackage(@Param("row") KnowledgePackageDO row);

    /**
     * @param target 当前构建快照
     * @param base 申请时基线快照，空值不继承
     * @param excluded 本次更新包UUID；其他包逐字继承，和激活同事务
     */
    void inheritEntries(
            @Param("target") String target,
            @Param("base") String base,
            @Param("excluded") String excluded);

    /**
     * @param target 当前快照
     * @param base 固定基线快照
     * @param excluded 本次替换包；成员引用和条目同事务
     */
    void inheritMembers(
            @Param("target") String target,
            @Param("base") String base,
            @Param("excluded") String excluded);

    /**
     * @param release 当前完整快照
     * @param pack 新增或更新包；原包版本即当前发布UUID
     */
    void ownMember(@Param("release") String release, @Param("pack") String pack);

    /**
     * @param release 不可变快照UUID，已由调用者鉴权
     * @return 全部已发布业务文本，无证据；供流式分批嵌入
     */
    List<KnowledgeEntryDO> allEntries(@Param("release") String release);

    /**
     * @param row 独立索引排队记录；同发布最多一个在途任务，冲突不重复排队
     */
    void queueIndex(@Param("row") KnowledgeIndexDO row);

    /**
     * @return 最早排队或过期索引，FOR UPDATE SKIP LOCKED；无记录为null
     */
    KnowledgeIndexDO nextIndex();

    /**
     * @param id 已行锁索引UUID
     * @param lease 随机租约，3分钟可续；过期可接管
     */
    void claimIndex(@Param("id") String id, @Param("lease") String lease);

    /**
     * @param id 索引UUID
     * @param lease 当前租约
     * @return 续租条数，0表示失效，不允许复活
     */
    int renewIndex(@Param("id") String id, @Param("lease") String lease);

    /**
     * @param id 索引UUID
     * @param lease 当前随机租约
     * @return 仅BUILDING且未过期时锁行并返回1，否则null；调用方必须在同事务内写向量
     */
    Integer lockIndex(@Param("id") String id, @Param("lease") String lease);

    /**
     * @param row 已持租约任务
     * @return 当前成员启用、发布动作及知识范围全部有效为1，否则0
     */
    int indexEligible(@Param("row") KnowledgeIndexDO row);

    /**
     * @param row 当前租约及READY或FAILED和安全说明
     * @return 完成条数，0租约过期；与指针切换同事务
     */
    int finishIndex(@Param("row") KnowledgeIndexDO row);

    /**
     * @param release 不可变知识快照
     * @param index 已完整构建索引；只在完成事务内激活
     */
    void activateIndex(@Param("release") String release, @Param("index") String index);

    /**
     * @param release 已授权快照
     * @return 最新索引元数据，未排队为null；不得直接序列化租约
     */
    KnowledgeIndexDO indexStatus(@Param("release") String release);

    /**
     * @param release 已授权快照
     * @param model 精确配置身份
     * @return 当前完整同模型索引UUID，无则null
     */
    String activeIndex(@Param("release") String release, @Param("model") String model);

    /**
     * @param tenant 当前企业
     * @param model 精确配置版本
     * @param hash 文本摘要
     * @return 企业内同配置已有向量，未命中null，不跨企业复用
     */
    String cached(
            @Param("tenant") String tenant,
            @Param("model") String model,
            @Param("hash") String hash);

    /**
     * @param tenant 当前企业
     * @param model 精确配置身份
     * @param hash 文本摘要
     * @param vector 校验过的有限向量；幂等不覆盖
     */
    void cache(
            @Param("tenant") String tenant,
            @Param("model") String model,
            @Param("hash") String hash,
            @Param("vector") String vector);

    /**
     * @param index 当前构建索引
     * @param key 版本内命名空间条目键
     * @param fragment 条目内起始0的片段序号
     * @param vector 校验向量；重启重放幂等
     */
    void indexValue(
            @Param("index") String index,
            @Param("key") String key,
            @Param("fragment") int fragment,
            @Param("vector") String vector);

    /**
     * @param row 当前持锁且未过期租约的索引进度；与片段写入同事务更新，不复活失效任务
     */
    void indexProgress(@Param("row") KnowledgeIndexDO row);

    /**
     * @param index 当前已持租约行锁的BUILDING索引，接管时清理旧片段，不得传入READY索引
     */
    void clearIndexValues(@Param("index") String index);

    /**
     * @param release 已授权激活快照
     * @param query 业务查询，按空格拆词；不拼接SQL
     * @param kind 可选类别
     * @param pack 可选包UUID
     * @param limit 当前分页需要的召回数量
     * @return 标题精确、标题命中及正文词覆盖排序，无证据
     */
    List<KnowledgeEntryDO> ranked(
            @Param("release") String release,
            @Param("query") String query,
            @Param("kind") String kind,
            @Param("pack") String pack,
            @Param("limit") int limit);

    /**
     * @param release 已授权固定快照
     * @param index 同配置已完成索引
     * @param vector 查询向量
     * @param kind 可选类别
     * @param pack 可选包UUID
     * @param limit 召回数量
     * @return 余弦距离排序，不加载证据
     */
    List<KnowledgeEntryDO> vectorRanked(
            @Param("release") String release,
            @Param("index") String index,
            @Param("vector") String vector,
            @Param("kind") String kind,
            @Param("pack") String pack,
            @Param("limit") int limit);

    /**
     * @param release 已授权快照
     * @param pack 当前包命名空间，不跨包猜测ID
     * @param id 原始业务知识ID
     * @return 显式映射、入口和对象引用，最多20条，不推测业务关系
     */
    List<KnowledgeEntryDO> related(
            @Param("release") String release, @Param("pack") String pack, @Param("id") String id);

    /**
     * @param tenant 可信企业
     * @param actor 当前消费成员
     * @param manage 必须false，不因管理动作扩大正文范围
     * @param capability 固定KNOWLEDGE
     * @param query 清洗业务问题
     * @param kind 可选类别
     * @param limit 本页所需召回数量
     * @return 单SQL权限预过滤的跨集合文字结果，不加载证据
     */
    List<KnowledgeEntryDO> globalRanked(
            @Param("tenant") String tenant,
            @Param("actor") String actor,
            @Param("manage") boolean manage,
            @Param("capability") String capability,
            @Param("query") String query,
            @Param("kind") String kind,
            @Param("limit") int limit);

    /**
     * @param tenant 可信企业
     * @param actor 当前消费成员
     * @param manage 必须false
     * @param capability 固定KNOWLEDGE
     * @param model 精确配置身份
     * @param vector 查询向量
     * @param kind 可选类别
     * @param limit 召回数量
     * @return 权限和当前模型预过滤的跨库余弦排序
     */
    List<KnowledgeEntryDO> globalVectorRanked(
            @Param("tenant") String tenant,
            @Param("actor") String actor,
            @Param("manage") boolean manage,
            @Param("capability") String capability,
            @Param("model") String model,
            @Param("vector") String vector,
            @Param("kind") String kind,
            @Param("limit") int limit);

    /**
     * @param tenant 可信企业UUID
     * @param release 已授权固定快照；空串表示跨库
     * @param actor 跨库Web成员UUID；MCP为空串且必须提供scopes
     * @param scopes MCP当前凭证的显式集合范围；Web或固定快照可为空列表
     * @param query 清洗后的业务查询，空串列目录
     * @param kind 可选类别
     * @param pack 可选包命名空间
     * @param model 当前完整模型配置摘要
     * @param vector 已验证查询向量；null仅文字召回，SQL不访问vector表
     * @param offset 起始0偏移量，排序在完整授权候选上计算后才分页
     * @return 稳定RRF分页最多20条，正文只在命中后读取，不加载证据
     */
    List<KnowledgeEntryDO> fused(
            @Param("tenant") String tenant,
            @Param("release") String release,
            @Param("actor") String actor,
            @Param("scopes") List<String> scopes,
            @Param("query") String query,
            @Param("kind") String kind,
            @Param("pack") String pack,
            @Param("model") String model,
            @Param("vector") String vector,
            @Param("offset") int offset);

    /**
     * @param release 已授权快照
     * @param id 原知识ID
     * @return 引用或定义该ID的包命名空间；多于一个必须显式选择包
     */
    List<String> traceNamespaces(@Param("release") String release, @Param("id") String id);

    /**
     * @param release 已授权固定快照UUID，不为空
     * @param pack 已消歧的知识包UUID，不为空
     * @param id 精确知识ID，不接受子串
     * @param offset 起始行，单位条，从0开始
     * @return 最多21条精确映射及其直接图节点，第21条只用于下一页判断；不读取证据列
     */
    List<KnowledgeEntryDO> traceExact(
            @Param("release") String release,
            @Param("pack") String pack,
            @Param("id") String id,
            @Param("offset") int offset);
}
