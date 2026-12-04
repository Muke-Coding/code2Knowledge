/** 平台浏览器测试的统一入口；可选V8覆盖率在页面关闭前收集，包含测试显式创建的第二身份上下文。 */
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import MCR from 'monocart-coverage-reports';
/** 启用时仅写入本机应用源码覆盖率缓存；汇总由隔离测试脚本负责，失败测试不作为完整基线。 */
const report = MCR({
  outputDir: 'coverage/web',
  entryFilter: (entry) =>
    /\/src\/.*\.(?:ts|tsx)(?:\?|$)/.test(entry.url) && !entry.url.includes('node_modules'),
});
/**
 * 包装单个上下文的页面创建与关闭，确保登录跳转、刷新和第二身份窗口均被记录。
 * @param context 浏览器原生上下文，不含落盘身份；仅覆盖率模式调用
 * @returns 原生上下文，所有业务操作及关闭参数保持原样；收集失败向测试抛出
 */
function collectContext(context: BrowserContext): BrowserContext {
  const captures = new Map<Page, () => Promise<void>>();
  const newPage = context.newPage.bind(context);
  const closeContext = context.close.bind(context);
  context.newPage = async () => {
    const page = await newPage();
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    const closePage = page.close.bind(page);
    /** @returns 合并此页面历次导航的应用脚本命中；每页最多收集一次，失败不静默跳过。 */
    async function capture(): Promise<void> {
      if (!captures.has(page)) return;
      captures.delete(page);
      await report.add(await page.coverage.stopJSCoverage());
    }
    captures.set(page, capture);
    page.close = async (options) => {
      await capture();
      return closePage(options);
    };
    return page;
  };
  context.close = async (options) => {
    try {
      for (const capture of captures.values()) await capture();
    } finally {
      await closeContext(options);
    }
  };
  return context;
}
/** 复用原生测试生命周期；关闭覆盖率时不包装浏览器、不改变生产或测试的身份与请求。 */
export const test = base.extend({
  browser: [
    async ({ browser }, use) => {
      if (process.env.C2K_WEB_COVERAGE !== '1') {
        await use(browser);
        return;
      }
      const original = browser.newContext;
      browser.newContext = async (options) => collectContext(await original.call(browser, options));
      try {
        await use(browser);
      } finally {
        browser.newContext = original;
      }
    },
    { scope: 'worker' },
  ],
});
export { expect };

export type { Page, BrowserContext } from '@playwright/test';
