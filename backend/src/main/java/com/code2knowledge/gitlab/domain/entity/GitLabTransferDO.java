package com.code2knowledge.gitlab.domain.entity;

import lombok.Data;

/** GitLab传输追溯记录；只保存标识和摘要，不保存正文或秘密。 */
@Data
public class GitLabTransferDO {
    /** 传输唯一UUID，也是导入候选幂等键。 */
    private String id;

    /** 可信企业。 */
    private String tenantId;

    /** 执行传输的成员。 */
    private String actorId;

    /** 所属集合。 */
    private String collectionId;

    /** 执行时部署连接标识；更换实例应使用新标识。 */
    private String profileId;

    /** 执行时数字项目ID，不随当前关联变化。 */
    private String projectId;

    /** 本次导入或包回写的精确目录。 */
    private String directory;

    /** 执行时关联版本。 */
    private int bindingRevision;

    /** IMPORT或EXPORT。 */
    private String direction;

    /** 导入commit或导出发布版本。 */
    private String version;

    /** 导出包UUID；导入为空串。 */
    private String packageId;

    /** 导入候选UUID；导出为空串。 */
    private String candidateId;

    /** 已确认的远端commit。 */
    private String remoteCommit;

    /** 远端读取或回写分支。 */
    private String remoteBranch;
}
