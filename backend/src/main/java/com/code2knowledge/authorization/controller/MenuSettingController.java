package com.code2knowledge.authorization.controller;

import com.code2knowledge.authorization.domain.dto.MenuGroupSettingDTO;
import com.code2knowledge.authorization.domain.dto.MenuSettingDTO;
import com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO;
import com.code2knowledge.authorization.domain.vo.MenuSettingVO;
import com.code2knowledge.authorization.service.MenuSettingService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

/** 菜单显示管理HTTP入口；会话身份、写入CSRF，不允许修改固定权限与路由。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1")
public class MenuSettingController {
    /** 企业锁内版本控制与审计服务。 */
    private final MenuSettingService service;

    /**
     * @return 所有注册显示项；menu.read，401身份/403动作，GET无副作用
     */
    @GetMapping("/menus")
    public List<MenuSettingVO> list() {
        return service.list();
    }

    /**
     * @param key 固定页面key
     * @param input 名称分组排序显示及版本
     * @return 更新结果；menu.update与CSRF，400字段/403动作/404路由/409冲突，写入显示覆盖与审计
     */
    @PutMapping("/menus/{key}")
    public MenuSettingVO update(@PathVariable String key, @RequestBody MenuSettingDTO input) {
        return service.update(key, input);
    }

    /**
     * @return 固定目录及当前显示配置；menu.read，401身份/403动作，GET无副作用
     */
    @GetMapping("/menu-groups")
    public List<MenuGroupSettingVO> listGroups() {
        return service.listGroups();
    }

    /**
     * @param group 固定目录标识
     * @param input 名称、排序、可见性和版本
     * @return 保存后的目录配置；menu.update与CSRF，400字段/403动作/404目录/409冲突，写显示覆盖与审计
     */
    @PutMapping("/menu-groups/{group}")
    public MenuGroupSettingVO updateGroup(
            @PathVariable String group, @RequestBody MenuGroupSettingDTO input) {
        return service.updateGroup(group, input);
    }
}
