package com.code2knowledge.mainbot.mapper;

import com.code2knowledge.mainbot.domain.entity.MainbotActionDO;
import com.code2knowledge.mainbot.domain.entity.MainbotSessionDO;
import com.code2knowledge.mainbot.domain.entity.MainbotTurnDO;
import com.code2knowledge.mainbot.domain.vo.MainbotMessageVO;
import java.util.List;
import java.util.Map;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 主助手持久化边界；调用者持企业锁，消息不可变，确认结果同业务写入原子提交，无外部消息或物理删除。 */
@Mapper
public interface MainbotMapper {
    /**
     * @param row 已校验且绑定本人消息的附件 @return 写入行数。
     */
    int attachmentInsert(
            @Param("row") com.code2knowledge.mainbot.domain.entity.MainbotAttachmentDO row);

    /**
     * @param session 已授权会话 @param message 消息UUID @return 不含正文的附件元数据。
     */
    List<com.code2knowledge.mainbot.domain.vo.MainbotAttachmentVO> attachments(
            @Param("session") String session, @Param("message") String message);

    /**
     * @param session 已授权会话 @param id 附件UUID @return 附件原文或null。
     */
    com.code2knowledge.mainbot.domain.entity.MainbotAttachmentDO attachment(
            @Param("session") String session, @Param("id") String id);

    /**
     * @param tenant 企业 @param owner 成员 @return 本人会话。
     */
    List<MainbotSessionDO> list(@Param("tenant") String tenant, @Param("owner") String owner);

    /**
     * @param tenant 企业 @param owner 成员 @param id 会话 @return 本人会话或null。
     */
    MainbotSessionDO find(
            @Param("tenant") String tenant, @Param("owner") String owner, @Param("id") String id);

    /**
     * @param tenant 企业 @param owner 当前成员 @param id 本人会话 @return 逻辑删除行数，运行中或不可见返回零。
     */
    int removeHistory(
            @Param("tenant") String tenant, @Param("owner") String owner, @Param("id") String id);

    /**
     * @param row 会话 @param sources 来源快照JSON @return 插入数。
     */
    int insert(@Param("row") MainbotSessionDO row, @Param("sources") String sources);

    /**
     * @param session 已授权会话 @return 固定来源JSON。
     */
    String sources(@Param("session") String session);

    /**
     * @param session 会话 @return 有序消息。
     */
    List<MainbotMessageVO> messages(@Param("session") String session);

    /**
     * @param id 消息UUID @return 消息或null，只用于幂等比对。
     */
    MainbotMessageVO message(@Param("id") String id);

    /**
     * @param session 会话 @param turn 轮次 @param row 消息 @return 插入数。
     */
    int messageInsert(
            @Param("session") String session,
            @Param("turn") String turn,
            @Param("row") MainbotMessageVO row);

    /**
     * @param session 会话 @param state 状态 @param error 安全错误 @return 更新数。
     */
    int state(
            @Param("session") String session,
            @Param("state") String state,
            @Param("error") String error);

    /**
     * @param row 轮次 @return 插入数。
     */
    int turnInsert(@Param("row") MainbotTurnDO row);

    /**
     * @param id 轮次 @return 轮次或null。
     */
    MainbotTurnDO turn(@Param("id") String id);

    /**
     * @param tenant 企业 @param device 设备 @return 队首轮次或null。
     */
    MainbotTurnDO pending(@Param("tenant") String tenant, @Param("device") String device);

    /**
     * @param id 轮次 @param hash 租约摘要 @return 领取数。
     */
    int claim(@Param("id") String id, @Param("hash") String hash);

    /**
     * @param id 轮次 @return 续租数。
     */
    int renew(@Param("id") String id);

    /**
     * @param id 轮次 @param state 终态 @return 更新数。
     */
    int finish(@Param("id") String id, @Param("state") String state);

    /**
     * @param tenant 企业 @param owner 成员 @return 过期会话数。
     */
    int expire(@Param("tenant") String tenant, @Param("owner") String owner);

    /**
     * @param session 会话 @return 活动轮次或null。
     */
    MainbotTurnDO activeTurn(@Param("session") String session);

    /**
     * @param session 会话 @return 操作列表。
     */
    List<MainbotActionDO> actions(@Param("session") String session);

    /**
     * @param session 会话 @param id 操作 @return 确认单或null。
     */
    MainbotActionDO action(@Param("session") String session, @Param("id") String id);

    /**
     * @param row 不可变确认单 @return 插入数。
     */
    int actionInsert(@Param("row") MainbotActionDO row);

    /**
     * @param id 确认单 @param status 终态 @param result 结果JSON @return 更新数。
     */
    int actionFinish(
            @Param("id") String id, @Param("status") String status, @Param("result") String result);

    /**
     * @param id 工具请求 @return 请求与结果或null。
     */
    Map<String, Object> receipt(@Param("id") String id);

    /**
     * @param id 请求UUID @param turn 轮次 @param name 工具 @param args 参数JSON @param result
     *     结果JSON @return 插入数。
     */
    int receiptInsert(
            @Param("id") String id,
            @Param("turn") String turn,
            @Param("name") String name,
            @Param("args") String args,
            @Param("result") String result);

    /**
     * @param tenant 企业 @param candidate 成果 @return 成果系统或null。
     */
    String candidateSystem(@Param("tenant") String tenant, @Param("candidate") String candidate);

    /**
     * @param session 会话 @return 全部已完成工具的访问足迹，用于缓存内容逐次重新鉴权。
     */
    List<Map<String, Object>> footprints(@Param("session") String session);

    /**
     * @param id 消息UUID @param turn 本轮UUID @return 消息属于该轮次为1。
     */
    int eventOwned(@Param("id") String id, @Param("turn") String turn);

    /**
     * @param tenant 企业 @param device 设备 @return 同设备有效助手轮次数，不占正式逆向容量。
     */
    int active(@Param("tenant") String tenant, @Param("device") String device);
}
