package com.code2knowledge.automation.mapper;

import com.code2knowledge.automation.domain.entity.UpdatePolicyDO;
import com.code2knowledge.automation.domain.entity.UpdateQueueDO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 策略写入在企业锁下进行；Webhook 只锁策略，不接触企业或工单写入。 */
@Mapper
public interface UpdatePolicyMapper {
    /**
     * @param id 系统全局标识 @param lock 是否串行化写入 @return 内部策略或空，业务层核对企业
     */
    UpdatePolicyDO find(@Param("id") String id, @Param("lock") boolean lock);

    /**
     * @param policy 保存人已鉴权、已校验版本的策略；重新计算首次触发时间
     */
    void save(UpdatePolicyDO policy);

    /**
     * @param id 系统标识 @param branch 推送分支 @return 当前启用仓库地址，仅供服务内部精确比对
     */
    List<String> repositories(@Param("id") String id, @Param("branch") String branch);

    /**
     * @param id 已验令牌的系统 @param repo 已登记仓库 @param branch 分支 @param hash 事件摘要 @return 仅首次写入为一
     */
    int recordSignal(
            @Param("id") String id,
            @Param("repo") String repo,
            @Param("branch") String branch,
            @Param("hash") String hash);

    /**
     * @param id 已锁定系统 @return 当前版本的取证范围使用本次推送仓库和分支的包
     */
    List<String> affected(@Param("id") String id);

    /**
     * @param id 已锁定系统，消费本次通知或配置变更时清除积压信号；保留去重摘要
     */
    void acknowledge(@Param("id") String id);

    /**
     * @param id 系统标识，合并静默窗口内多次推送
     */
    void signal(@Param("id") String id);

    /**
     * @return 当前到期或有检查未完成的策略快照；领取后须重查
     */
    List<UpdatePolicyDO> due();

    /**
     * @param id 系统标识 @return 尝试加锁后仍到期的策略，否则空
     */
    UpdatePolicyDO claim(@Param("id") String id);

    /**
     * @param policy 已验证归属的设备 @return 手工任务或已有检查占用时为真，后台派发让行
     */
    boolean busy(UpdatePolicyDO policy);

    /**
     * @param id 版本切换的系统，移除未派发的旧队列项；已创建工单不受影响
     */
    void clear(@Param("id") String id);

    /**
     * @param id 系统 @param items 已授权知识包，非空；为一次触发固定基线
     */
    void enqueue(@Param("id") String id, @Param("items") List<UpdateQueueDO> items);

    /**
     * @param id 系统 @return 该系统的本轮队列，空表示需要消费下一次触发
     */
    List<UpdateQueueDO> queue(@Param("id") String id);

    /**
     * @param id 系统 @param pack 包标识 @param request 下一阶段幂等键
     */
    void checking(
            @Param("id") String id, @Param("pack") String pack, @Param("request") String request);

    /**
     * @param id 系统 @param pack 已完成或需要人工介入的包
     */
    void finish(@Param("id") String id, @Param("pack") String pack);

    /**
     * @param id 系统，原子消费本次触发并计算下一周期
     */
    void consume(@Param("id") String id);

    /**
     * @param policy 预期策略版本 @param state 公开状态 @param delay 再次检查等待秒数 @param suspend 撤权等不可重试故障是否暂停
     */
    void progress(
            @Param("policy") UpdatePolicyDO policy,
            @Param("state") String state,
            @Param("delay") int delay,
            @Param("suspend") boolean suspend);
}
