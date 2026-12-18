# 参与 Code2Knowledge 开发

平台许可证尚未确定。提交变更前请先通过 Issue 讨论目标、复现步骤和验收条件，不要附企业源码、内部地址、账号、令牌或原始执行日志。

## 本地验证

使用 Node.js 22.16 或更高的 22.x、pnpm 10.28.2、JDK 21 和 Docker。首次构建需要访问依赖仓库和运行时下载源。

```sh
pnpm install --frozen-lockfile
pnpm verify
./mvnw -f backend/pom.xml verify
pnpm test:deployment
pnpm test:platform
pnpm exec playwright install chromium
pnpm test:e2e
```

`pnpm verify` 包含代码质量、构建、类型检查和 Node 测试。平台集成测试使用隔离数据库，依赖构建生成的设备校验器，避免并行清理或重建 `apps/runtime/dist`。浏览器测试自行启动 Web，先释放 15173 端口。模拟接口通过不能替代真实设备及模型联调。

## 提交变更

- 一次提交围绕一个问题，说明改动前后的行为、验证结果和未验证环境。修复缺陷时补充能复现原问题的回归用例。
- 共享协议修改源契约后重新生成并检查产物。已发布数据库迁移保持不变，新增迁移须验证旧数据升级。
- 遵循 [工程约定](AGENTS.md)。权限改动同时验证有权、无权和授权撤销。涉及知识发布时验证旧版本在失败时仍可读取。
- 私有部署配置、设备数据、模型、测试报告及离线包不提交。涉及敏感数据的问题通过仓库维护者认可的私密渠道报告，公开讨论只保留脱敏复现条件。

## 构建与分支边界

根目录 Wrapper 固定 Maven 3.9.11 并校验下载摘要。Windows 手动构建使用 `mvnw.cmd`，平台脚本同样使用 Wrapper。执行 `pnpm test:platform-ui` 可联调 Web 与隔离平台；测试环境与真实验收数据分开。

`main` 维护通用产品。企业目录认证、专用迁移与部署参数只在企业分支维护。通用修复先在主线验证，再同步并重跑企业登录与升级测试。开发流水记录留在 `.local/`，可发布变化记录在 [CHANGELOG](CHANGELOG.md)。

## 逆向内核追溯

`apps/runtime/package.json` 固定 `@code2knowledge/kernel@0.1.0`。发布元数据中的 [源码提交](https://github.com/Muke-Coding/code2knowledge-skill/tree/f785b2aa007c1c1086efd1b9bc64a718f2a66676/packages/reverse-kernel) 与 `pnpm-lock.yaml` 中的制品完整性摘要分别标识源码和安装包。访问独立仓库需要相应权限。升级时核对以下输出，更新锁文件，运行 `pnpm verify` 和 `pnpm test:platform`，验证旧产物仍可读取。

```sh
npm view @code2knowledge/kernel@0.1.0 repository gitHead dist.integrity --json
```
