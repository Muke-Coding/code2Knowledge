package com.code2knowledge.knowledge.domain.vo;

import lombok.AllArgsConstructor;
import lombok.Value;
import org.apache.ibatis.annotations.AutomapConstructor;

/** 授权知识集合摘要；不返回隐式来源分析能力。 */
@Value
@AllArgsConstructor(onConstructor_ = @AutomapConstructor)
public class KnowledgeCollectionVO {
    /** 所属系统UUID；历史待关联知识库为空串。 */
    String systemId;

    /** 知识集合UUID。 */
    String id;

    /** 业务集合名称。 */
    String name;

    /** 当前激活版本UUID，未发布为空。 */
    String activeReleaseId;

    /** 集合控制版本。 */
    int revision;

    /**
     * @param id 历史集合标识
     * @param name 历史名称
     * @param activeReleaseId 激活版本
     * @param revision 控制版本
     */
    public KnowledgeCollectionVO(String id, String name, String activeReleaseId, int revision) {
        this("", id, name, activeReleaseId, revision);
    }
}
