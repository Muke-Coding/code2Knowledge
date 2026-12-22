package com.code2knowledge.identity.mapper;

import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.domain.entity.TenantDO;
import com.code2knowledge.identity.domain.vo.MemberVO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 身份持久化契约；SQL仅在XML；调用方服务拥有事务，写操作与审计同事务提交，逻辑删除过滤当前身份，保留历史；无恢复与事件投递。 */
@Mapper
public interface IdentityMapper {
    /**
     * @param tenantId 受信任的引导企业标识 @return 企业内置操作员角色标识，缺失为null
     */
    String operatorRole(@Param("tenantId") String tenantId);

    /**
     * @param login 工号或未绑定的本地登录名 @return 可认证账户，不存在为null
     */
    AccountDO login(@Param("login") String login);

    /**
     * @param login 拟用登录名 @param id 排除本人，新建时为空字符串 @return 与历史账户冲突时为真
     */
    boolean occupied(@Param("login") String login, @Param("id") String id);

    /**
     * @param id 已锁定普通账户 @param uid 首次绑定工号 @return 成功更新一行，否则为零
     */
    int bind(@Param("id") String id, @Param("uid") String uid);

    /**
     * @param username 部署内登录名，不为空
     * @return 对应账户，不存在为null
     */
    AccountDO findByUsername(@Param("username") String username);

    /**
     * @param id 身份UUID，不为空
     * @return 对应账户，不存在为null
     */
    AccountDO findById(@Param("id") String id);

    /**
     * @param id 企业UUID，不为空
     * @return 企业，不存在为null
     */
    TenantDO findTenant(@Param("id") String id);

    /**
     * @return 已有企业数量，不为空
     */
    int countTenants();

    /**
     * @param tenant 新企业，不为空
     */
    void insertTenant(@Param("tenant") TenantDO tenant);

    /**
     * @param account 新账户，不为空；唯一冲突由数据库拒绝
     */
    void insertAccount(@Param("account") AccountDO account);

    /**
     * @param tenantId 可信企业UUID，不为空
     * @return 企业成员，空列表表示无人
     */
    List<MemberVO> listMembers(@Param("tenantId") String tenantId);

    /**
     * @param tenantId 可信企业UUID，不为空
     * @param id 普通成员UUID，不为空
     * @param enabled 是否启用
     * @return 更新条数，0表示非同企业普通成员
     */
    int setEnabled(
            @Param("tenantId") String tenantId,
            @Param("id") String id,
            @Param("enabled") boolean enabled);

    /**
     * @param tenantId 企业UUID，不为空
     * @param actorId 操作者UUID，不为空
     * @param event 事件类型，不含凭证
     * @param targetId 目标UUID，不为空
     */
    void audit(
            @Param("tenantId") String tenantId,
            @Param("actorId") String actorId,
            @Param("event") String event,
            @Param("targetId") String targetId);

    /**
     * @param tenantId 企业UUID，不为空
     * @param actorId 具有对应资源管理动作的操作者UUID，不为空
     * @param event 授予或撤销事件，不为空
     * @param systemId 目录或来源资源UUID，不为空；事件类型区分领域
     * @param memberId 被授权成员UUID，不为空
     */
    void auditPermission(
            @Param("tenantId") String tenantId,
            @Param("actorId") String actorId,
            @Param("event") String event,
            @Param("systemId") String systemId,
            @Param("memberId") String memberId);

    /**
     * @param id 已知账户UUID，不为空
     * @return 当前账户并持行锁到事务结束，不存在为null
     */
    AccountDO lockById(@Param("id") String id);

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
     * @param id 刚被删除的成员UUID；与墓碑写入同事务清理当前分配，审计与历史主体不删除
     */
    void clearDeletedRoles(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @param tenant 企业UUID @return 当前企业内置管理员角色ID，缺失时null
     */
    String administratorRole(@Param("tenant") String tenant);

    /**
     * @param tenant 企业UUID @return 是否已完成LDAP单登录首位管理员认领
     */
    boolean ldapBootstrapClaimed(@Param("tenant") String tenant);

    /**
     * @param tenant 已持企业锁的企业UUID @param member 已验证LDAP成员UUID；唯一约束阻止重复认领
     */
    void claimLdapAdministrator(@Param("tenant") String tenant, @Param("member") String member);
}
