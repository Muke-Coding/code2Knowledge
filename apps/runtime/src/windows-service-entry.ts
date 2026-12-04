/** Windows计划任务入口；只读取本人私有服务配置，为daemon设置最小环境，不加载交互shell或复制模型密钥。 */
import { readPrivate, privateDirectory } from './store.js';
import { dirname, isAbsolute } from 'node:path';
/** @returns 已设置必要设备目录与PATH；配置失败退出且不触发无限重启 @throws {Error} 非私有配置或字段不符合服务契约 */
async function run(): Promise<void> {
  const file = process.argv[2];
  if (!file || !isAbsolute(file)) throw new Error('服务配置缺失');
  privateDirectory(dirname(file));
  const value = JSON.parse(readPrivate(file)) as Record<string, unknown>;
  if (
    Object.keys(value).sort().join() !== 'entry,home,node,path' ||
    typeof value.home !== 'string' ||
    typeof value.path !== 'string' ||
    value.node !== process.execPath ||
    value.home !== dirname(file)
  )
    throw new Error('服务配置错误');
  // 保留OS识别、用户目录和临时目录；认证配置由CLI适配器独立读取，不继承任意API key。
  const allowed = new Set([
    'SYSTEMROOT',
    'WINDIR',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'TEMP',
    'TMP',
    'COMSPEC',
    'PATHEXT',
  ]);
  for (const key of Object.keys(process.env))
    if (!allowed.has(key.toUpperCase())) delete process.env[key];
  process.env.C2K_RUNTIME_HOME = value.home;
  process.env.PATH = value.path;
  await import('./service-entry.js');
}
try {
  await run();
} catch {
  process.exitCode = 0;
}
