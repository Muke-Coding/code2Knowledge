package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 已发布文件的知识投影；代码证据始终从独立证据接口读取，不在源文件模式回流。 */
@Value
public class KnowledgeFileContentVO {
    /** 当前完整发布快照UUID。 */
    String releaseId;

    /** 集合内稳定包UUID。 */
    String packageId;

    /** 不可变包内相对路径。 */
    String path;

    /** 已剥离独立证据的UTF8知识正文，不等同原始归档字节。 */
    String content;
}
