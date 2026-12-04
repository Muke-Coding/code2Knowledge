package com.code2knowledge.authorization.service;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.code2knowledge.authorization.domain.vo.MenuSettingVO;
import com.code2knowledge.authorization.domain.vo.NavigationVO;
import com.code2knowledge.authorization.mapper.MenuSettingMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 资源入口归并的权限与配置回归；不访问数据库，不把目录可见性当来源分析授权。 */
class ResourceNavigationTest {
    /**
     * @param hiddenSystem 是否通过企业配置隐藏系统入口
     * @return 使用真实固定权限契约、模拟空数据库覆盖的目录服务
     * @throws Exception 固定契约无法加载时失败
     */
    private PermissionCatalogService catalog(boolean hiddenSystem) throws Exception {
        MenuSettingMapper mapper = mock(MenuSettingMapper.class);
        when(mapper.listGroups("tenant")).thenReturn(Collections.emptyList());
        when(mapper.list("tenant"))
                .thenReturn(
                        hiddenSystem
                                ? Arrays.asList(
                                        new MenuSettingVO(
                                                "/systems",
                                                "自定义系统",
                                                "resources",
                                                "资源管理",
                                                "catalog.read",
                                                0,
                                                false,
                                                1))
                                : Collections.emptyList());
        return new PermissionCatalogService(new ObjectMapper(), mapper);
    }

    /**
     * @param rows 当前身份可达导航，包括兼容路由
     * @param path 要检查的注册路径
     * @return 当前导航存在且可见时为true，缺失或隐藏为false
     */
    private boolean visible(List<NavigationVO> rows, String path) {
        for (NavigationVO row : rows) if (path.equals(row.getPath())) return row.isVisible();
        return false;
    }

    /**
     * @throws Exception 同时有目录与来源权时只保留系统入口，来源路由资格仍存在，否则失败
     */
    @Test
    void sharedEntryKeepsSourceRouteButRemovesDuplicateMenu() throws Exception {
        List<NavigationVO> rows =
                catalog(false).navigation(Arrays.asList("catalog.read", "source.read"), "tenant");
        assertTrue(visible(rows, "/systems"));
        assertFalse(visible(rows, "/sources"));
        assertTrue(rows.stream().anyMatch(row -> "/sources".equals(row.getPath())));
    }

    /**
     * @throws Exception 仅来源读取资格必须保留来源入口，不隐式赠予目录读取权限，否则失败
     */
    @Test
    void sourceOnlyMemberRetainsUsableEntry() throws Exception {
        List<NavigationVO> rows = catalog(false).navigation(Arrays.asList("source.read"), "tenant");
        assertTrue(visible(rows, "/sources"));
        assertFalse(visible(rows, "/systems"));
    }

    /**
     * @throws Exception 企业隐藏系统入口时来源仍有可见入口，不能因归并造成无路可走，否则失败
     */
    @Test
    void hiddenSystemConfigurationRestoresSourceEntry() throws Exception {
        List<NavigationVO> rows =
                catalog(true).navigation(Arrays.asList("catalog.read", "source.read"), "tenant");
        assertFalse(visible(rows, "/systems"));
        assertTrue(visible(rows, "/sources"));
    }
}
