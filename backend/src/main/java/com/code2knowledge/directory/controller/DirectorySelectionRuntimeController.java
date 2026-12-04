package com.code2knowledge.directory.controller;

import com.code2knowledge.directory.domain.dto.CompleteDirectorySelectionDTO;
import com.code2knowledge.directory.domain.vo.DirectorySelectionLeaseVO;
import com.code2knowledge.directory.domain.vo.DirectorySelectionVO;
import com.code2knowledge.directory.service.DirectorySelectionService;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

/** 设备目录选择专用协议；只接受设备Bearer，不接受浏览器Cookie。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/runtime/v1/directory-selections")
public class DirectorySelectionRuntimeController {
    /** 目录选择应用服务。 */
    private final DirectorySelectionService service;

    /**
     * @param authorization 设备Bearer
     * @return 待领取请求或空租约；401设备失效
     */
    @PostMapping("/claim")
    public DirectorySelectionLeaseVO claim(
            @RequestHeader(value = "Authorization", required = false) String authorization) {
        return service.claim(authorization);
    }

    /**
     * @param authorization 设备Bearer
     * @param id 已领取请求UUID
     * @param input 固定结果和文件数
     * @return 完成状态；400输入、401设备、409过期
     */
    @PostMapping("/{id}/complete")
    public DirectorySelectionVO complete(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @PathVariable String id,
            @RequestBody CompleteDirectorySelectionDTO input) {
        return service.complete(authorization, id, input);
    }
}
