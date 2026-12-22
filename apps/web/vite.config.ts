/** Web开发构建入口；代理仅用于本地API，分发包按二进制下载，避免静态服务把gzip归档当HTTP编码自动解压。 */
import { defineConfig, type ViteDevServer, type PreviewServer } from 'vite';
import react from '@vitejs/plugin-react';
import { createReadStream, statSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
/**
 * 为已构建公共安装包提供原样下载；仅处理白名单平台归档及摘要路径，不接受任意文件路径或设备凭证。
 * @param server 开发或预览服务器，不能用于生产认证
 * @returns 注册中间件，无业务返回；不存在的包继续走标准404路径
 */
function runtimeDownloads(server: ViteDevServer | PreviewServer): void {
  server.middlewares.use((request, response, next) => {
    // 固定白名单防止目录穿越；公共安装文件不携带用户或模型配置。
    const name = request.url?.split('?')[0];
    if (
      !['GET', 'HEAD'].includes(request.method ?? '') ||
      !/^\/downloads\/c2k-runtime(?:(?:-(?:darwin|linux)-(?:arm64|x64))?\.(?:tar\.gz|sha256)|-win-(?:arm64|x64)\.(?:zip|sha256))$/.test(
        name ?? '',
      )
    ) {
      next();
      return;
    }
    const file = resolve(server.config.publicDir, '.' + name);
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      next();
      return;
    }
    response.setHeader(
      'Content-Type',
      name!.endsWith('.zip')
        ? 'application/zip'
        : name!.endsWith('.gz')
          ? 'application/gzip'
          : 'text/plain; charset=utf-8',
    );
    response.setHeader('Content-Length', size);
    response.setHeader(
      'Content-Disposition',
      'attachment; filename="' + name!.split('/').pop() + '"',
    );
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(file);
    stream.on('error', () => response.destroy());
    stream.pipe(response);
  });
}
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'validation-schema-metadata',
      enforce: 'pre',
      /** @param id 原生JSON模块位置 @returns 生产运行时不使用说明元数据；所有约束和源契约文档保留，不改变校验结果 */
      load(id) {
        if (!/\/packages\/contracts\/(?:src|dist)\/platform\.schema\.json$/.test(id)) return;
        return JSON.stringify(JSON.parse(readFileSync(id, 'utf8')), (key, value: unknown) =>
          (key === 'description' || key === '$comment') && typeof value === 'string'
            ? undefined
            : value,
        );
      },
    },
    {
      name: 'runtime-downloads',
      configureServer: runtimeDownloads,
      configurePreviewServer: runtimeDownloads,
    },
  ],
  // 直接输出 UTF-8，减少中文界面文案的转义开销。
  esbuild: { charset: 'utf8' },
  build: {
    target: 'es2022',
    manifest: true,
    rollupOptions: {
      output: {
        // 只提取明确命中的稳定依赖，不把懒加载页面的AntD组件捆绑到首次登录。
        onlyExplicitManualChunks: true,
        // 合并可安全共用的细碎组件，减少跨页重复导入与 HTTP 请求，保留按路由懒加载。
        experimentalMinChunkSize: 64000,
        /** @param id Rollup解析后的模块绝对标识 @returns 已实现稳定依赖组；undefined保留按需拆分，不加入业务模块 */
        manualChunks(id) {
          if (id.includes('/packages/contracts/') && id.endsWith('.json')) return 'validation';
          if (!id.includes('/node_modules/')) return;
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/\/node_modules\/(react-router|react-router-dom)\//.test(id)) return 'react';
          if (/\/node_modules\/(@ant-design\/icons|@ant-design\/icons-svg)\//.test(id))
            return 'icons';
          if (/\/node_modules\/ajv\//.test(id)) return 'validation';
        },
      },
    },
  },
  server: {
    port: 15173,
    strictPort: true,
    proxy: {
      '/mcp': 'http://127.0.0.1:18080',
      '/api': 'http://127.0.0.1:18080',
      '/runtime': 'http://127.0.0.1:18080',
      '/actuator/health': 'http://127.0.0.1:18080',
    },
  },
});
