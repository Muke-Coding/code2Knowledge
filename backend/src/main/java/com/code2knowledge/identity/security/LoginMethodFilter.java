package com.code2knowledge.identity.security;

import com.code2knowledge.common.response.ErrorVO;
import com.code2knowledge.identity.service.LoginMethodsService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/** 仅浏览器安全链检查登录方式；设备令牌与后台任务代理不受浏览器登录开关影响。 */
@RequiredArgsConstructor
public class LoginMethodFilter extends OncePerRequestFilter {
    private final LoginMethodsService methods;
    private final ObjectMapper json;

    /**
     * @param request 浏览器请求 @param response 关闭方式旧会话返回401 @param chain 后续安全链 @throws ServletException
     *     链失败 @throws IOException 响应失败
     */
    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (!Set.of(
                                "/api/v1/auth/methods",
                                "/api/v1/auth/csrf",
                                "/api/v1/auth/login",
                                "/api/v1/auth/logout",
                                "/actuator/health")
                        .contains(path)
                && auth != null
                && auth.getPrincipal() instanceof LocalPrincipal) {
            LocalPrincipal principal = (LocalPrincipal) auth.getPrincipal();
            if (!methods.available().get(principal.getLdapUid() == null ? "local" : "ldap")) {
                SecurityContextHolder.clearContext();
                if (request.getSession(false) != null) request.getSession(false).invalidate();
                response.setStatus(401);
                response.setContentType("application/json;charset=UTF-8");
                json.writeValue(
                        response.getWriter(),
                        new ErrorVO("LOGIN_METHOD_DISABLED", "此登录方式已关闭，请使用已启用的登录方式"));
                return;
            }
        }
        chain.doFilter(request, response);
    }
}
