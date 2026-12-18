package com.code2knowledge.identity.service;

import com.code2knowledge.common.exception.ApiException;
import java.util.*;
import javax.naming.*;
import javax.naming.directory.InitialDirContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 企业目录仅负责员工密码验证，不查询部门、同步角色或缓存凭据。 */
@Service
@Profile("platform")
public class EnterpriseDirectory {
    /** 受部署配置控制，不从登录请求接收地址。 */
    @Value("${C2K_LDAP_URL:}")
    private String url;

    /** 部署指定的员工目录后缀，不使用任何企业的默认目录。 */
    @Value("${C2K_LDAP_BASE_DN:}")
    private String baseDn;

    /** 内网明文绑定必须由部署显式允许。 */
    @Value("${C2K_LDAP_ALLOW_PLAINTEXT:false}")
    private boolean plaintext;

    /** 单进程按工号保留一分钟内的失败和在途尝试。 */
    private final Map<String, List<Long>> attempts = new HashMap<>();

    /**
     * @throws ApiException 地址无效或明文未获允许时拒绝切换
     */
    public void requireConfigured() {
        if (baseDn.isBlank()
                || !url.matches("ldaps?://[a-zA-Z0-9.-]+:[0-9]{1,5}")
                || (!plaintext && url.startsWith("ldap:")))
            throw new ApiException(503, "LDAP_UNAVAILABLE", "企业认证未配置或连接方式未启用");
    }

    /**
     * @param uid 已绑定的员工工号 @param password 本次请求原始密码 @return 目录明确验证成功才返回真 @throws ApiException
     *     限流或目录异常，不回显内部错误
     */
    public boolean verify(String uid, String password) {
        requireConfigured();
        if (password == null || password.isBlank() || !uid.matches("[0-9]{3,32}")) return false;
        long now = System.nanoTime();
        synchronized (attempts) {
            attempts.values()
                    .removeIf(
                            times -> {
                                times.removeIf(t -> now - t >= 60000000000L);
                                return times.isEmpty();
                            });
            List<Long> times = attempts.computeIfAbsent(uid, k -> new ArrayList<>());
            if (times.size() >= 5) throw new ApiException(429, "LDAP_LIMIT", "企业认证尝试过多，请稍后重试");
            times.add(now);
        }
        Hashtable<String, String> env = new Hashtable<>();
        env.put(Context.INITIAL_CONTEXT_FACTORY, "com.sun.jndi.ldap.LdapCtxFactory");
        env.put(Context.PROVIDER_URL, url);
        env.put(Context.SECURITY_AUTHENTICATION, "simple");
        env.put(Context.SECURITY_PRINCIPAL, "uid=" + uid + "," + baseDn);
        env.put(Context.SECURITY_CREDENTIALS, password);
        env.put(Context.REFERRAL, "throw");
        env.put("java.naming.ldap.version", "3");
        env.put("com.sun.jndi.ldap.connect.timeout", "3000");
        env.put("com.sun.jndi.ldap.read.timeout", "5000");
        try {
            new InitialDirContext(env).close();
        } catch (javax.naming.AuthenticationException rejected) {
            return false;
        } catch (NamingException unavailable) {
            throw new ApiException(503, "LDAP_UNAVAILABLE", "企业认证服务不可用，请联系管理员");
        }
        synchronized (attempts) {
            attempts.remove(uid);
        }
        return true;
    }
}
