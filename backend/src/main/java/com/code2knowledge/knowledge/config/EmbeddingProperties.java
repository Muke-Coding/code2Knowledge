package com.code2knowledge.knowledge.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** 专用部署嵌入配置；由专属平台配置动作管理，不受设备模型设置覆盖，默认关闭，不使用个人模型账号。 */
@Data
@Component
@Profile("platform")
@ConfigurationProperties(prefix = "c2k.embedding")
public class EmbeddingProperties {
    /** 部署模型配置归属企业；默认初始化企业，其他企业即使拥有同名动作也不能改共享端点。 */
    private String managementTenantId = "00000000-0000-0000-0000-000000000001";

    /** 模型来源：builtin由平台白名单解析，custom由管理员明确配置。 */
    private String source = "custom";

    /** 内置模型稳定标识；custom时为空，不接受任意模型目录。 */
    private String builtinModelId = "";

    /** 内置推理服务完整地址，仅部署配置可改，Web提交的endpoint不能覆盖此值。 */
    private String builtinEndpoint = "http://127.0.0.1:19090/v1/embeddings";

    /** 管理员部署明确启用，默认false。 */
    private boolean enabled;

    /** 经部署管理员批准的HTTPS内网兼容embeddings地址；回环HTTP仅供隔离测试。 */
    private String endpoint = "";

    /** 精确嵌入模型标识，不同标识不能混用向量。 */
    private String model = "";

    /** 向量维度，1至4096，部署前确定。 */
    private int dimensions = 0;

    /** 专用0600凭证文件绝对路径；密钥只写API接收后保存在私有部署目录，不在读取API或数据库返回。 */
    private String secretFile = "";

    /** openai-compatible、openai、dashscope、gemini或voyage；默认兼容内网服务。 */
    private String provider = "openai-compatible";

    /** 官方外部服务发送业务文本需部署管理员明确批准，默认false。 */
    private boolean externalAuthorized;

    /** 仅兼容服务可关闭密钥认证，适用于已隔离的内网嵌入端点。 */
    private boolean authenticationRequired = true;

    /** 是否发送可选dimensions参数；固定维度模型无需传参但仍校验返回维度。 */
    private boolean sendDimensions;

    /** 文本投影版本；改变切分和清洗规则时递增，不可与旧向量混用。 */
    private String textVersion = "business-v3";
}
