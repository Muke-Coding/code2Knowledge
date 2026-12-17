package com.code2knowledge.knowledge.mapper;

import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 系统知识归属持久化；所有写入由企业锁事务串行化，SQL保持在XML。 */
@Mapper
public interface SystemKnowledgeMapper {
    /**
     * @param tenant 企业 @param system 系统 @return 未删除系统存在为1
     */
    int systemExists(@Param("tenant") String tenant, @Param("system") String system);

    /**
     * @param tenant 企业 @param system 系统 @return 该系统知识元数据，不存在为null
     */
    KnowledgeCollectionVO bySystem(@Param("tenant") String tenant, @Param("system") String system);

    /**
     * @param tenant 企业 @param system 系统 @param id 新容器UUID @return 创建数；重复系统不插入
     */
    int provision(
            @Param("tenant") String tenant, @Param("system") String system, @Param("id") String id);

    /**
     * @param tenant 企业 @param system 系统 @param source 仓库 @return 当前有效仓库属于该系统为1
     */
    int containsSource(
            @Param("tenant") String tenant,
            @Param("system") String system,
            @Param("source") String source);

    /**
     * @param tenant 企业 @param candidate 候选 @return 工单或导入固定的目标系统；历史不明确为null
     */
    String candidateSystem(@Param("tenant") String tenant, @Param("candidate") String candidate);

    /**
     * @param tenant 企业 @param candidate 候选 @param system 系统 @return 显式固定的候选归属，不能变更既有归属
     */
    int assignCandidate(
            @Param("tenant") String tenant,
            @Param("candidate") String candidate,
            @Param("system") String system);

    /**
     * @param tenant 企业 @param system 系统 @return 该系统容器引用数量，非零禁止替换旧数据
     */
    int bindingBlockers(@Param("tenant") String tenant, @Param("system") String system);

    /**
     * @param tenant 企业 @param system 系统 @return 清退无引用的空容器数量，不擦除旧发布
     */
    int retirePlaceholder(@Param("tenant") String tenant, @Param("system") String system);

    /**
     * @param tenant 企业 @param system 系统 @param id 旧集合 @param revision 控制版本 @return 仅未归属容器可关联
     */
    int bind(
            @Param("tenant") String tenant,
            @Param("system") String system,
            @Param("id") String id,
            @Param("revision") int revision);

    /**
     * @param tenant 企业 @param system 系统 @return 同步系统名称的容器数量
     */
    int rename(@Param("tenant") String tenant, @Param("system") String system);
}
