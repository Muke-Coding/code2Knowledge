package com.code2knowledge.gitlab.domain.entity;

import lombok.Data;

/** 知识集合的GitLab关联持久化对象；仅存部署配置引用，不存令牌。 */
@Data
public class GitLabBindingDO {
    /** 可信会话企业UUID。 */
    private String tenantId;

    /** 本企业知识集合UUID。 */
    private String collectionId;

    /** 部署连接标识。 */
    private String profileId;

    /** GitLab数字项目ID。 */
    private String projectId;

    /** 读取和创建回写分支的基线。 */
    private String branch;

    /** 知识目录相对路径，空串为根。 */
    private String directory;

    /** 乐观并发版本，首次持久化为1。 */
    private int revision;
}
