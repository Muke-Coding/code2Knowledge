package com.code2knowledge.task.mapper;

import com.code2knowledge.task.domain.entity.AnalysisSpecDO;
import com.code2knowledge.task.domain.vo.AnalysisSourceVO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 逆向定义持久化；服务企业锁短事务内使用，与任务创建原子，无正文、密钥或消息投递。 */
@Mapper
public interface AnalysisMapper {
    /**
     * @param id 已核归属任务UUID
     * @return 不可变定义；预检任务null
     */
    AnalysisSpecDO spec(@Param("id") String id);

    /**
     * @param spec 已授权固定请求 插入与任务同事务，无独立提交
     */
    void insert(@Param("spec") AnalysisSpecDO spec);

    /**
     * @param id 已核归属任务UUID
     * @param source 固定来源快照 插入同事务全部来源
     */
    void source(@Param("id") String id, @Param("source") AnalysisSourceVO source);

    /**
     * @param id 已核归属任务UUID
     * @return 按别名排序的全部来源，不从当前配置补猜历史
     */
    List<AnalysisSourceVO> sources(@Param("id") String id);

    /**
     * @param id 当前有效尝试UUID
     * @return 该尝试已提交的候选ID；无则null，仅幂等比较使用
     */
    String candidate(@Param("id") String id);

    /**
     * @param attemptId 已鉴权的当前尝试UUID
     * @param sequence 当前尝试的片段序号，从1递增
     * @param stream 规范化Agent日志或固定运行时操作管道
     * @param data 1至4096日志字节的标准Base64
     * @param bytes 解码字节数，范围1至4096；同事务累加独立日志额度
     * @return 插入条数；同序号重放为0，调用方已持有企业与主体事务锁
     */
    int appendEvent(
            @Param("attemptId") String attemptId,
            @Param("sequence") Integer sequence,
            @Param("stream") String stream,
            @Param("data") String data,
            @Param("bytes") int bytes);

    /**
     * @param attemptId 当前已鉴权尝试UUID，调用方持有主体事务锁
     * @param sequence 幂等分片序号
     * @param stream 原日志通道
     * @param data 原Base64字节，不允许同序号替换内容
     * @return 已存在完全相同的分片时true，否则false；不占用新额度
     */
    boolean sameEvent(
            @Param("attemptId") String attemptId,
            @Param("sequence") Integer sequence,
            @Param("stream") String stream,
            @Param("data") String data);

    /**
     * @param attemptId 已核所有者、当前来源权限的尝试UUID
     * @param after 已读取片段序号，首次为0
     * @return 最多200个按序号递增的输出片段；无记录为空，不返回租约
     */
    List<com.code2knowledge.task.domain.vo.ExecutionEventVO> events(
            @Param("attemptId") String attemptId, @Param("after") int after);
}
