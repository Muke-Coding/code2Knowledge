package com.code2knowledge.catalog.mapper;

import com.code2knowledge.catalog.domain.entity.SystemDO;
import com.code2knowledge.catalog.domain.vo.GrantVO;
import com.code2knowledge.catalog.domain.vo.SystemVO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 目录和读取授权持久化契约；事务由服务控制，企业过滤在每条SQL中实施，逻辑删除过滤当前目录，无恢复、事件或隐式内容授权。 */
@Mapper
public interface CatalogMapper {
    /**
     * @param tenantId 可信企业UUID，不为空
     * @param userId 当前身份UUID，不为空
     * @param admin 是否具有当前catalog.read.all动作，不能按角色名推断
     * @return 有资格列出的目录，不为空
     */
    List<SystemVO> list(
            @Param("tenantId") String tenantId,
            @Param("userId") String userId,
            @Param("admin") boolean admin);

    /**
     * @param tenantId 可信企业UUID，不为空
     * @param id 系统UUID，不为空
     * @param userId 当前身份UUID，不为空
     * @param admin 当前catalog.read.all动作判定，不是ADMIN身份判断
     * @return 授权目录，不存在或不可见为null
     */
    SystemVO find(
            @Param("tenantId") String tenantId,
            @Param("id") String id,
            @Param("userId") String userId,
            @Param("admin") boolean admin);

    /**
     * @param system 新系统元数据，不为空
     */
    void insert(@Param("system") SystemDO system);

    /**
     * 按租户和系统标识更新未删除的记录。
     *
     * @param system 待更新系统
     * @return 受影响行数
     */
    int updateMetadata(@Param("system") SystemDO system);

    /**
     * @param tenantId 可信企业UUID，不为空
     * @param systemId 系统UUID，不为空
     * @return 当前读取授权列表，不为空
     */
    List<GrantVO> grants(@Param("tenantId") String tenantId, @Param("systemId") String systemId);

    /**
     * @param tenantId 企业UUID，不为空
     * @param systemId 同企业系统UUID，不为空
     * @param memberId 同企业身份UUID，不为空
     * @return 插入数，重复授权为0
     */
    int grant(
            @Param("tenantId") String tenantId,
            @Param("systemId") String systemId,
            @Param("memberId") String memberId);

    /**
     * @param tenantId 企业UUID，不为空
     * @param systemId 同企业系统UUID，不为空
     * @param memberId 同企业身份UUID，不为空
     * @return 删除数，无既有授权为0
     */
    int revoke(
            @Param("tenantId") String tenantId,
            @Param("systemId") String systemId,
            @Param("memberId") String memberId);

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
}
