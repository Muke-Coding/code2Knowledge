package com.code2knowledge.knowledge.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

/** 知识发布与远程向量调用分离调度；持久化租约负责重启恢复，网络调用不占用发布线程。 */
@Configuration
@Profile("platform")
@EnableScheduling
public class KnowledgeConfiguration {
    /**
     * @return 仅供知识快照发布的单线程调度器；容器关闭时停止，不承载嵌入网络请求。
     */
    @Bean
    public ThreadPoolTaskScheduler knowledgeBuildScheduler() {
        ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("knowledge-build-");
        return scheduler;
    }

    /**
     * @return 仅供向量任务的单线程调度器；慢模型不会阻塞发布，任务通过数据库租约接管。
     */
    @Bean
    public ThreadPoolTaskScheduler knowledgeIndexScheduler() {
        ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("knowledge-index-");
        return scheduler;
    }
}
