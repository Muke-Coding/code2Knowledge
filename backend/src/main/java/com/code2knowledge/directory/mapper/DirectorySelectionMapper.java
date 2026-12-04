package com.code2knowledge.directory.mapper;

import com.code2knowledge.directory.domain.entity.DirectorySelectionDO;
import com.code2knowledge.directory.domain.vo.DirectorySelectionLeaseVO;
import com.code2knowledge.directory.domain.vo.DirectorySelectionVO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 设备目录选择持久化入口；SQL在XML，服务持有事务并在设备行锁后领取或完成。 */
@Mapper
public interface DirectorySelectionMapper {
    /**
     * @param selection 新请求，不含本机路径
     * @param expiresAt UTC到期时间
     */
    void insert(
            @Param("selection") DirectorySelectionDO selection,
            @Param("expiresAt") String expiresAt);

    /**
     * @param tenantId 当前企业
     * @param ownerId 当前所有者
     * @param deviceId 本人设备
     * @param sourceId 资料类型来源
     * @return 原待领取请求取消数
     */
    int cancelPending(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("deviceId") String deviceId,
            @Param("sourceId") String sourceId);

    /**
     * @param tenantId 当前企业
     * @param ownerId 当前所有者
     * @param id 请求UUID
     * @return 本人请求；不存在或非本人为null
     */
    DirectorySelectionVO owned(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("id") String id);

    /**
     * @param deviceId 已认证设备UUID
     */
    void expire(@Param("deviceId") String deviceId);

    /**
     * @param deviceId 已认证设备UUID
     * @return 最早待领取请求并持行锁；无请求为null
     */
    DirectorySelectionLeaseVO candidate(@Param("deviceId") String deviceId);

    /**
     * @param id 已锁定请求UUID
     * @return 状态变更条数；并发领取为0
     */
    int claim(@Param("id") String id);

    /**
     * @param id 已锁定的本人设备请求
     * @param deviceId 设备UUID
     * @return 请求事实；状态或设备不符为null
     */
    DirectorySelectionDO lockClaimed(@Param("id") String id, @Param("deviceId") String deviceId);

    /**
     * @param tenantId 当前企业
     * @param ownerId 当前所有者
     * @param deviceId 目标设备
     * @param sourceId 资料来源
     * @param revision 当前来源版本
     * @param id 工单引用的选择UUID
     * @return 仍有效的完成事实条数，最多1
     */
    int completed(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("deviceId") String deviceId,
            @Param("sourceId") String sourceId,
            @Param("revision") int revision,
            @Param("id") String id);

    /**
     * @param id 请求UUID
     * @param deviceId 已认证设备UUID
     * @return 本设备请求完成状态；不存在为null
     */
    DirectorySelectionVO deviceView(@Param("id") String id, @Param("deviceId") String deviceId);

    /**
     * @param id 已锁定的领取请求
     * @param state COMPLETED、CANCELLED或FAILED
     * @param fileCount 0至128
     * @param message 固定安全说明
     * @return 变更条数
     */
    int finish(
            @Param("id") String id,
            @Param("state") String state,
            @Param("fileCount") int fileCount,
            @Param("message") String message);
}
