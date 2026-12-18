/** 工具工作区统一视觉令牌；采用中性表面、稳定阴影与单一蓝色强调，权限和状态语义不由装饰色决定。 */
import { theme as antdTheme, type ThemeConfig } from 'antd';
/** 全站复用AntD语义令牌；紧凑表格、清晰焦点与标准控件，不逐页另造主色。 */
export const platformTheme: ThemeConfig = {
  token: {
    colorPrimary: '#2563eb',
    colorLink: '#2563eb',
    colorText: '#182230',
    colorTextSecondary: '#475467',
    colorTextTertiary: '#6f6f79',
    colorTextPlaceholder: '#6f6f79',
    colorBgLayout: '#f7f8fa',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorBorder: '#dcdbe3',
    colorBorderSecondary: '#e6e9ef',
    borderRadius: 7,
    fontSize: 14,
    controlHeight: 34,
    controlOutline: 'rgba(37,99,235,.16)',
    controlOutlineWidth: 3,
    boxShadowSecondary: '0 14px 34px -20px rgba(25,31,44,.28)',
    fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif',
  },
  components: {
    Button: {
      fontWeight: 500,
      defaultShadow: 'none',
      primaryShadow: '0 1px 2px rgba(25,31,44,.12)',
    },
    Descriptions: { labelColor: '#475467' },
    Menu: {
      itemBg: 'transparent',
      subMenuItemBg: 'transparent',
      itemColor: '#475467',
      itemSelectedBg: '#f0f0f3',
      itemSelectedColor: '#182230',
      itemHoverBg: '#f5f6f7',
      itemHeight: 40,
      itemMarginInline: 6,
      itemBorderRadius: 8,
    },
    Table: {
      headerBg: '#f7f7f9',
      headerColor: '#475467',
      borderColor: '#e6e9ef',
      cellPaddingBlock: 12,
    },
    Tabs: { titleFontSize: 14, itemSelectedColor: '#2563eb', inkBarColor: '#2563eb' },
    Breadcrumb: { fontSize: 13, linkColor: '#475467', lastItemColor: '#182230' },
    Input: { activeBorderColor: '#2563eb', activeShadow: '0 0 0 3px rgba(37,99,235,.16)' },
    Select: { activeBorderColor: '#2563eb', activeOutlineColor: 'rgba(37,99,235,.16)' },
    Drawer: { colorBgElevated: '#ffffff', colorBorder: '#e6e9ef' },
  },
};
/** @param dark 是否启用深色 @returns 与页面CSS变量一致的Ant Design主题，不改变组件业务语义 */
export function appearanceTheme(dark: boolean): ThemeConfig {
  if (!dark) return platformTheme;
  return {
    ...platformTheme,
    algorithm: antdTheme.darkAlgorithm,
    token: {
      ...platformTheme.token,
      colorPrimary: '#8aa8ee',
      colorLink: '#a3baf1',
      colorText: '#ededf0',
      colorTextSecondary: '#a1a1ac',
      colorTextTertiary: '#8a8a94',
      colorTextPlaceholder: '#8a8a94',
      colorBgLayout: '#111114',
      colorBgContainer: '#141417',
      colorBgElevated: '#18181c',
      colorBorder: '#393940',
      colorBorderSecondary: '#26262b',
      controlOutline: 'rgba(138,168,238,.22)',
    },
    components: {
      ...platformTheme.components,
      Button: {
        ...platformTheme.components?.Button,
        colorPrimary: '#3567cc',
        colorPrimaryHover: '#3978e6',
        colorPrimaryActive: '#2563eb',
        primaryColor: '#ffffff',
      },
      Menu: {
        ...platformTheme.components?.Menu,
        itemColor: '#a1a1ac',
        itemSelectedBg: '#26262c',
        itemSelectedColor: '#ededf0',
        itemHoverBg: '#1c1c21',
      },
      Table: {
        ...platformTheme.components?.Table,
        headerBg: '#18181c',
        headerColor: '#a1a1ac',
        borderColor: '#26262b',
      },
      // 深色表面的激活文字不能继承浅色蓝，需保留正文级对比度。
      Tabs: {
        ...platformTheme.components?.Tabs,
        itemSelectedColor: '#8aa8ee',
        inkBarColor: '#8aa8ee',
      },
      Descriptions: { labelColor: '#a1a1ac' },
      Drawer: { colorBgElevated: '#141417', colorBorder: '#26262b' },
    },
  };
}
