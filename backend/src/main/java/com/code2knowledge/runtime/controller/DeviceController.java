package com.code2knowledge.runtime.controller;

import com.code2knowledge.runtime.domain.vo.*;
import com.code2knowledge.runtime.service.RuntimeService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 浏览器私有设备管理入口；只有会话所有者可读、撤销或删除，不隐式赋予管理员跨成员权限。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/devices")
public class DeviceController {
    /** 私有设备应用服务，不直接访问DO或Mapper。 */
    private final RuntimeService runtime;

    /**
     * @return 当前会话私有设备，GET无副作用无需CSRF；401身份失效，不含凭证
     */
    @GetMapping
    public List<DeviceVO> list() {
        return runtime.list();
    }

    /**
     * @return 新5分钟单次配对码，需会话和CSRF；201成功，401失效；重新创建使旧待兑码失效
     */
    @PostMapping("/pairings")
    @ResponseStatus(HttpStatus.CREATED)
    public PairingVO pairing() {
        return runtime.pair();
    }

    /**
     * 撤销所有者设备，需会话和CSRF；204幂等成功、401失效、404无权或不存在；不能恢复。
     *
     * @param id 设备UUID，不为空
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revoke(@PathVariable String id) {
        runtime.revoke(id);
    }

    /**
     * 删除本人设备登记并使凭证失效，保留历史任务与审计；沿用现有DELETE /{id}的撤销语义，新增独立登记删除地址。
     * 需有效浏览器会话、device.delete动作及CSRF；204幂等成功，401身份失效、403无动作/CSRF、404非本人或不存在。
     * 不删除宿主文件或保证物理进程立即停止；服务端提交后旧凭证后续认证均拒绝。
     *
     * @param id 本人设备UUID，不为空
     */
    @DeleteMapping("/{id}/registration")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteRegistration(@PathVariable String id) {
        runtime.deleteRegistration(id);
    }

    /**
     * @param id 本人设备UUID
     * @return 最近安全探测快照；会话device.read权限，不需CSRF，无副作用；401身份、403动作、404对象隔离
     */
    @GetMapping("/{id}/runtimes")
    public AgentInventoryVO runtimes(@PathVariable String id) {
        return runtime.agentInventory(id);
    }

    /**
     * @param id 本人单次配对UUID
     * @return 本次兑换事实，GET无CSRF无副作用；401身份、403动作、404非本人；不返回任何凭证
     */
    @GetMapping("/pairings/{id}")
    public PairingStatusVO pairingStatus(@PathVariable String id) {
        return runtime.pairingStatus(id);
    }
}
