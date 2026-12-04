package com.code2knowledge.authorization.service;

import com.code2knowledge.authorization.constant.PermissionCodes;
import com.code2knowledge.authorization.domain.dto.MenuGroupSettingDTO;
import com.code2knowledge.authorization.domain.dto.MenuSettingDTO;
import com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO;
import com.code2knowledge.authorization.domain.vo.MenuSettingVO;
import com.code2knowledge.authorization.mapper.MenuSettingMapper;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 固定页面显示管理；改变导航不改变角色动作或API资格，企业锁及审计原子，无动态代码加载或外链。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class MenuSettingService {
    /** 当前动作校验。 */
    private final IdentityService identity;

    /** 固定注册页面。 */
    private final PermissionCatalogService catalog;

    /** 只读写覆盖配置。 */
    private final MenuSettingMapper mapper;

    /** 同事务审计。 */
    private final IdentityMapper audit;

    /**
     * @return 本企业全部注册菜单含隐藏项
     * @throws ApiException 403菜单读取
     */
    public List<MenuSettingVO> list() {
        AccountDO actor = identity.require(PermissionCodes.MENU_READ);
        return catalog.settings(actor.getTenantId());
    }

    /**
     * @param key 固定路径去除前导斜杠，如systems，不接受组件或URL
     * @param input 明确显示配置
     * @return 更新配置
     * @throws ApiException 400字段、403动作、404非注册路径、409版本或隐藏菜单管理入口
     */
    @Transactional
    public MenuSettingVO update(String key, MenuSettingDTO input) {
        AccountDO actor = identity.require(PermissionCodes.MENU_UPDATE);
        String path = "/" + key;
        MenuSettingVO old = null;
        for (MenuSettingVO row : catalog.settings(actor.getTenantId()))
            if (row.getPath().equals(path)) old = row;
        if (old == null) throw new ApiException(404, "NOT_FOUND", "页面未注册");
        if (input == null
                || input.getRevision() == null
                || input.getVisible() == null
                || input.getSortOrder() == null
                || input.getSortOrder() < 0
                || input.getSortOrder() > 9999)
            throw new ApiException(400, "INVALID_MENU", "请明确菜单名称、分组、排序与显示状态");
        String title = IdentityService.text(input.getTitle(), 40, "菜单名称"),
                groupTitle = groupTitle(input.getGroup());
        if (old.getRevision() != input.getRevision())
            throw new ApiException(409, "MENU_CHANGED", "菜单已变化，请重新加载");
        if ("/menus".equals(path)
                && (!input.getVisible() || !"enterprise".equals(input.getGroup())))
            throw new ApiException(409, "MENU_PROTECTED", "菜单管理入口必须保留在系统设置，避免无法恢复配置");
        MenuSettingVO row =
                new MenuSettingVO(
                        path,
                        title,
                        input.getGroup(),
                        groupTitle,
                        old.getPermission(),
                        input.getSortOrder(),
                        input.getVisible(),
                        old.getRevision() + 1);
        mapper.save(actor.getTenantId(), row);
        audit.audit(actor.getTenantId(), actor.getId(), "menu.updated", path);
        return row;
    }

    /**
     * @return 当前企业全部固定目录及显示配置
     * @throws ApiException 403菜单读取
     */
    public List<MenuGroupSettingVO> listGroups() {
        AccountDO actor = identity.require(PermissionCodes.MENU_READ);
        return catalog.groupSettings(actor.getTenantId());
    }

    /**
     * @param group 固定目录标识
     * @param input 目录名称、排序、可见性和版本
     * @return 保存后的目录配置
     * @throws ApiException 400字段、403动作、404非注册目录、409版本冲突
     */
    @Transactional
    public MenuGroupSettingVO updateGroup(String group, MenuGroupSettingDTO input) {
        AccountDO actor = identity.require(PermissionCodes.MENU_UPDATE);
        MenuGroupSettingVO old = null;
        for (MenuGroupSettingVO row : catalog.groupSettings(actor.getTenantId()))
            if (row.getGroup().equals(group)) old = row;
        if (old == null) throw new ApiException(404, "NOT_FOUND", "目录未注册");
        if (input == null
                || input.getRevision() == null
                || input.getVisible() == null
                || input.getSortOrder() == null
                || input.getSortOrder() < 0
                || input.getSortOrder() > 9999)
            throw new ApiException(400, "INVALID_MENU_GROUP", "请明确目录名称、排序、可见性和版本");
        String title = IdentityService.text(input.getTitle(), 40, "目录名称");
        if (old.getRevision() != input.getRevision())
            throw new ApiException(409, "MENU_GROUP_CHANGED", "目录配置已变化，请重新加载");
        MenuGroupSettingVO row =
                new MenuGroupSettingVO(
                        group,
                        title,
                        input.getSortOrder(),
                        input.getVisible(),
                        old.getRevision() + 1);
        mapper.saveGroup(actor.getTenantId(), row);
        audit.audit(actor.getTenantId(), actor.getId(), "menu.group.updated", group);
        return row;
    }

    /**
     * @param group 固定组标识
     * @return 不允许任意创建组的显示名
     * @throws ApiException 400未知组
     */
    private String groupTitle(String group) {
        if ("resources".equals(group)) return "资源管理";
        if ("knowledge".equals(group)) return "知识库";
        if ("runtime".equals(group)) return "工作台";
        if ("review".equals(group)) return "审核中心";
        if ("device".equals(group)) return "设备管理";
        if ("enterprise".equals(group)) return "系统设置";
        throw new ApiException(400, "INVALID_MENU", "不支持此分组");
    }
}
