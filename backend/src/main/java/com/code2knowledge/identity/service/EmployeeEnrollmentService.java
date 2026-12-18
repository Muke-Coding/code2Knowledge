package com.code2knowledge.identity.service;

import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 单企业首次登录开通，目录认证已在事务外完成，不推断组织或额外授权。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class EmployeeEnrollmentService {
    /** 身份与审计持久化。 */
    private final IdentityMapper mapper;

    /** 企业写锁和角色分配。 */
    private final AuthorizationMapper authorization;

    /**
     * 企业锁内复查并原子创建，重复登录不得恢复管理员已撤销的角色。
     *
     * @param uid 仅由认证提供者传入已完成目录验证的工号
     * @return 新成员或并发已开通的同一员工，冲突、删除或停用返回null
     * @throws ApiException 企业或内置角色异常时回滚并拒绝登录
     */
    @Transactional
    public AccountDO enroll(String uid) {
        AccountDO admin = mapper.findByUsername("admin");
        if (admin == null
                || !"ADMIN".equals(admin.getRole())
                || authorization.lockTenant(admin.getTenantId()) == null)
            throw new ApiException(503, "ENROLLMENT_UNAVAILABLE", "企业身份配置异常，请联系管理员");
        String tenant = admin.getTenantId();
        AccountDO existing = mapper.login(uid);
        if (existing != null)
            return existing.isEnabled()
                            && tenant.equals(existing.getTenantId())
                            && uid.equals(existing.getLdapUid())
                    ? existing
                    : null;
        if (mapper.occupied(uid, "")) return null;
        String operator = mapper.operatorRole(tenant);
        if (operator == null)
            throw new ApiException(503, "ENROLLMENT_UNAVAILABLE", "操作员角色未配置，请联系管理员");
        AccountDO account = new AccountDO();
        account.setId(UUID.randomUUID().toString());
        account.setTenantId(tenant);
        account.setUsername(uid);
        account.setDisplayName(uid);
        account.setLdapUid(uid);
        account.setPasswordHash("!");
        account.setEnabled(true);
        account.setRole("MEMBER");
        mapper.insertAccount(account);
        authorization.addMemberRole(tenant, account.getId(), operator);
        mapper.audit(tenant, account.getId(), "member.ldap_enrolled_operator", account.getId());
        return mapper.findById(account.getId());
    }
}
