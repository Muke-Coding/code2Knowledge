package com.code2knowledge.candidate.controller;

import com.code2knowledge.candidate.domain.dto.CandidateSourceDTO;
import com.code2knowledge.candidate.domain.vo.CandidatePageVO;
import com.code2knowledge.candidate.domain.vo.CandidateVO;
import com.code2knowledge.candidate.service.CandidateService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

/** 私有候选浏览器读取及设备导入；不提供共享/发布，Cookie不能替代设备Bearer。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
public class CandidateController {
    /** 候选应用服务，所有当前来源权限均在服务端验证。 */
    private final CandidateService service;

    /** 只解析有界绑定JSON，不从文件名拼接路径。 */
    private final ObjectMapper json;

    /**
     * @param systemId 可选当前可读系统UUID；空串不限定系统，关联不继承内容权限
     * @param keyword 可选关键词，最多120字符；空串搜索全部当前授权结果，GET不要求CSRF
     * @param page 从1开始
     * @return 本人当前授权的候选分页；会话401、无分析资格403、参数400，无副作用
     */
    @GetMapping("/api/v1/candidates")
    public CandidatePageVO list(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String systemId) {
        return service.list(page, keyword, systemId);
    }

    /**
     * @param id 成果UUID
     * @return 当前可读业务摘要；Cookie身份，GET无需CSRF，无副作用
     * @throws com.code2knowledge.common.exception.ApiException 401身份/403动作/404对象
     */
    @GetMapping("/api/v1/candidates/{id}/summary")
    public com.code2knowledge.candidate.domain.vo.CandidateSummaryVO summary(
            @PathVariable String id) {
        return service.summary(id);
    }

    /**
     * @param id 本人候选UUID
     * @return 原包资产清单；会话及全部当前来源权限，无权404，不扩大为企业知识权限
     * @throws Exception 清单读取失败
     */
    @GetMapping("/api/v1/candidates/{id}")
    public JsonNode report(@PathVariable String id) throws Exception {
        return service.report(id);
    }

    /**
     * @param id 本人候选UUID
     * @param path 清单中资产路径
     * @return UTF8原文封套；Cookie/全部来源权限，GET无需CSRF，无权404/损坏503，响应不执行HTML
     * @throws Exception IO/完整性校验失败
     */
    @GetMapping("/api/v1/candidates/{id}/content")
    public com.code2knowledge.candidate.domain.vo.CandidateContentVO content(
            @PathVariable String id, @RequestParam String path) throws Exception {
        return service.content(id, path);
    }

    /**
     * @param id 本人候选UUID
     * @return attachment ZIP；会话及全部当前来源权限，无权404、损坏503，无Cookie写操作不需CSRF
     * @throws Exception 读取失败
     */
    @GetMapping("/api/v1/candidates/{id}/archive")
    public ResponseEntity<byte[]> download(@PathVariable String id) throws Exception {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header(
                        HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=knowledge-candidate.zip")
                .header("X-Content-Type-Options", "nosniff")
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .body(service.download(id));
    }

    /**
     * 设备直接导入，设备Bearer身份无Cookie且不需CSRF；multipart ZIP最大8MiB，绑定JSON最大128KiB，成功201不可变候选。
     *
     * @param authorization 专用设备Bearer，缺失401
     * @param requestId 重试沿用UUID
     * @param bindings 全部Skill仓库到来源UUID/配置版本/commit的显式JSON
     * @param archive 原始ZIP
     * @return 仅元数据；400参数/401设备/403动作/404来源/409幂等/422契约/503工具或存储；写对象、数据库与审计，不执行模型
     * @throws Exception 安全校验或存储失败，数据库回滚
     */
    @PostMapping(value = "/runtime/v1/candidates", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public CandidateVO receive(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @RequestParam String requestId,
            @RequestParam String bindings,
            @RequestPart MultipartFile archive)
            throws Exception {
        if (bindings.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 131072
                || archive.getSize() > 8388608)
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "IMPORT_LIMIT", "导入超过接收限额");
        List<CandidateSourceDTO> values;
        try {
            values =
                    json.readerFor(
                                    json.getTypeFactory()
                                            .constructCollectionType(
                                                    List.class, CandidateSourceDTO.class))
                            .with(
                                    com.fasterxml.jackson.databind.DeserializationFeature
                                            .FAIL_ON_TRAILING_TOKENS)
                            .readValue(bindings);
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "INVALID_IMPORT", "来源映射JSON不合法");
        }
        return service.receive(authorization, requestId, values, archive.getBytes());
    }

    /**
     * @param archive Skill导出ZIP，最大8MiB，目录位于包根
     * @return 固定契约资产及来源清单；Cookie身份、CSRF、candidate.import与source.analyze动作；无持久化副作用
     * @throws Exception 身份401、动作403、契约422或校验器503
     */
    @PostMapping(
            value = "/api/v1/candidates/import/inspect",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public JsonNode inspectBrowser(@RequestPart MultipartFile archive) throws Exception {
        return service.inspectBrowser(archive.getBytes());
    }

    /**
     * @param systemId 明确归属系统；来源必须全部属于该系统
     * @param requestId 重试沿用的幂等UUID
     * @param bindings 包内声明到平台当前来源版本的完整JSON映射，最大128KiB
     * @param archive Skill ZIP，最大8MiB，不导入源码仓库
     * @return 201私有候选；Cookie与CSRF、导入及分析动作、逐项来源授权；写原包、元数据与审计，不自动审核发布
     * @throws Exception 参数400、身份401、动作403、来源404、冲突409、校验422或存储503
     */
    @PostMapping(
            value = "/api/v1/candidates/import",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public CandidateVO importBrowser(
            @RequestParam String requestId,
            @RequestParam String systemId,
            @RequestPart String bindings,
            @RequestPart MultipartFile archive)
            throws Exception {
        if (bindings.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 131072
                || archive.getSize() > 8388608)
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "IMPORT_LIMIT", "导入超过接收限额");
        List<CandidateSourceDTO> values;
        try {
            values =
                    json.readerFor(
                                    json.getTypeFactory()
                                            .constructCollectionType(
                                                    List.class, CandidateSourceDTO.class))
                            .with(
                                    com.fasterxml.jackson.databind.DeserializationFeature
                                            .FAIL_ON_TRAILING_TOKENS)
                            .readValue(bindings);
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "INVALID_IMPORT", "来源映射JSON不合法");
        }
        return service.receiveBrowser(requestId, values, archive.getBytes(), systemId);
    }

    /**
     * 当前执行结果接收，不能用普通导入冒充平台运行；设备Bearer、无Cookie/CSRF，固定尝试与全部当前来源再鉴权。
     *
     * @param authorization 设备Bearer，缺失401
     * @param receipt 当前任务/尝试/租约/fence JSON，最大1KiB，不得日志记录
     * @param bindings 全部锁定仓库与资料原始指纹JSON，最大128KiB
     * @param archive 原始知识ZIP，最大8MiB
     * @return 201候选；400参数/401设备/403动作/404来源/409旧尝试/422契约/503存储，候选与任务成功同事务
     * @throws Exception 失败不提交候选，外部IO不持企业锁
     */
    @PostMapping(
            value = "/runtime/v1/analyses/complete",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public CandidateVO complete(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @RequestParam String receipt,
            @RequestParam String bindings,
            @RequestPart MultipartFile archive)
            throws Exception {
        if (receipt.length() > 1024
                || bindings.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 131072
                || archive.getSize() > 8388608)
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "IMPORT_LIMIT", "产物超过接收限额");
        com.code2knowledge.task.domain.dto.ExecutionReceiptDTO identity;
        List<CandidateSourceDTO> values;
        try {
            identity =
                    json.readerFor(com.code2knowledge.task.domain.dto.ExecutionReceiptDTO.class)
                            .with(
                                    com.fasterxml.jackson.databind.DeserializationFeature
                                            .FAIL_ON_TRAILING_TOKENS)
                            .readValue(receipt);
            values =
                    json.readerFor(
                                    json.getTypeFactory()
                                            .constructCollectionType(
                                                    List.class, CandidateSourceDTO.class))
                            .with(
                                    com.fasterxml.jackson.databind.DeserializationFeature
                                            .FAIL_ON_TRAILING_TOKENS)
                            .readValue(bindings);
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "INVALID_EXECUTION", "执行回传JSON不合法");
        }
        if (identity == null)
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "INVALID_EXECUTION", "缺少执行尝试凭证");
        return service.receive(
                authorization, identity.getAttemptId(), values, archive.getBytes(), identity);
    }

    /**
     * 逻辑删除当前可读且无待审核、发布引用及在途任务的候选；使用浏览器会话身份、CSRF 和 candidate.delete 独立权限。
     * 成功返回204无正文；历史与审计保留，无恢复或物理擦除操作。
     *
     * @param id 当前企业目标UUID，不能为空
     * @throws com.code2knowledge.common.exception.ApiException
     *     身份失效401、无动作403、对象不可见404、受保护对象或引用/版本冲突409
     */
    @DeleteMapping("/api/v1/candidates/{id}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id) {
        service.delete(id);
    }
}
