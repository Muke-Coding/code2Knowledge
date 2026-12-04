/** Node覆盖率入口；先干净编译契约与运行时并仅为本轮生成源映射，测试和第三方依赖不计入业务覆盖率。 */
import { run } from './process.mjs';
const env = { ...process.env, C2K_NODE_COVERAGE: '1' };
let status = await run('pnpm', ['--filter', '@c2k/contracts', 'build'], env);
if (status === 0) status = await run('pnpm', ['--filter', '@c2k/runtime', 'build'], env);
if (status === 0)
  status = await run(
    'pnpm',
    ['exec', 'c8', '--config', 'verification/coverage-node.json', 'pnpm', 'test'],
    env,
  );
process.exitCode = status;
