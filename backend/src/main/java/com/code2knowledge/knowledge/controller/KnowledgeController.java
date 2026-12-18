package com.code2knowledge.knowledge.controller;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.knowledge.domain.dto.*;
import com.code2knowledge.knowledge.domain.vo.*;
import com.code2knowledge.knowledge.service.KnowledgeService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 浏览器已发布知识入口；会话认证，写CSRF；知识阅读无需来源分析授权，证据须独立动作和集合能力。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/knowledge")
public class KnowledgeController {
    /** 系统知识归属及旧数据关联，不扩大内容授权。 */
    private final com.code2knowledge.knowledge.service.SystemKnowledgeService systemKnowledge;

    /** 短事务发布和统一授权查询服务，不直接访问Mapper。 */
    private final KnowledgeService service;

    /**
     * @param system 系统UUID @return 对应知识元数据；会话及知识/工单动作，403/404，无写副作用
     */
    @GetMapping("/system/{system}")
    public KnowledgeCollectionVO system(@PathVariable String system) {
        return systemKnowledge.get(system);
    }

    /**
     * @param id 旧知识库UUID @param input 系统与版本 @return
     *     保留原ACL和发布的关联结果；CSRF、knowledge.grant与catalog.update，409冲突
     */
    @PutMapping("/{id}/system")
    public KnowledgeCollectionVO bindSystem(
            @PathVariable String id, @RequestBody SystemKnowledgeBindDTO input) {
        if (input == null || input.getRevision() == null || input.getSystemId() == null)
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "INVALID_BINDING", "请选择系统和知识版本");
        return systemKnowledge.bind(id, input.getSystemId(), input.getRevision());
    }

    /**
     * @param review 已确认审核UUID @return 所属系统知识元数据；会话、knowledge.publish与候选当前资格，409历史归属待确认
     */
    @GetMapping("/review/{review}/target")
    public KnowledgeCollectionVO target(@PathVariable String review) {
        return service.target(review, null);
    }

    /**
     * @param review 审核UUID @param input 明确系统选择 @return
     *     历史成果固定归属；CSRF、knowledge.publish与来源范围，409不覆盖既有归属
     */
    @PutMapping("/review/{review}/target")
    public KnowledgeCollectionVO assignTarget(
            @PathVariable String review, @RequestBody SystemKnowledgeBindDTO input) {
        if (input == null || input.getSystemId() == null)
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "SYSTEM_REQUIRED", "请选择所属系统");
        return service.target(review, input.getSystemId());
    }

    /**
     * @return 当前部署关键词/语义能力，无配置地址或密钥；会话/knowledge.read，401/403，无模型调用
     */
    @GetMapping("/retrieval")
    public java.util.Map<String, Object> retrievalStatus() {
        return service.retrievalStatus();
    }

    /**
     * @return 当前会话可读知识系统；无 knowledge.read 动作返回403，不读取目录详情
     */
    @GetMapping("/systems")
    public List<KnowledgeSystemVO> systems() {
        return service.systems();
    }

    /**
     * @param kind 主体类型
     * @param keyword 名称关键词
     * @param page 起始1页码
     * @return 20条主体摘要；会话/knowledge.grant，400参数/403动作，无写副作用
     */
    @GetMapping("/subjects")
    public List<KnowledgeSubjectVO> subjects(
            @RequestParam String kind,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "1") int page) {
        return service.subjects(kind, keyword, page);
    }

    /**
     * @param page 起始1页码
     * @param systemId 可选系统范围，叠加知识授权
     * @param keyword 业务问题
     * @param kind 可选知识类别
     * @return 当前会话全部可读集合结果；knowledge.read，401/403/400，无证据与写副作用
     */
    @GetMapping("/search")
    public List<KnowledgeEntryVO> global(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String kind,
            @RequestParam(defaultValue = "") String systemId) {
        return service.global(page, keyword, kind, systemId);
    }

    /**
     * @param id 集合UUID
     * @param page 起始1
     * @return 当前20条独立授权；会话/knowledge.grant，403动作/404集合，无写副作用
     */
    @GetMapping("/{id}/grants")
    public List<KnowledgeGrantVO> grants(
            @PathVariable String id, @RequestParam(defaultValue = "1") int page) {
        return service.grants(id, page);
    }

    /**
     * @param id 集合UUID
     * @return 可见元数据；会话/knowledge.read，403动作/404对象，不代表正文资格
     */
    @GetMapping("/{id}")
    public KnowledgeCollectionVO get(@PathVariable String id) {
        return service.get(id);
    }

    /**
     * @param page 起始1
     * @param systemId 可选系统范围
     * @param keyword 集合名称，空串不限
     * @return knowledge.read权限过滤分页，401/403/400；无写副作用
     */
    @GetMapping
    public KnowledgePageVO list(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String systemId) {
        return service.list(page, keyword, systemId);
    }

    /**
     * @param input 显式名称
     * @return 此入口固定409；会话/CSRF/knowledge.publish，知识库随系统创建，不再允许单独创建
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public KnowledgeCollectionVO create(@RequestBody KnowledgeCollectionCreateDTO input) {
        return service.create(input.getName());
    }

    /**
     * @param id 集合UUID
     * @param input 独立主体和能力
     * @return 204；会话/CSRF/knowledge.grant，400参数/404主体/409版本；影响后续读取
     */
    @PutMapping("/{id}/grants")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void grant(@PathVariable String id, @RequestBody KnowledgeGrantDTO input) {
        service.grant(id, input);
    }

    /**
     * @param id 集合UUID
     * @param input 已确认审核及集合版本
     * @return 排队发布；会话/CSRF/knowledge.publish和当前候选权限，404对象/409审核或并发；不直接激活
     */
    @PostMapping("/{id}/releases")
    public KnowledgeReleaseVO publish(
            @PathVariable String id, @RequestBody KnowledgePublishDTO input) {
        return service.publish(id, input);
    }

    /**
     * @param id 集合UUID
     * @return 当前可见发布历史；401/403/404，GET不读取原包，无写副作用
     */
    @GetMapping("/{id}/releases")
    public List<KnowledgeReleaseVO> releases(@PathVariable String id) {
        return service.releases(id);
    }

    /**
     * @param id 集合UUID
     * @return 包身份和当前版本；会话/knowledge.read，403动作/404范围，无正文和写副作用
     */
    @GetMapping("/{id}/packages")
    public List<KnowledgePackageVO> packages(@PathVariable String id) {
        return service.packages(id);
    }

    /**
     * @param id 集合UUID
     * @return 当前发布文件目录；会话及knowledge.read和集合知识授权，401/403/404/409；GET无写入或源码读取
     */
    @GetMapping("/{id}/files")
    public List<KnowledgeFileVO> files(@PathVariable String id) {
        return service.files(id);
    }

    /**
     * @param id 集合UUID
     * @param packageId 发布内稳定包UUID
     * @param path 包内精确相对路径
     * @param release 必填目录快照UUID
     * @return 剥离证据的文件；会话及knowledge.read和集合授权，400参数/404无权/409版本变化/503对象损坏；无写入
     */
    @GetMapping("/{id}/file")
    public KnowledgeFileContentVO file(
            @PathVariable String id,
            @RequestParam String packageId,
            @RequestParam String path,
            @RequestParam String release) {
        return service.file(id, packageId, path, release);
    }

    /**
     * @param id 集合UUID，不为空
     * @param release 必填当前完整发布快照UUID
     * @return
     *     证据隔离的知识目录ZIP；会话及knowledge.read和集合阅读范围，GET无需CSRF，无写副作用；401/403身份动作、404范围、409版本变化、503对象失败
     */
    @GetMapping(value = "/{id}/export", produces = "application/zip")
    public org.springframework.http.ResponseEntity<org.springframework.core.io.InputStreamResource>
            export(@PathVariable String id, @RequestParam String release) {
        org.springframework.core.io.InputStreamResource archive = service.export(id, release);
        return org.springframework.http.ResponseEntity.ok()
                .header("Cache-Control", "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Disposition", "attachment; filename=knowledge.zip")
                .body(archive);
    }

    /**
     * @param id 集合UUID
     * @return 安全索引状态；会话/knowledge.read及集合阅读，403/404，无模型调用
     */
    @GetMapping("/{id}/index")
    public java.util.Map<String, Object> indexStatus(@PathVariable String id) {
        return service.indexStatus(id);
    }

    /**
     * @param id 集合UUID
     * @return 独立排队状态；会话/CSRF/knowledge.publish及知识范围，403/404/409未发布/503未配置；不改变知识版本
     */
    @PostMapping("/{id}/index")
    public java.util.Map<String, Object> rebuild(@PathVariable String id) {
        return service.rebuild(id);
    }

    /**
     * @param id 集合UUID
     * @param input 目标READY版本，空串停止
     * @return 原子切换后的元数据；会话/CSRF/knowledge.publish，400缺版本/404目标/409冲突；影响后续全部读取
     */
    @PutMapping("/{id}/active")
    public KnowledgeCollectionVO activate(
            @PathVariable String id, @RequestBody KnowledgeActivateDTO input) {
        if (input == null || input.getRevision() == null || input.getReleaseId() == null)
            throw new ApiException(400, "INVALID_PUBLICATION", "请明确版本和目标");
        return service.activate(id, input.getReleaseId(), input.getRevision());
    }

    /**
     * @param id 集合UUID
     * @param page 起始1
     * @param keyword 中文字面查询，空串列出
     * @param kind 精确知识类别，空串不限
     * @param mode keyword、semantic或hybrid；默认混合，非空查询缺模型或索引时503，关键词模式独立可用
     * @param packageId 可选知识包UUID，非空时限定包范围
     * @return 固定激活版本的最多20条正文；knowledge.read与独立集合授权，404无权/409未发布；无证据正文
     */
    @GetMapping("/{id}/search")
    public List<KnowledgeEntryVO> search(
            @PathVariable String id,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String kind,
            @RequestParam(defaultValue = "hybrid") String mode,
            @RequestParam(defaultValue = "") String packageId) {
        return service.search(id, page, keyword, kind, mode, packageId);
    }

    /**
     * @param id 集合UUID
     * @param key 当前版本条目键
     * @return 已授权集合内显式关系；会话/knowledge.read，403/404/409，无证据及副作用
     */
    @GetMapping("/{id}/related")
    public List<KnowledgeEntryVO> related(@PathVariable String id, @RequestParam String key) {
        return service.related(id, key);
    }

    /**
     * @param id 集合UUID
     * @param key 精确条目键
     * @return 条目元数据与正文；会话及knowledge.read、集合正文授权；401/403/404/409，无证据、无写副作用
     */
    @GetMapping("/{id}/item")
    public KnowledgeEntryVO item(@PathVariable String id, @RequestParam String key) {
        return service.entry(id, key);
    }

    /**
     * @param id 集合UUID
     * @param key 精确条目键
     * @param release 可选阅读版本，变化返回409
     * @return 已授权知识JSON文本；knowledge.read，404无权/409未发布；不返回证据，GET无写副作用
     */
    @GetMapping("/{id}/entry")
    public String read(
            @PathVariable String id,
            @RequestParam String key,
            @RequestParam(defaultValue = "") String release) {
        return service.read(id, key, false, release);
    }

    /**
     * @param id 集合UUID
     * @param key 精确条目键
     * @param release 可选阅读版本，变化返回409
     * @return 独立证据JSON；knowledge.evidence.read与两项集合能力，403动作/404无权/409未发布；不返回原始仓库或原包
     */
    @GetMapping("/{id}/evidence")
    public String evidence(
            @PathVariable String id,
            @RequestParam String key,
            @RequestParam(defaultValue = "") String release) {
        return service.read(id, key, true, release);
    }

    /**
     * 按版本逻辑删除已停止发布且无在途构建的知识集合；使用浏览器会话身份、CSRF 和 knowledge.delete 独立权限。
     * 成功返回204无正文；历史与审计保留，无恢复或物理擦除操作。
     *
     * @param id 当前企业目标UUID，不能为空
     * @param revision 已确认的当前配置版本，非负整数；查询参数必填
     * @throws com.code2knowledge.common.exception.ApiException
     *     身份失效401、无动作403、对象不可见404、受保护对象或引用/版本冲突409
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id, @RequestParam int revision) {
        service.delete(id, revision);
    }
}
