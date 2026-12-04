package com.code2knowledge.mcp.domain.dto;

import java.util.List;
import lombok.Data;

/** 显式接入范围；不能用创建者管理员身份作为检索身份。 */
@Data
public class McpEndpointCreateDTO {
    /** 接入业务名称，1至120字符。 */
    private String name;

    /** 明确1至32个同企业知识集合UUID。 */
    private List<String> collectionIds;

    /** 明确1至4个已实现只读工具名称。 */
    private List<String> tools;
}
