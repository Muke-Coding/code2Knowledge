package com.code2knowledge.incremental.mapper;

import com.code2knowledge.incremental.domain.entity.IncrementalDO;
import org.apache.ibatis.annotations.*;

/** 企业锁下保存版本关联，所有外部标识在服务层核对归属。 */
@Mapper
public interface IncrementalMapper {
    /**
     * @param id 操作幂等键
     * @return 原始请求或空
     */
    IncrementalDO request(@Param("id") String id);

    /**
     * @param id 内部任务标识
     * @return 固定更新上下文，全量为空
     */
    IncrementalDO task(@Param("id") String id);

    /**
     * @param id 服务端新建工单
     * @return 已关联的增量草稿或空
     */
    IncrementalDO draft(@Param("id") String id);

    /**
     * @param id 已校验草稿
     * @param task 首次提交的任务
     * @return 绑定数
     */
    int bind(@Param("id") String id, @Param("task") String task);

    /**
     * @param tenant 企业
     * @param origin 原始发布
     * @param targets 检查提交集合
     * @return 共用变化仓库的其他系统知识库，调用方逐项授权后才可展示
     */
    java.util.List<String> related(
            @Param("tenant") String tenant,
            @Param("origin") String origin,
            @Param("targets") String targets);

    /**
     * @param tenant 企业
     * @param owner 发起人
     * @param pack 知识包
     * @param origin 原始发布
     * @return 正在执行的更新或本人最近检查
     */
    IncrementalDO latest(
            @Param("tenant") String tenant,
            @Param("owner") String owner,
            @Param("pack") String pack,
            @Param("origin") String origin);

    /**
     * @param device 已认证设备
     * @param owner 所有者
     * @return 加锁待检查请求，可为空
     */
    IncrementalDO pending(@Param("device") String device, @Param("owner") String owner);

    /**
     * @param row 已锁定的检查请求，续派更换租约
     */
    void lease(IncrementalDO row);

    /**
     * @param row 通过设备身份和租约校验的结果
     */
    void finish(IncrementalDO row);

    /**
     * @param row 当前操作，与正式任务同事务
     */
    void insert(IncrementalDO row);
}
