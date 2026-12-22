package com.code2knowledge.authorization.domain.entity;

import lombok.Getter;
import lombok.Setter;

/** 角色持久化状态；只在授权服务内部使用，企业内置角色有企业归属；历史全局模板不从业务接口暴露。 */
@Getter
@Setter
public class RoleDO {
    /** 角色UUID或内置标识。 */
    private String id;

    /** 归属企业；仅历史全局默认模板为null，不可经业务接口编辑。 */
    private String tenantId;

    /** 角色名称，企业内唯一。 */
    private String name;

    /** 职责说明，允许空串。 */
    private String description;

    /** 受保护内置角色标志。 */
    private boolean builtIn;

    /** 稳定内置角色标识；自定义角色为空，不受显示名称影响。 */
    private String builtinKey;

    /** 编辑版本，从0递增。 */
    private int revision;
}
