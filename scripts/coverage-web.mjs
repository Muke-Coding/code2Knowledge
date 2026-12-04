/** Web浏览器覆盖率的本机配置；只记录应用源码，不收集API正文、CLI输出或依赖，未访问模块按零计入。 */
import MCR from 'monocart-coverage-reports';
import ts from 'typescript';
/** @returns 统一源码路径和本机报告配置；仅供隔离浏览器验收，不修改应用编译产物。 */
export function webCoverage() {
  return MCR({
    name: 'Code2Knowledge Web',
    outputDir: 'coverage/web',
    reports: ['v8', 'json-summary', 'console-summary', 'lcovonly'],
    entryFilter: (entry) =>
      /\/src\/.*\.(?:ts|tsx)(?:\?|$)/.test(entry.url) && !entry.url.includes('node_modules'),
    sourcePath: (path) => {
      const local = path.replace(/^.*(?:apps\/web\/)?src\//, 'apps/web/src/');
      return local.includes('/') ? local : 'apps/web/src/' + local;
    },
    sourceFilter: (path) => path.startsWith('apps/web/src/') && /\.(ts|tsx)$/.test(path),
    all: {
      dir: 'apps/web/src',
      filter: '**/*.{ts,tsx}',
      // 未加载的TS/TSX先转成可分析的JS，保持sourcemap以免把类型声明当成可执行语句。
      transformer: async (entry) => {
        const result = ts.transpileModule(entry.source, {
          fileName: entry.url,
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.ReactJSX,
            sourceMap: true,
            inlineSources: true,
          },
        });
        entry.source = result.outputText;
        entry.sourceMap = JSON.parse(result.sourceMapText);
      },
    },
  });
}
