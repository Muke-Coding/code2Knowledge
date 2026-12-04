package com.code2knowledge.authorization.service;

import com.code2knowledge.authorization.domain.vo.NavigationVO;
import com.code2knowledge.common.exception.ApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

/** 固定授权目录与企业导航读取；JSON决定角色动作和注册页面，数据库仅覆盖显示配置，本服务不写库、不授予资源或所有者范围。 */
@Service
@Profile("platform")
public class PermissionCatalogService {
    /** 启动时固定源目录，变更须随版本发布且通过契约一致性检查。 */
    private final JsonNode catalog;

    /** 企业显示覆盖；源目录仍决定路由及动作，避免菜单配置变成授权后门。 */
    private final com.code2knowledge.authorization.mapper.MenuSettingMapper settings;

    /**
     * 加载随制品分发的授权目录，失败阻止启动，禁止退回全开放导航。
     *
     * @param settings 企业显示覆盖Mapper，不为空；不决定动作资格
     * @param json Spring结构解析器，不为空
     * @throws java.io.IOException 目录缺失或损坏
     */
    public PermissionCatalogService(
            ObjectMapper json, com.code2knowledge.authorization.mapper.MenuSettingMapper settings)
            throws java.io.IOException {
        this.settings = settings;
        try (InputStream input =
                new ClassPathResource("permission-catalog.json").getInputStream()) {
            catalog = json.readTree(input);
        }
    }

    /**
     * 按当前动作构建可达页面；先应用目录配置，再过滤无权限、隐藏和流程归并项。
     *
     * @param permissions 当前有效动作列表，不为空
     * @param tenant 当前可信企业，不为空
     * @return 已过滤且按目录和企业配置排序的导航，无页面时空列表
     */
    public List<NavigationVO> navigation(List<String> permissions, String tenant) {
        List<NavigationVO> result = new ArrayList<>();
        java.util.Map<String, com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO>
                groups = new java.util.HashMap<>();
        for (com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO group :
                groupSettings(tenant)) groups.put(group.getGroup(), group);
        boolean workbench = permissions.contains("analysis.read");
        List<com.code2knowledge.authorization.domain.vo.MenuSettingVO> pageSettings =
                settings(tenant);
        // 仅在系统入口真实可见且具备目录读取权时归并来源入口；仅有来源动作资格的用户仍保留原入口，资源范围继续由系统授权判断。
        boolean systemEntry = false;
        for (com.code2knowledge.authorization.domain.vo.MenuSettingVO item : pageSettings) {
            com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO group =
                    groups.get(item.getGroup());
            if ("/systems".equals(item.getPath())
                    && permissions.contains(item.getPermission())
                    && item.isVisible()
                    && group != null
                    && group.isVisible()) systemEntry = true;
        }
        java.util.Map<String, Integer> pageOrder = new java.util.HashMap<>();
        for (com.code2knowledge.authorization.domain.vo.MenuSettingVO item : pageSettings)
            pageOrder.put(item.getPath(), item.getSortOrder());
        for (com.code2knowledge.authorization.domain.vo.MenuSettingVO menu : pageSettings)
            if (permissions.contains(menu.getPermission())) {
                com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO group =
                        groups.get(menu.getGroup());
                if (group == null) continue;
                // 工单已承载连续入口；兼容页面和管理配置保留，但不再重复显示在实际导航。
                boolean duplicate =
                        workbench
                                && java.util.Arrays.asList("/analyses", "/tasks", "/candidates")
                                        .contains(menu.getPath());
                duplicate = duplicate || (systemEntry && "/sources".equals(menu.getPath()));
                boolean visible = group.isVisible() && menu.isVisible() && !duplicate;
                result.add(
                        new NavigationVO(
                                menu.getPath(),
                                menu.getTitle(),
                                menu.getGroup(),
                                group.getTitle(),
                                group.getSortOrder(),
                                menu.getPermission(),
                                visible));
            }
        // 保留无权限或隐藏项供会话刷新判断路由资格；前端只渲染 visible=true，并沿用服务端顺序。
        result.sort(
                java.util.Comparator.comparingInt(NavigationVO::getGroupOrder)
                        .thenComparingInt(item -> pageOrder.getOrDefault(item.getPath(), 9999))
                        .thenComparing(NavigationVO::getPath));
        return result;
    }

