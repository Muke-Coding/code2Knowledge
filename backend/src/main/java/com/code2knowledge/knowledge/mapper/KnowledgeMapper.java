package com.code2knowledge.knowledge.mapper;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.knowledge.domain.dto.KnowledgeGrantDTO;
import com.code2knowledge.knowledge.domain.entity.KnowledgeEntryDO;
import com.code2knowledge.knowledge.domain.entity.KnowledgeReleaseDO;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 发布与查询持久化端口；服务控制企业锁、租约和事务，业务SQL只在XML；不调用对象存储或模型。 */
@Mapper
public interface KnowledgeMapper {
    /**
     * @param id 发布标识 @return 是否为固定基线更新
     */
    int incremental(@Param("id") String id);

    /**
     * @param id 当前构建 @param lease 有效租约 @return 转交索引队列的行数
     */
    int stageIndex(@Param("id") String id, @Param("lease") String lease);

    /**
     * @param id 仅清理失败的暂存版本条目
     */
    void discardEntries(@Param("id") String id);

    /**
     * @param id 仅清理失败的暂存包引用
     */
    void discardMembers(@Param("id") String id);

    /**
     * @return vector扩展及投影表均存在为1，否则0；普通PG不执行后续向量SQL
     */
    int vectorAvailable();

    /**
     * @param release 已授权当前发布UUID
     * @param modelKey 部署固定模型和维度
     * @return 该版本模型是否存在完整发布向量，0表示须重建，不能当无命中
     */
    int indexed(@Param("release") String release, @Param("modelKey") String modelKey);

    /**
     * @param row 已插入的同发布条目
     * @param vector 经过维度/有限值校验的绑定字面量
     * @param modelKey 固定模型及维度标识；和READY/指针同事务
     */
    void embedding(
            @Param("row") KnowledgeEntryDO row,
            @Param("vector") String vector,
            @Param("modelKey") String modelKey);

    /**
     * @param release 当前授权固定激活版本
     * @param vector 已验证查询向量
     * @param modelKey 固定模型标识，禁止跨模型混用
     * @param kind 精确类别，空串不限
     * @param offset 起始行，条
     * @return 最多20条精确余弦排序，不读取证据列
     */
    List<KnowledgeEntryDO> semantic(
            @Param("release") String release,
            @Param("vector") String vector,
            @Param("modelKey") String modelKey,
            @Param("kind") String kind,
            @Param("offset") int offset);

    /**
     * @param tenant 当前企业
     * @param actor 当前成员
     * @param capability 固定知识阅读能力
     * @return 可读系统ID及知识库名称
     */
    List<com.code2knowledge.knowledge.domain.vo.KnowledgeSystemVO> systems(
            @Param("tenant") String tenant,
            @Param("actor") String actor,
            @Param("capability") String capability);

    /**
     * @param tenant 可信企业
     * @param kind 已验证主体类别
     * @param keyword 转义后名称关键词
     * @param offset 起始行，条
     * @return 20条有效主体摘要，不输出密码或权限全集
     */
    List<com.code2knowledge.knowledge.domain.vo.KnowledgeSubjectVO> subjects(
            @Param("tenant") String tenant,
            @Param("kind") String kind,
            @Param("keyword") String keyword,
            @Param("offset") int offset);

    /**
     * @param tenant 可信企业
     * @param id 已确认同企业集合
     * @param offset 起始行，条
     * @return 20条当前独立授权记录
     */
    List<com.code2knowledge.knowledge.domain.vo.KnowledgeGrantVO> grants(
            @Param("tenant") String tenant, @Param("id") String id, @Param("offset") int offset);

