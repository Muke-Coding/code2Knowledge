package com.code2knowledge.gitlab.controller;

import com.code2knowledge.candidate.domain.vo.CandidateVO;
import com.code2knowledge.gitlab.domain.dto.*;
import com.code2knowledge.gitlab.service.*;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 集合内GitLab入口；会话身份、写CSRF及实时RBAC，不接受令牌或任意URL，不改原审核发布流程。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/knowledge/{id}/gitlab")
public class GitLabKnowledgeController {
    /** 配置、版本和短事务授权。 */
    private final GitLabAccessService access;

    /** 外部IO与候选/发布快照协调。 */
    private final GitLabKnowledgeService service;

    /**
     * @param id 集合UUID
     * @return 非秘密配置和连接；knowledge.grant，401/403/404，无CSRF、无副作用
     */
    @GetMapping
    public Map<String, Object> get(@PathVariable String id) {
        return access.settings(id, "knowledge.grant");
    }

    /**
     * @param id 集合UUID
     * @return
     *     导入配置；candidate.import、source.analyze、knowledge.evidence.read及集合知识/证据ACL，401/403/404，无CSRF、无副作用
     */
    @GetMapping("/import-settings")
    public Map<String, Object> importSettings(@PathVariable String id) {
        return access.settings(id, "candidate.import");
    }

    /**
     * @param id 集合UUID
     * @param input 关联及当前版本
     * @return 新配置；knowledge.grant及CSRF，400参数/409并发；写配置审计，不请求远端
     */
    @PutMapping
    public Map<String, Object> save(@PathVariable String id, @RequestBody GitLabBindingDTO input) {
        return access.save(id, input);
    }

    /**
     * @param id 集合UUID
     * @param revision 当前版本
     * @return 204；knowledge.grant及CSRF，409并发；停用关联，保留历史和发布
     */
    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id, @RequestParam int revision) {
        access.delete(id, revision);
    }

    /**
     * @param id 集合UUID
     * @param input 可选扫描目录及固定版本，空请求沿用单根检查
     * @return
     *     固定commit和校验报告；candidate.import、source.analyze、knowledge.evidence.read、集合知识/证据ACL及CSRF，404远端/422契约/502网络；只读知识目录，不创建候选
     * @throws Exception 当前权限、GitLab连接或知识契约失败；不回显远端正文
     */
    @PostMapping("/inspect")
    public Map<String, Object> inspect(
            @PathVariable String id, @RequestBody(required = false) GitLabSelectionDTO input)
            throws Exception {
        return service.inspect(id, input);
    }

    /**
     * @param id 集合UUID
     * @param input 首次或固定版本分页输入；可空
     * @return 分页知识根，candidate.import及来源/证据动作、集合双ACL与CSRF；400/403/409/502，不读取正文或创建候选
     * @throws Exception 当前权限、版本或远端失败
     */
    @PostMapping("/scan")
    public Map<String, Object> scan(
            @PathVariable String id, @RequestBody(required = false) GitLabSelectionDTO input)
            throws Exception {
        return service.scan(id, input);
    }

    /**
     * @param id 集合UUID
     * @return 真实分支commit和连接状态，knowledge.grant及CSRF；401/403/409/502，不写GitLab，不测试写权限
     * @throws Exception 当前身份、配置、凭证或网络失败，错误不回显远端正文
     */
    @PostMapping("/check")
    public Map<String, Object> check(@PathVariable String id) throws Exception {
        return service.check(id);
    }

    /**
     * @param id 集合UUID
     * @param input commit及全部来源映射
     * @return
     *     私有候选；candidate.import、source.analyze、knowledge.evidence.read、集合知识/证据及当前来源授权与CSRF；409变化/422契约/502远端；写快照审计，不直接发布
     * @throws Exception 当前权限、GitLab连接或知识契约失败；不回显远端正文
     */
    @PostMapping("/imports")
    public CandidateVO receive(@PathVariable String id, @RequestBody GitLabImportDTO input)
            throws Exception {
        return service.receive(id, input);
    }

    /**
     * @param id 集合UUID
     * @param input 发布包及版本
     * @return
     *     独立分支和commit；knowledge.publish、knowledge.evidence.read、知识和证据ACL及CSRF；409冲突/502网络；不改主分支或平台发布
     * @throws Exception 当前权限、GitLab连接或知识契约失败；不回显远端正文
     */
    @PostMapping("/exports")
    public Map<String, Object> write(@PathVariable String id, @RequestBody GitLabExportDTO input)
            throws Exception {
        return service.write(id, input);
    }

    /**
     * @param id 集合UUID
     * @return 最近20条成功回执；knowledge.grant，401/403/404，无CSRF、无正文或写副作用
     */
    @GetMapping("/history")
    public List<Map<String, Object>> history(@PathVariable String id) {
        return access.history(id);
    }
}
