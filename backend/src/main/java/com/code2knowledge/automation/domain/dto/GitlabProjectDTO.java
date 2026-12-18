package com.code2knowledge.automation.domain.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.Getter;
import lombok.Setter;

/** 仅接收项目克隆地址，在已登记仓库白名单中精确匹配，不访问推送传入的 URL。 */
@Getter
@Setter
@JsonIgnoreProperties(ignoreUnknown = true)
public class GitlabProjectDTO {
    /** HTTP 克隆地址。 */
    @JsonProperty("git_http_url")
    private String httpUrl;

    /** SSH 克隆地址。 */
    @JsonProperty("git_ssh_url")
    private String sshUrl;

    /** 项目主页地址。 */
    @JsonProperty("web_url")
    private String webUrl;
}
