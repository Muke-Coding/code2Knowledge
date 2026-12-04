package com.code2knowledge.candidate.mapper;

import com.code2knowledge.candidate.domain.dto.CandidateSourceDTO;
import com.code2knowledge.candidate.domain.entity.CandidateDO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 私有候选持久化；SQL仅XML，事务由服务控制；授权写入先锁企业，不提供软删除、审核或事件投递。 */
@Mapper
public interface CandidateMapper {
    /**
     * @param tenant 企业UUID
     * @param owner 当前读者UUID；幂等请求查询时为导入者UUID
     * @param id 候选UUID
     * @return 本人或全资源动作允许的本企业候选，不存在或无权为null
     */
    CandidateDO get(
            @Param("tenant") String tenant, @Param("owner") String owner, @Param("id") String id);

    /**
     * @param tenant 企业UUID
     * @param owner 当前读者UUID；幂等请求查询时为导入者UUID
     * @param request 幂等UUID
     * @return 同请求历史结果，无则null
     */
    CandidateDO request(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("request") String request);

    /**
     * @param systemId 可选系统UUID；空串不限定，列表与计数共用关联条件
     * @param tenant 企业UUID
     * @param owner 当前读者UUID；幂等请求查询时为导入者UUID
     * @param offset 起始记录
     * @param keyword 已规范化的大小写不敏感字面包含词；空串匹配全部，非null
     * @return 来源仍有效的本人分页；全资源动作包含本企业历史候选
     */
    List<CandidateDO> list(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("offset") int offset,
            @Param("keyword") String keyword,
            @Param("systemId") String systemId);

    /**
     * @param systemId 可选系统UUID；空串不限定，列表与计数共用关联条件
     * @param tenant 企业UUID
     * @param owner 当前读者UUID；幂等请求查询时为导入者UUID
     * @param keyword 已规范化的大小写不敏感字面包含词；空串匹配全部，非null
     * @return 与列表使用相同权限范围的候选数量
     */
    int count(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("keyword") String keyword,
            @Param("systemId") String systemId);

    /**
     * @param id 新成果UUID
     * @param tenant 可信企业UUID；与成果来源同事务固定全部系统归属，不授予权限
     */
    void snapshotSystems(@Param("id") String id, @Param("tenant") String tenant);

    /**
     * @param value 不可变候选元数据
     */
    void insert(@Param("value") CandidateDO value);

    /**
     * @param id 候选UUID
     * @param tenant 企业UUID
     * @param source 明确来源与版本映射
     */
    void source(
            @Param("id") String id,
            @Param("tenant") String tenant,
            @Param("source") CandidateSourceDTO source);

    /**
     * @param id 本人候选UUID
     * @return 全部原始来源绑定，不自动改为最新版本
     */
    List<CandidateSourceDTO> sources(@Param("id") String id);

    /**
     * @param tenant 当前认证企业UUID，不可为空
     * @param id 已验证同企业目标UUID，不可为空
     * @return 逻辑删除条数，0表示已删除或版本冲突；由服务企业锁事务调用，不清除历史
     */
    int markDeleted(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @param tenant 当前认证企业UUID
     * @param id 同企业目标UUID
     * @return 阻止删除的在途或引用记录数；在企业锁内检查，不返回其他对象详情
     */
    int deletionBlockers(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @param tenant 当前企业UUID
     * @param owner 导入设备所有者UUID
     * @param request 幂等请求UUID
     * @return 已逻辑删除的同请求候选数，阻止重传复活，不返回原包
     */
    int deletedRequest(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("request") String request);
}
