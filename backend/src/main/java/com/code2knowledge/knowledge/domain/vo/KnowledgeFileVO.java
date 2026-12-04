package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 发布快照内的文件定位；仅列出知识白名单，不提供原候选或宿主文件路径。 */
@Value
public class KnowledgeFileVO {
    /** 当前完整发布快照UUID，阅读时用于拒绝跨版本拼接。 */
    String releaseId;

    /** 集合内稳定知识包UUID。 */
    String packageId;

    /** 用户可见包名称。 */
    String packageName;

    /** 不可变包内相对文件路径。 */
    String path;
}
