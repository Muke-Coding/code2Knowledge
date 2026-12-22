package com.code2knowledge.runtime.mapper;

import com.code2knowledge.runtime.domain.entity.DeviceDO;
import com.code2knowledge.runtime.domain.entity.PairingDO;
import com.code2knowledge.runtime.domain.vo.DeviceVO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 私有设备持久化入口；SQL在XML，服务持有事务。配对、心跳、撤销和软删除按行锁串行；删除不恢复、不物理清理历史引用，不投递任务事件。 */
@Mapper
public interface RuntimeMapper {
    /**
     * @param pairing 新配对，摘要不为空
     * @param expiresAt UTC时间戳字符串，5分钟有效
     */
    void insertPairing(@Param("pairing") PairingDO pairing, @Param("expiresAt") String expiresAt);

    /**
     * @param tenantId 当前企业UUID，不为空
     * @param ownerId 当前所有者UUID，不为空
     */
    void invalidatePairings(@Param("tenantId") String tenantId, @Param("ownerId") String ownerId);

    /**
     * @param hash 配对摘要，不为空
     * @return 有效配对，行锁持有到事务结束；不存在为null
     */
    PairingDO lockPairing(@Param("hash") String hash);

    /**
     * @param id 当前配对UUID，不为空
     * @return 消费条数，0表示已被消费
     */
    int consume(@Param("id") String id);

    /**
     * @param device 新设备，不为空
     * @param expiresAt UTC时间戳字符串，30天有效
     */
    void insertDevice(@Param("device") DeviceDO device, @Param("expiresAt") String expiresAt);

    /**
     * @param hash 专用设备凭证摘要，不为空
     * @return 有效设备并持行锁；撤销、过期或所有者版本失效为null
     */
    DeviceDO lockCredential(@Param("hash") String hash);

    /**
     * @param id 已认证设备UUID，不为空
     */
    void heartbeat(@Param("id") String id);

    /**
     * @param id 已认证设备 @param build 自报构建摘要 @param builtAt 已校验数字时间戳；仅更新本设备构建身份
     */
    void build(
            @Param("id") String id, @Param("build") String build, @Param("builtAt") String builtAt);

    /**
     * @param tenantId 可信企业UUID，不为空
     * @param ownerId 当前身份UUID，不为空
     * @return 私有设备列表，不含摘要，空列表表示无设备
     */
    List<DeviceVO> list(@Param("tenantId") String tenantId, @Param("ownerId") String ownerId);

    /**
     * @param tenantId 企业UUID，不为空
     * @param ownerId 当前身份UUID，不为空
     * @param id 目标设备UUID，不为空
     * @return 所有者设备，行锁；无权或不存在为null
     */
    DeviceDO lockOwned(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("id") String id);

    /**
     * @param tenantId 当前企业UUID
     * @param ownerId 当前管理者UUID
     * @param id 设备UUID
     * @return 本人或管理员可撤销设备，不返回令牌摘要，不授权执行；不存在为null
     */
    DeviceDO lockManaged(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("id") String id);

    /**
     * @param id 已由所有权校验的设备UUID，不为空
     * @return 本次变更数，已撤销为0
     */
    int revoke(@Param("id") String id);

    /**
     * 锁定本人登记，包含已软删除记录，仅供幂等删除；不能用于新任务或设备认证。
     *
     * @param tenantId 当前可信企业UUID，不为空
     * @param ownerId 当前会话所有者UUID，不为空
     * @param id 设备UUID，不为空
     * @return 持锁的本人登记；不存在或非本人为null
     */
    DeviceDO lockOwnedRecord(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("id") String id);

    /**
     * 原子标记删除及撤销，历史引用保留；服务须先锁定本人登记，不支持恢复。
     *
     * @param id 已校验并持锁的本人设备UUID，不为空
     * @return 本次变更条数；重复删除为0，不应重复记录审计
     */
    int markDeleted(@Param("id") String id);

    /**
     * @param hash 配对码摘要，不为空
     * @return 有效配对快照，未锁；不存在为null
     */
    PairingDO findPairing(@Param("hash") String hash);

    /**
     * @param hash 设备凭证摘要，不为空
     * @return 有效设备快照，未锁；不存在为null
     */
    DeviceDO findCredential(@Param("hash") String hash);

    /**
     * @param id 已认证且持锁设备UUID
     * @param agents 服务验证后的固定清单JSON，不含任意正文；同设备覆盖快照，无事件投递
     */
    void inventory(@Param("id") String id, @Param("agents") String agents);

    /**
     * @param tenantId 当前企业UUID
     * @param ownerId 当前设备所有者UUID
     * @param id 本人设备UUID
     * @return 探测快照；不存在或删除返回null，不越过所有权
     */
    com.code2knowledge.runtime.domain.vo.AgentInventoryVO agentInventory(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("id") String id);

    /**
     * @param id 本次已消费且持锁配对UUID
     * @param deviceId 同事务已创建设备UUID；只记录首次兑换，不重放凭证
     */
    void linkPairingDevice(@Param("id") String id, @Param("deviceId") String deviceId);

    /**
     * @param tenantId 当前企业UUID
     * @param ownerId 本人UUID
     * @param id 配对UUID
     * @return 本次兑换事实；不存在或非本人为null，无锁无副作用
     */
    com.code2knowledge.runtime.domain.vo.PairingStatusVO pairingStatus(
            @Param("tenantId") String tenantId,
            @Param("ownerId") String ownerId,
            @Param("id") String id);
}
