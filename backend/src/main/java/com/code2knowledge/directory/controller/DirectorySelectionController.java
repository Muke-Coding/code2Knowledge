package com.code2knowledge.directory.controller;

import com.code2knowledge.directory.domain.dto.CreateDirectorySelectionDTO;
import com.code2knowledge.directory.domain.vo.DirectorySelectionVO;
import com.code2knowledge.directory.service.DirectorySelectionService;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 浏览器设备资料目录选择入口；会话认证，写请求须CSRF，不返回本机路径。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/directory-selections")
public class DirectorySelectionController {
    /** 目录选择应用服务。 */
    private final DirectorySelectionService service;

    /**
     * @param input 本人设备、资料类型来源及当前版本
     * @return 201新请求；400参数、401身份、403动作、404对象、409版本
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public DirectorySelectionVO create(@RequestBody CreateDirectorySelectionDTO input) {
        return service.create(input);
    }

    /**
     * @param id 本人目录选择UUID
     * @return 当前状态；401身份、403动作、404非本人
     */
    @GetMapping("/{id}")
    public DirectorySelectionVO get(@PathVariable String id) {
        return service.get(id);
    }
}