    /**
     * @param tenant 当前可信企业
     * @return 全部注册页面合并企业覆盖后的配置；目录名称取独立目录配置
     */
    public List<com.code2knowledge.authorization.domain.vo.MenuSettingVO> settings(String tenant) {
        java.util.Map<String, com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO>
                groups = new java.util.HashMap<>();
        for (com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO group :
                groupSettings(tenant)) groups.put(group.getGroup(), group);
        List<com.code2knowledge.authorization.domain.vo.MenuSettingVO> result = new ArrayList<>(),
                overrides = settings.list(tenant);
        int order = 0;
        for (JsonNode menu : catalog.path("menus")) {
            com.code2knowledge.authorization.domain.vo.MenuSettingVO selected = null;
            for (com.code2knowledge.authorization.domain.vo.MenuSettingVO row : overrides)
                if (row.getPath().equals(menu.path("path").asText())) selected = row;
            String groupKey = selected == null ? menu.path("group").asText() : selected.getGroup();
            com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO group =
                    groups.get(groupKey);
            String groupTitle = group == null ? menu.path("groupTitle").asText() : group.getTitle();
            result.add(
                    new com.code2knowledge.authorization.domain.vo.MenuSettingVO(
                            menu.path("path").asText(),
                            selected == null ? menu.path("title").asText() : selected.getTitle(),
                            groupKey,
                            groupTitle,
                            menu.path("permission").asText(),
                            selected == null ? order : selected.getSortOrder(),
                            selected == null
                                    ? menu.path("visible").asBoolean(true)
                                    : selected.isVisible(),
                            selected == null ? 0 : selected.getRevision()));
            order++;
        }
        result.sort(
                java.util.Comparator.comparingInt(
                                (com.code2knowledge.authorization.domain.vo.MenuSettingVO item) -> {
                                    com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO
                                            group = groups.get(item.getGroup());
                                    return group == null ? 9999 : group.getSortOrder();
                                })
                        .thenComparingInt(
                                com.code2knowledge.authorization.domain.vo.MenuSettingVO
                                        ::getSortOrder)
                        .thenComparing(
                                com.code2knowledge.authorization.domain.vo.MenuSettingVO::getPath));
        return result;
    }

    /**
     * @param tenant 当前可信企业
     * @return 固定目录白名单与企业显示覆盖，按当前目录顺序返回
     */
    public List<com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO> groupSettings(
            String tenant) {
        List<com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO>
                result = new ArrayList<>(),
                overrides = settings.listGroups(tenant);
        for (JsonNode node : catalog.path("groups")) {
            com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO selected = null;
            String key = node.path("key").asText();
            for (com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO row : overrides)
                if (row.getGroup().equals(key)) selected = row;
            result.add(
                    new com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO(
                            key,
                            selected == null ? node.path("title").asText() : selected.getTitle(),
                            selected == null
                                    ? node.path("sortOrder").asInt()
                                    : selected.getSortOrder(),
                            selected == null
                                    ? node.path("visible").asBoolean(true)
                                    : selected.isVisible(),
                            selected == null ? 0 : selected.getRevision()));
        }
        result.sort(
                java.util.Comparator.comparingInt(
                                com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO
                                        ::getSortOrder)
                        .thenComparing(
                                com.code2knowledge.authorization.domain.vo.MenuGroupSettingVO
                                        ::getGroup));
        return result;
    }

    /**
     * 拒绝缺少基础读取/来源资格的悬空操作；依赖不是隐式赠予，用户必须显式确认整组动作。
     *
     * @param permissions 显式授权动作，不为空，未知动作由调用服务先拒绝
     * @throws ApiException 任一必要前置未选时400，不写入不完整角色
     */
    public void validate(List<String> permissions) {
        for (String code : permissions)
            for (JsonNode dependency : catalog.path("dependencies").path(code))
                if (!permissions.contains(dependency.asText()))
                    throw new ApiException(
                            400, "PERMISSION_DEPENDENCY", "所选操作缺少前置权限：" + dependency.asText());
    }
}
