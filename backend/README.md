# Java 后端

Java 21、Spring Boot 3、MyBatis XML、Flyway。默认诊断模式不连接业务库，`/actuator/health` 返回 UP 不能证明平台业务可用。使用 `pnpm dev:platform` 启动带数据库的本地平台。

- `identity`、`authorization`：认证、角色和动作权限。系统授权决定仓库范围；知识与证据另行授权。
- `runtime`、`task`、`analysis`、`mainbot`：设备配对、任务领取与租约、结果回传、工具调用和确认。Git 与模型执行在设备上完成。
- `candidate`、`review`、`knowledge`、`incremental`：候选校验、审核、发布快照、索引和增量更新。Web 与 MCP 读取已发布版本。
- `src/main/resources/mapper` 存放 SQL；`db/migration` 只追加新迁移。业务事务由入口服务管理。

在仓库根运行 `./mvnw -f backend/pom.xml verify` 检查格式、分层、单元测试和打包。先构建设备校验器，再运行 `pnpm test:platform` 验证隔离数据库中的业务流程。默认 Maven 验证不含平台集成测试。

完整环境和验证顺序见[贡献指南](../CONTRIBUTING.md)，生产部署见[平台部署](../deploy/platform/README.md)。
