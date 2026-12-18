package com.code2knowledge.workorder.mapper;

import com.code2knowledge.workorder.domain.entity.WorkorderDO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 工单SQL边界；调用方在企业锁短事务中授权，写入和执行引用原子提交，无对象IO或事件投递。 */
@Mapper
public interface WorkorderMapper {
    /**
     * @param tenant 可信企业UUID
     * @param owner 当前所有者UUID
     * @param candidates 当前主体是否具有查看候选与分析动作，具体仓库授权另查
     * @param id 工单UUID
     * @return 本人记录，不可见为null
     */
    WorkorderDO get(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("candidates") boolean candidates,
            @Param("id") String id);

    /**
     * @param tenant 可信企业UUID
     * @param owner 当前所有者UUID
     * @param candidates 当前主体是否具有查看候选与分析动作，具体仓库授权另查
     * @param systemId 所属系统UUID，空串不限
     * @param state 当前可见阶段，空串不限
     * @param creator 本人姓名或登录名关键词，空串不限
     * @param keyword 转义后ILIKE关键词，空串不限
     * @param offset 起始行，单位条
     * @return 最近更新优先的20条本人记录
     */
    List<WorkorderDO> list(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("candidates") boolean candidates,
            @Param("systemId") String systemId,
            @Param("state") String state,
            @Param("creator") String creator,
            @Param("keyword") String keyword,
            @Param("offset") int offset);

    /**
     * @param tenant 可信企业UUID
     * @param owner 当前所有者UUID
     * @param candidates 当前主体是否具有查看候选与分析动作，具体仓库授权另查
     * @param systemId 所属系统UUID，空串不限
     * @param state 当前可见阶段，空串不限
     * @param creator 本人姓名或登录名关键词，空串不限
     * @param keyword 转义后ILIKE关键词
     * @return 过滤后总数，单位条
     */
    long count(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("candidates") boolean candidates,
            @Param("systemId") String systemId,
            @Param("state") String state,
            @Param("creator") String creator,
            @Param("keyword") String keyword);

    /**
     * @param row 当前已授权的新工单；重复UUID由数据库拒绝，与执行关联同事务
     * @return 1表示创建成功，0表示UUID已存在且未覆盖
     */
    int insert(@Param("row") WorkorderDO row);

    /**
     * @param row 当前所有者的新定义及旧控制版本
     * @return 条数；0表示版本冲突，不覆盖其他保存
     */
    int update(@Param("row") WorkorderDO row);

    /**
     * @param id 已核所有者的工单UUID
     * @param task 现有逆向服务创建的任务UUID
     * @param revision 执行前定义版本；关联与任务同事务
     */
    void execution(
            @Param("id") String id, @Param("task") String task, @Param("revision") int revision);

    /**
     * @param id 已核所有者工单UUID
     * @param task 已关联任务UUID；与execution同事务更新当前指针
     */
    void activate(@Param("id") String id, @Param("task") String task);

    /**
     * @param id 已核所有者工单UUID
     * @return 顺序稳定的执行UUID，未执行为空列表
     */
    List<String> executions(@Param("id") String id);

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
