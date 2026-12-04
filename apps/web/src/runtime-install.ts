/** 设备下载入口的origin策略；与运行时保持HTTPS或数字回环HTTP，不在执行下载脚本后才验证来源。 */
/**
 * 判断页面是否可以提供立即执行的安装命令。
 * @param origin 页面origin，不得包含身份、路径、查询或片段。
 * @returns HTTPS或数字回环HTTP为true，非法地址和其他来源为false。
 */
export function runtimeInstallAllowed(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/' &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
