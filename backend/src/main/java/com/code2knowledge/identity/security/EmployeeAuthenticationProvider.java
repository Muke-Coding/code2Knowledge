package com.code2knowledge.identity.security;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.EmployeeEnrollmentService;
import com.code2knowledge.identity.service.EnterpriseDirectory;
import org.springframework.context.annotation.Profile;
import org.springframework.security.authentication.*;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/** 表单登录唯一认证入口，平台先确定账户，企业认证失败绝不降级。 */
@Component
@Profile("platform")
@lombok.RequiredArgsConstructor
public class EmployeeAuthenticationProvider implements AuthenticationProvider {
    /** 仅查询非删除账户。 */
    private final IdentityMapper mapper;

    /** 本地密码摘要验证。 */
    private final PasswordEncoder passwords;

    /** 企业认证与解锁共用限流。 */
    private final EnterpriseDirectory directory;

    /** 仅在未登记工号首次通过企业认证时调用。 */
    private final EmployeeEnrollmentService enrollment;

    /**
     * @param type 认证请求类型 @return 仅处理表单登录
     */
    @Override
    public boolean supports(Class<?> type) {
        return UsernamePasswordAuthenticationToken.class.isAssignableFrom(type);
    }

    /**
     * @param request 本次表单身份和凭据 @return 平台原身份快照，不携带明文 @throws BadCredentialsException
     *     账号无效或密码错误 @throws AuthenticationServiceException 目录异常或限流
     */
    @Override
    public Authentication authenticate(Authentication request) {
        var account = mapper.login(request.getName());
        Object method = request.getDetails();
        if (!"legacy".equals(method)
                && !(account != null && account.getLdapUid() == null ? "local" : "ldap")
                        .equals(method)) throw new BadCredentialsException("登录失败");
        String raw = (String) request.getCredentials();
        try {
            String uid = request.getName();
            if (account == null
                    && uid.matches("[0-9]{3,32}")
                    && !mapper.occupied(uid, "")
                    && directory.verify(uid, raw)) {
                account = enrollment.enroll(uid);
                if (account != null) {
                    LocalPrincipal principal = new LocalPrincipal(account);
                    return UsernamePasswordAuthenticationToken.authenticated(
                            principal, null, principal.getAuthorities());
                }
            }
            if (account != null
                    && account.isEnabled()
                    && raw != null
                    && (account.getLdapUid() != null
                            ? directory.verify(account.getLdapUid(), raw)
                            : raw.matches("[\\x21-\\x7e]{16,72}")
                                    && passwords.matches(raw, account.getPasswordHash()))) {
                var principal = new LocalPrincipal(account);
                return UsernamePasswordAuthenticationToken.authenticated(
                        principal, null, principal.getAuthorities());
            }
        } catch (ApiException ex) {
            throw new AuthenticationServiceException(ex.getMessage(), ex);
        }
        throw new BadCredentialsException("登录失败");
    }
}