    /**
     * @param tenant 可信企业
     * @param actor 当前启用成员
     * @param systemId 可选系统，不改变授权
     * @param manage 是否具备集合管理动作，仅扩大元数据范围
     * @param keyword 转义后名称关键词
     * @param offset 起始行，条
     * @param capability 固定KNOWLEDGE
     * @return 20条权限过滤集合
     */
    List<KnowledgeCollectionVO> list(
            @Param("tenant") String tenant,
            @Param("actor") String actor,
            @Param("manage") boolean manage,
            @Param("keyword") String keyword,
            @Param("offset") int offset,
            @Param("capability") String capability,
            @Param("systemId") String systemId);

    /**
     * @param tenant 可信企业
     * @param actor 当前启用成员
     * @param systemId 可选系统，不改变授权
     * @param manage 是否可管理元数据
     * @param keyword 转义后关键词
     * @param capability 固定KNOWLEDGE
     * @return 与列表相同范围的总数
     */
    long count(
            @Param("tenant") String tenant,
            @Param("actor") String actor,
            @Param("manage") boolean manage,
            @Param("keyword") String keyword,
            @Param("capability") String capability,
            @Param("systemId") String systemId);

    /**
     * @param tenant 可信企业
     * @param id 集合UUID
     * @return 同企业集合元数据，无则null，不代替内容授权
     */
    KnowledgeCollectionVO collection(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @param tenant 可信企业
     * @param actor 当前启用成员
     * @param id 集合UUID
     * @param capability KNOWLEDGE或EVIDENCE
     * @return 1允许，0拒绝；每次查询重查当前主体
     */
    int allowed(
            @Param("tenant") String tenant,
            @Param("actor") String actor,
            @Param("id") String id,
            @Param("capability") String capability);

    /**
     * @param tenant 可信企业
     * @param id 新集合UUID
     * @param name 显式业务名称
     * @return 1创建，0同名冲突
     */
    int create(@Param("tenant") String tenant, @Param("id") String id, @Param("name") String name);

    /**
     * @param tenant 可信企业
     * @param input 已校验主体
     * @return 同企业有效主体为1，否则0
     */
    int subject(@Param("tenant") String tenant, @Param("input") KnowledgeGrantDTO input);

    /**
     * @param tenant 可信企业
     * @param id 集合UUID
     * @param input 精确授权定义；企业锁事务内幂等插入，不赋予角色动作
     */
    void grant(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("input") KnowledgeGrantDTO input);

    /**
     * @param tenant 可信企业
     * @param id 集合UUID
     * @param input 精确撤销定义；下一次请求立即重查
     */
    void revoke(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("input") KnowledgeGrantDTO input);

    /**
     * @param tenant 可信企业
     * @param id 集合UUID
     * @param revision 已确认版本
     * @return 1递增，0冲突；授权与版本同事务
     */
    int touch(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("revision") int revision);

    /**
     * @param row 已核确认审核和候选摘要的排队版本，插入与审计同事务
     */
    void publish(@Param("row") KnowledgeReleaseDO row);

    /**
     * @param tenant 可信企业
     * @param id 集合UUID
     * @return 最近100条发布元数据，无正文
     */
    List<KnowledgeReleaseDO> releases(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @param tenant 可信企业
     * @param id 集合UUID
     * @param candidate 候选UUID
     * @param review 确认审核UUID
     * @return 全历史精确幂等键，未发布为null，不受显示分页上限影响
     */
    KnowledgeReleaseDO existing(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("candidate") String candidate,
            @Param("review") String review);

    /**
     * @param tenant 可信企业UUID
     * @param candidate 已经验证可读取的候选UUID
     * @return 关联工单当前任务的发布状态；无关联或尚未发布为NONE，成功发布不因集合停止而回退
     */
    String workorderPublicationState(
            @Param("tenant") String tenant, @Param("candidate") String candidate);

    /**
     * @param tenant 可信企业
     * @param id 发布UUID
     * @return 同企业发布，无则null；不代替集合内容授权
     */
    KnowledgeReleaseDO release(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @return 最早待构建或过期记录，行锁SKIP LOCKED；短事务内设置租约，无记录为null
     */
    KnowledgeReleaseDO next();

    /**
     * @param id 已行锁发布UUID
     * @param lease 新随机租约，3分钟上限，崩溃后可重领
     */
    void claim(@Param("id") String id, @Param("lease") String lease);

    /**
     * @param id 已领取发布UUID
     * @param lease 当前租约
     * @return 1续租，0已过期或被接管；不允许旧持有者复活
     */
    int renew(@Param("id") String id, @Param("lease") String lease);

    /**
     * @param id 已领取发布UUID
     * @return 发布绑定不可变候选，无则null，仅后台使用
     */
    CandidateDO candidate(@Param("id") String id);

    /**
     * @param id 发布UUID
     * @param lease 当前租约
     * @return 1有效，0过期或接管
     */
    int leased(@Param("id") String id, @Param("lease") String lease);

    /**
     * @param tenant 发布企业
     * @param owner 发起者UUID
     * @param id 发布UUID
     * @return 当前发布动作、候选归属/来源资格和已确认摘要均有效为1，否则0
     */
    int eligible(
            @Param("tenant") String tenant, @Param("owner") String owner, @Param("id") String id);

    /**
     * @param id 失败发布UUID
     * @param revision 当前集合版本
     * @param actor 本次重试发起人，后续按其当前权限复核；经服务再次授权后重新排队，保留原候选摘要
     */
    void requeue(
            @Param("id") String id, @Param("revision") int revision, @Param("actor") String actor);

    /**
     * @param row 已校验剥离证据条目；全部条目与READY及指针同事务
     */
    void entry(@Param("row") KnowledgeEntryDO row);

    /**
     * @param id 发布UUID
     * @param lease 当前租约
     * @param state READY或FAILED
     * @param message 固定安全说明
     * @return 更新条数，0租约失效
     */
    int finish(
            @Param("id") String id,
            @Param("lease") String lease,
            @Param("state") String state,
            @Param("message") String message);

    /**
     * @param tenant 可信企业
     * @param id 集合UUID
     * @param release 同集合READY版本，停止为null
     * @param revision 期待版本
     * @return 1切换，0冲突；索引完成后原子生效
     */
    int activate(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("release") String release,
            @Param("revision") int revision);

    /**
     * @param release 已授权固定激活版本
     * @param id 精确知识ID
     * @return 最多20条显式关联映射，不包含证据或跨版本遍历
     */
    List<KnowledgeEntryDO> trace(@Param("release") String release, @Param("id") String id);

    /**
     * @param release 已授权固定版本
     * @param keyword 转义后关键词，空串不限
     * @param kind 精确类别，空串不限
     * @param offset 起始行，条
     * @return 20条业务正文，不读取证据列
     */
    List<KnowledgeEntryDO> entries(
            @Param("release") String release,
            @Param("keyword") String keyword,
            @Param("kind") String kind,
            @Param("offset") int offset);

    /**
     * @param release 已授权固定版本
     * @param key 版本内精确条目键
     * @param evidence 是否已核独立证据授权
     * @return 精确条目，未命中null；未授权时证据空串
     */
    KnowledgeEntryDO one(
            @Param("release") String release,
            @Param("key") String key,
            @Param("evidence") boolean evidence);

    /**
     * @param tenant 当前认证企业UUID，不可为空
     * @param id 已验证同企业目标UUID，不可为空
     * @param revision 用户确认的当前版本，单位修订次数，不可为负数
     * @return 逻辑删除条数，0表示已删除或版本冲突；由服务企业锁事务调用，不清除历史
     */
    int markDeleted(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("revision") int revision);

    /**
     * @param tenant 当前认证企业UUID
     * @param id 同企业目标UUID
     * @return 阻止删除的在途或引用记录数；在企业锁内检查，不返回其他对象详情
     */
    int deletionBlockers(@Param("tenant") String tenant, @Param("id") String id);
}
