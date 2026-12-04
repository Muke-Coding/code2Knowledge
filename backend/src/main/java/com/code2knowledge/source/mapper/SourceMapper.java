package com.code2knowledge.source.mapper;

import com.code2knowledge.catalog.domain.vo.SystemVO;
import com.code2knowledge.source.domain.entity.SourceDO;
import com.code2knowledge.source.domain.vo.SourceVO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 来源持久化契约；服务写事务先锁企业，来源变更/版本/关联/审计同事务，逻辑删除保留历史，无物理清理、恢复或事件投递。 */
@Mapper
public interface SourceMapper {
    /**
     * @param tenant 可信企业
     * @param kind 已验证类型
     * @param locator 规范无凭证定位
     * @return 相同定位来源内部记录，无则null；仅批量登记事务调用
     */
    SourceDO natural(
            @Param("tenant") String tenant,
            @Param("kind") String kind,
            @Param("locator") String locator);

    /**
     * @param systemId 可选系统UUID；空串不限定，列表与计数共用关联条件
     * @param tenantId 可信企业
     * @param userId 当前主体
     * @param manage 当前source.read.all
     * @param analyze 当前source.analyze
     * @param keyword 名称关键词，可空串
     * @param offset 已校验分页偏移
     * @param size 固定页大小
     * @return SQL先过滤的当前页，不返回隐藏来源
     */
    List<SourceVO> list(
            @Param("tenantId") String tenantId,
            @Param("userId") String userId,
            @Param("manage") boolean manage,
            @Param("analyze") boolean analyze,
            @Param("keyword") String keyword,
            @Param("offset") int offset,
            @Param("size") int size,
            @Param("systemId") String systemId);

    /**
     * @param systemId 可选系统UUID；空串不限定，列表与计数共用关联条件
     * @param tenantId 可信企业
     * @param userId 当前主体
     * @param manage 当前source.read.all
     * @param analyze 当前source.analyze
     * @param keyword 名称关键词，可空串
     * @return 同一授权条件下可见总数
     */
    int count(
            @Param("tenantId") String tenantId,
            @Param("userId") String userId,
            @Param("manage") boolean manage,
            @Param("analyze") boolean analyze,
            @Param("keyword") String keyword,
            @Param("systemId") String systemId);

    /**
     * @param tenantId 可信企业
     * @param id 来源UUID
     * @param userId 当前主体
     * @param manage 是否允许管理元数据
     * @param analyze 当前分析动作资格
     * @return 可见来源，不存在或无范围为null
     */
    SourceVO visible(
            @Param("tenantId") String tenantId,
            @Param("id") String id,
            @Param("userId") String userId,
            @Param("manage") boolean manage,
            @Param("analyze") boolean analyze);

    /**
     * @param tenantId 可信企业
     * @param id 来源UUID
     * @return 归属来源，不存在为null；调用方必须先校验管理动作
     */
    SourceDO owned(@Param("tenantId") String tenantId, @Param("id") String id);

    /**
     * @param source 已验证来源，不含凭证或正文
     */
    void insert(@Param("source") SourceDO source);

    /**
     * @param source 期望版本及完整配置
     * @return 更新条数，0表示并发冲突
     */
    int update(@Param("source") SourceDO source);

    /**
     * @param tenantId 可信企业
     * @param id 来源UUID
     * @return 关联系统摘要，只有source.create或source.update可调用
     */
    List<SystemVO> bindings(@Param("tenantId") String tenantId, @Param("id") String id);

    /**
     * @param tenantId 可信企业
     * @param id 来源UUID
     */
    void clearBindings(@Param("tenantId") String tenantId, @Param("id") String id);

    /**
     * @param tenantId 可信企业
     * @param id 来源UUID
     * @param systemId 同企业系统UUID
     */
    void bind(
            @Param("tenantId") String tenantId,
            @Param("id") String id,
            @Param("systemId") String systemId);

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
