/** 契约与设备包的干净编译入口；移除本包旧dist，避免已删除模块继续打入分发包或覆盖率分母，不操作业务或设备目录。 */
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
/** 只允许两个工作区包的固定输出目录，拒绝用户路径和仓库根。 */
const projects = { runtime: '../apps/runtime/', contracts: '../packages/contracts/' };
const project = projects[process.argv[2]];
if (!project) throw new Error('仅支持runtime或contracts工作区的干净编译');
const directory = new URL(project, import.meta.url);
rmSync(new URL('dist/', directory), { recursive: true, force: true });
execFileSync(
  process.execPath,
  [
    fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
    '-p',
    fileURLToPath(new URL('tsconfig.json', directory)),
    ...(process.env.C2K_NODE_COVERAGE === '1' ? ['--sourceMap', '--inlineSources'] : []),
  ],
  { stdio: 'inherit' },
);
