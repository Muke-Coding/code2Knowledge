/** 分层覆盖率基线门禁；源码完整纳入分母，各语言单独核对，不以测试文件、依赖或总体平均掩盖缺口。 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
const baseline = JSON.parse(
  readFileSync(new URL('../verification/coverage-baseline.json', import.meta.url), 'utf8'),
);
const node = JSON.parse(
  readFileSync(new URL('../coverage/node/coverage-summary.json', import.meta.url), 'utf8'),
);
const web = JSON.parse(
  readFileSync(new URL('../coverage/web/coverage-summary.json', import.meta.url), 'utf8'),
);
/** @param report Istanbul格式报告 @param directory 源码目录相对路径 @returns 排除类型生成物和测试后的加权命中率；缺少任何源码条目即拒绝 @throws {Error} 报告缺项或分母为零时拒绝 */
function summarize(report, directory) {
  const paths = readdirSync(directory, { recursive: true }).filter(
    (name) =>
      /\.tsx?$/.test(name) &&
      !name.endsWith('.d.ts') &&
      !name.includes('.test.') &&
      !name.includes('.generated.') &&
      name !== 'test-http-server.ts',
  );
  const items = paths.map((name) => {
    const absolute = resolve(directory, name);
    const entry = Object.entries(report).find(([path]) => resolve(path) === absolute)?.[1];
    if (!entry) throw new Error(`覆盖率缺少源码：${join(directory, name)}`);
    return entry;
  });
  return Object.fromEntries(
    ['lines', 'branches', 'functions'].map((metric) => {
      const total = items.reduce((sum, item) => sum + item[metric].total, 0);
      if (total === 0) throw new Error(`覆盖率分母为空：${directory}/${metric}`);
      return [metric, (items.reduce((sum, item) => sum + item[metric].covered, 0) / total) * 100];
    }),
  );
}
const xml = readFileSync(
  new URL('../backend/target/site/jacoco/jacoco.xml', import.meta.url),
  'utf8',
);
/** @param type JaCoCo全局计数类型 @returns 最外层报告的真实百分比，0分母拒绝 @throws {Error} 缺少全局计数或未执行测试时拒绝 */
function javaRate(type) {
  const counters = [
    ...xml.matchAll(new RegExp(`<counter type="${type}" missed="(\\d+)" covered="(\\d+)"`, 'g')),
  ];
  const last = counters.at(-1);
  if (!last || Number(last[1]) + Number(last[2]) === 0) throw new Error('Java覆盖率缺少有效计数');
  return (Number(last[2]) / (Number(last[1]) + Number(last[2]))) * 100;
}
const results = {
  runtime: summarize(node, 'apps/runtime/src'),
  contracts: summarize(node, 'packages/contracts/src'),
  web: summarize(web, 'apps/web/src'),
  backend: { lines: javaRate('LINE'), branches: javaRate('BRANCH'), functions: javaRate('METHOD') },
};
const tests = JSON.parse(
  readFileSync(new URL('../.local/coverage-web-tests.json', import.meta.url), 'utf8'),
);
if (
  tests.stats.unexpected ||
  tests.stats.flaky ||
  tests.stats.skipped ||
  tests.stats.expected < baseline.minimumUiTests
)
  throw new Error('Web覆盖率必须来自无失败、无重试、无跳过的完整平台套件');
for (const [scope, metrics] of Object.entries(baseline.scopes)) {
  for (const [metric, minimum] of Object.entries(metrics)) {
    if (results[scope][metric] < minimum) throw new Error(`覆盖率低于基线：${scope}/${metric}`);
  }
}
console.log(JSON.stringify(results, null, 2));
