package com.code2knowledge.knowledge.domain.dto;

import lombok.Data;

/** 平台嵌入模型维护输入；与设备Agent配置分离，密钥仅写入部署私有文件，不进入响应或审计正文。 */
@Data
public class EmbeddingSettingsDTO {
    /** builtin使用内置模型目录，custom使用显式接口设置；旧私有设置缺省为custom。 */
    private String source = "custom";

    /** 内置模型目录ID；builtin时必填，custom时忽略，不是本机路径。 */
    private String builtinModelId = "";

    /** 当前设置版本，非负；变更比较避免覆盖另一管理员操作。 */
    private int revision;

    /** 持久化启用状态；维护接口忽略传入值，真实连接验证成功保存后自动启用。 */
    private boolean enabled;

    /** 固定适配器标识。 */
    private String provider;

    /** 完整嵌入HTTP地址；仅回环允许HTTP，其他必须HTTPS。 */
    private String endpoint;

    /** 服务模型名称，不得为空。 */
    private String model;

    /** 模型固定向量维度，1至4096。 */
    private int dimensions;

    /** 本次新密钥，空串或null仅在端点未改变时保留已有；端点变化解除旧绑定，关闭认证时不发送密钥。 */
    private String secret;

    /** 是否要求专用模型凭证。 */
    private boolean authenticationRequired;

    /** 是否授权向公网模型发送业务知识文本，默认false。 */
    private boolean externalAuthorized;

    /** 是否向适配器发送可选维度参数。 */
    private boolean sendDimensions;
}
