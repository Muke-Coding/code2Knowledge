package com.code2knowledge.automation.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

/** GitLab 推送与浏览器会话隔离；后台调度不占用发布、索引线程。 */
@org.mybatis.spring.annotation.MapperScan("com.code2knowledge.automation.mapper")
@Configuration
@Profile("platform")
public class AutomationConfiguration {
    /**
     * @param http 安全链配置 @return 仅限单一推送路径的无状态链；服务校验令牌，禁止以浏览器 Cookie 代替 @throws Exception 配置失败时阻止启动
     */
    @Bean
    @Order(2)
    public SecurityFilterChain gitlabHookChain(HttpSecurity http) throws Exception {
        String path = "/api/v1/hooks/gitlab/*";
        return http.securityMatcher(path)
                .sessionManagement(
                        session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .securityContext(context -> context.disable())
                .requestCache(cache -> cache.disable())
                .csrf(csrf -> csrf.disable())
                .authorizeHttpRequests(
                        auth ->
                                auth.requestMatchers(HttpMethod.POST, path)
                                        .permitAll()
                                        .anyRequest()
                                        .denyAll())
                .build();
    }

    /**
     * @return 独立单线程调度器，每个系统推进使用数据库锁并单独提交。
     */
    @Bean
    public ThreadPoolTaskScheduler updatePolicyScheduler() {
        ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
        scheduler.setThreadNamePrefix("knowledge-update-");
        return scheduler;
    }
}
