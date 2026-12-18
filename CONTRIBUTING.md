# 参与 Code2Knowledge 开发

平台许可证尚未确定。提交变更前请先通过 Issue 讨论目标、复现步骤和验收条件，不要附企业源码、内部地址、账号、令牌或原始执行日志。

## 本地验证

使用 Node.js 22.16 或更高的 22.x、pnpm 10.28.2、JDK 21、Maven 和 Docker。首次构建需要访问依赖仓库和运行时下载源。

```sh
pnpm install --frozen-lockfile
pnpm verify
mvn -f backend/pom.xml verify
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
