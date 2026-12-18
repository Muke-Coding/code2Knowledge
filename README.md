# Code2Knowledge

## 项目简介

面向企业私有化部署的代码业务知识逆向平台，将多个系统的代码与资料转化为可追溯、可审核、可检索的业务知识库。

平台下发逆向任务，接入设备使用本机 Git 权限和 Agent CLI 执行，结果回传后审核、发布，再通过 Web 或 MCP 提供知识服务。平台不拉取和存储完整源码仓库，保存知识产物、映射、必要证据片段及 Agent 执行输出。

## 技术架构

| 层级 | 技术与职责 |
| --- | --- |
| Web | React、TypeScript、Ant Design；任务操作、审核和知识检索 |
| 后端 | Java 21、Spring Boot 3、MyBatis XML、Flyway；权限、任务调度、版本与发布管理 |
| 设备运行时 | TypeScript、内置 Node.js 22；拉取代码、处理资料、调用 CLI、校验与回传产物 |
| 共享逆向内核 | `@code2knowledge/kernel@0.1.0`；与独立 Skill 共用知识契约和产物校验能力 |
| 数据存储 | PostgreSQL 17、可选 pgvector；知识原包使用本地目录或 S3 兼容存储 |
| 对外服务 | Web 检索、MCP Streamable HTTP；按发布版本和消费权限访问 |

设备通过任务领取、心跳和租约与平台交互。Git 凭证和模型配置留在设备，浏览器刷新不影响后台任务；平台按权限展示可读的 Agent 流式事件并支持刷新恢复；原始协议诊断保留在设备。

## 项目目录结构

```text
apps/
  web/              Web 界面
  runtime/          独立设备 CLI、后台服务及任务执行器
backend/            Java 后端、MyBatis XML 与 Flyway 迁移
deploy/             Docker部署、持久化与可选向量模型服务
packages/
  contracts/        平台与运行时共享契约
scripts/            开发、构建、分发与质量检查脚本
verification/       工程检查、契约测试和浏览器验收
AGENTS.md           开发约定
CONTRIBUTING.md     贡献与验证说明
SECURITY.md         安全说明
```

本地构建与验证见[贡献指南](CONTRIBUTING.md)。[共享内核版本与源码](CONTRIBUTING.md#逆向内核追溯)在独立 Skill 仓库维护，平台通过固定版本的 npm 包依赖，不包含 Skill 交互向导。

## 支持的能力

- **私有化部署**：[Docker Compose 部署](deploy/platform/README.md)，支持初始化、健康检查、持久化、可选内置向量服务和本地一致性备份。
- **权限管理**：成员、角色、动作权限、菜单配置，系统授权覆盖关联仓库，知识和证据独立授权。
- **设备接入**：配对、CLI 自动发现、系统服务、撤销与删除；提供 macOS、Linux、Windows 分发包。
- **逆向工单**：多仓库与资料、分支和可选路径范围、草稿、就绪检查、执行、取消与失败重试。
- **设备执行**：使用本机 Git 权限拉取代码，选择本机资料目录；支持 Claude Code、Codex 通过 ACP 执行，OpenCode、CodeBuddy 目前仅支持发现。
- **Agent 会话**：选择设备与 Claude/Codex 后统一使用 ACP v1，无需选择协议；旧驱动已移除，失败不自动切换。ACP 实现覆盖 macOS/Linux/Windows，Windows/Linux 实机待验；Keychain-only 身份需配置受支持的文件身份或专用模型配置。
- **知识治理**：候选查看与导入、自己审核或指定审核人、多包快照发布、包内更新、回滚及停止提供；已发布知识按目录导出 ZIP。
- **[增量逆向](deploy/platform/incremental.md)**：按已发布知识包检查分支变化，支持批量更新、定时检查、GitLab 推送和 Main Bot 确认。新成果经人工审核后发布至原包。
- **GitLab 知识协作**：从固定提交导入 Skill 知识并进入审核发布；已发布包回写独立分支，按包隔离目录，凭证由部署端管理。
- **检索服务**：关键词与向量混合检索、跨库搜索、结构化关联；向量索引独立构建，支持内网兼容端点及主流官方适配。MCP 支持范围内跨库搜索、知识读取、业务流程与包内代码映射查询。

真实模型质量、嵌入召回和 Office/PDF 转换仍需专项验收；Windows、Linux 尚未完成实机验收。未配置嵌入服务时使用关键词与结构化检索。

## 未来扩展

- 完善企业身份集成、共享设备治理与规模化任务调度。
- 增强跨系统业务依赖识别和知识变更影响分析。
- 扩展 Agent CLI 与资料解析适配，提升多平台兼容性和模型质量验证。
- 基于现有知识权限与检索接口增加在线问答。
- 完善私有化部署、监控、备份恢复及独立企业扩展边界。

以上为后续方向，不代表已交付能力。平台许可证尚未确定，独立 Skill 与共享内核保留各自许可。
