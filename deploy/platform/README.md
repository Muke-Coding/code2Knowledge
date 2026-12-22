# 平台私有化部署

面向单实例 Docker 部署。设备继续独立接入，不在平台容器运行 Agent 或拉取仓库。需要 Docker Engine/Desktop、Docker Compose v2（支持 `up --wait`）及 Python 3.10+；源码构建在镜像内完成，不要求宿主安装 Java、Node、Maven。首次构建需要镜像源、Maven、npm、Node 官方分发源；模型权重不自动下载。

## Ubuntu 24.04 LTS 从零部署

以下适用于干净服务器，使用 Docker 官方 apt 仓库（https://docs.docker.com/engine/install/ubuntu/）。已有 Docker/containerd 的宿主先核对官方冲突包清单和现有服务，勿直接卸载生产依赖。

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl git python3
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker run --rm hello-world
sudo docker compose version
```

下面统一使用 sudo 运行部署工具，避免私有状态目录的所有权混用。无需安装宿主 Java、Node 或 Maven。

```sh
git clone https://github.com/Muke-Coding/code2Knowledge.git
cd code2Knowledge
sudo python3 deploy/platform/deploy.py init
sudoedit deploy/platform/state/.env
sudo python3 deploy/platform/deploy.py build
sudo python3 deploy/platform/deploy.py up
sudo python3 deploy/platform/deploy.py check
```

首次保留默认回环监听。若从个人电脑访问，在个人电脑执行（替换 SSH 用户和服务器地址）：

```sh
ssh -N -L 8080:127.0.0.1:8080 ubuntu@服务器地址
```

然后打开 `http://127.0.0.1:8080`。初始账号为 `admin`，密码在服务器私有 `.env` 的 `C2K_BOOTSTRAP_PASSWORD`，只在本机编辑器查看。设备接入前须配置设备实际可达的平台地址，SSH 本地转发仅用于首次浏览器验收。

正式使用应提供企业域名及 HTTPS 反向代理，设置 `C2K_COOKIE_SECURE=true` 后重新 `up`。如改成 `0.0.0.0` 监听，只在受控内网开放；Docker 发布端口可能绕过 UFW 的常规规则，须配合上游防火墙或 Docker 支持的过滤链。不要直接将 HTTP 8080 暴露公网。

首次部署默认包含数据库、Web、后端和本地对象持久卷；不会自动安装向量权重。需要内置向量服务时按下文准备权重并启用 `--embedding`，也可在模型配置接入企业现有向量模型。

## 首次部署

在仓库根目录执行：

```sh
python3 deploy/platform/deploy.py init
# 在本机私有编辑器查看 deploy/platform/state/.env，按需修改监听地址、端口和企业名称。
python3 deploy/platform/deploy.py build
python3 deploy/platform/deploy.py up
python3 deploy/platform/deploy.py check
```

默认地址 `http://127.0.0.1:8080`，账号 `admin`。随机初始密码保存在 `deploy/platform/state/.env` 的 `C2K_BOOTSTRAP_PASSWORD`，不会打印到日志。初始化可重复执行，不覆盖现有密码；变更该环境值不能重置已存在管理员密码。首次登录后在个人中心修改密码。

`build` 只构建，不启动；`up` 只使用已构建/预先加载的镜像。所有命令支持 `--state /absolute/private-directory` 和 `--project customer-name`。同机多个实例必须使用不同项目、端口、私有目录，并使用明确版本镜像，避免升级时覆盖其他实例镜像。

源码构建使用上下文白名单，默认状态与自定义部署私有目录不会进入镜像；脚本拒绝把state放在apps/backend等构建源码树内。

私有目录默认0700、配置与备份0600（POSIX）。Windows宿主请使用 `python` 替代 `python3`，并由部署管理员收紧目录ACL；Windows宿主部署尚未实机验收。服务运行在Linux容器中，数据库和平台卷持久化，不映射宿主代码或设备目录。

## 配置

私有 `.env` 使用 `KEY=value` 的字面形式；普通值不支持引号、插值或命令替换；`C2K_GITLAB_TOKENS`例外允许严格校验的JSON对象。脚本以该文件为唯一部署配置，不继承shell中的C2K同名参数。

| 配置                                  | 默认/作用                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `C2K_BIND_ADDRESS` / `C2K_HTTP_PORT`  | `127.0.0.1` / `8080`，默认只本机访问                                                             |
| `C2K_TENANT_NAME`                     | 初始化企业名称，后续启动不重命名已有企业                                                         |
| `C2K_COOKIE_SECURE`                   | 默认 `false`，外部HTTPS部署应设 `true`                                                           |
| `C2K_DATABASE_PASSWORD`               | 初始化随机生成；不能直接修改已有数据库卷的密码                                                   |
| `C2K_BOOTSTRAP_PASSWORD`              | 仅首次引导管理员使用                                                                             |
| `C2K_BACKEND_IMAGE` / `C2K_WEB_IMAGE` | 默认 `code2knowledge/backend:local`、`code2knowledge/web:local`；正式交付改成不可变版本标签/摘要 |
| `POSTGRES_IMAGE`                      | `pgvector/pgvector:0.8.1-pg17`；不要直接跨PostgreSQL主版本升级旧卷                               |
| `C2K_CANDIDATE_STORAGE`               | 默认 `local`，对象在平台数据卷；也支持 `s3`                                                      |

外部访问推荐在宿主回环入口前放TLS反向代理，不直接暴露数据库或后端。代理应保留Host、支持长连接和至少9MiB请求体，MCP路径关闭响应缓冲。内层Nginx不信任来自客户端的转发协议，覆盖为自身scheme；客户端IP由Nginx覆盖转发头，Tomcat仅解析私网代理，避免不同用户共用登录限流。若另加外层代理，需要管理员显式配置可信代理的real_ip规则，否则限流按该外层代理IP；禁止信任任意客户端转发头。当前不提供OIDC或由代理自动代入用户身份。不要把未加密HTTP入口发布到公网。

### 对象存储

本地对象存储无需额外配置，存储在 `${project}_platform` 卷的 `/objects`。平台模型配置及其私有密钥文件保存在同卷 `/embedding`；导出临时文件只在容器tmpfs，响应关闭后清理。

使用已有S3兼容服务时，在私有 `.env` 配置下列项，然后重新运行 `up`：

```dotenv
C2K_CANDIDATE_STORAGE=s3
C2K_S3_ENDPOINT=https://object-storage.internal.example
C2K_S3_REGION=us-east-1
C2K_S3_BUCKET=code2knowledge
C2K_S3_ACCESS_KEY=由运维填写专用访问身份
C2K_S3_SECRET_KEY=由运维填写专用密钥
```

桶需预先创建，凭证限定专用桶；不要把凭证放进命令行或Git。更改存储模式不会迁移已有对象。S3版本控制、备份与数据库一致性由运维统一安排；本部署不自动创建MinIO或授予全桶权限。

### 登录方式与首位LDAP管理员

登录方式由部署私有 `.env` 控制，至少启用一种。默认启用本地登录；LDAP开关未填写时按是否配置LDAP地址判断，升级不自动关闭已有本地入口。

仅LDAP登录（来伊份部署）：

```dotenv
C2K_LOCAL_LOGIN_ENABLED=false
C2K_LDAP_LOGIN_ENABLED=true
C2K_LDAP_URL=ldaps://企业目录地址:636
```

若企业目录仅提供LDAP明文内网连接，需运维确认网络条件后显式配置 `C2K_LDAP_ALLOW_PLAINTEXT=true`；不会自动降级连接。修改后使用 `release.py up --state <部署state目录> --project code2knowledge` 重建容器，再执行 `check`。仅重启进程不会应用Compose环境变更。

关闭的登录方式在后端同样拒绝，已有对应方式的浏览器会话不能继续使用。仅一种方式时登录页不显示切换器。启用本地登录时，受保护的 `admin` 账号始终具备本企业全部权限，密码仍使用原密码。

首次切到仅LDAP模式后，**第一个成功通过企业认证的有效用户**会获得内置管理员角色（已有LDAP成员也适用），其余首次开通成员为操作员。部署运维需安排指定管理员先登录，避免将首登机会交给其他用户。认领在企业锁内串行且只执行一次，重启、反复切换开关或撤销该成员管理员角色均不会再次赠权。既有用户、数据归属和原有角色分配不变，不自动把所有LDAP用户升级为管理员。

紧急恢复本地入口：设置 `C2K_LOCAL_LOGIN_ENABLED=true` 后执行上述 `up`，使用原 `admin` 密码登录处理；不会重置密码，也无需删除LDAP认领记录。

### 系统内置向量模型（可选）

把已核对许可和版本的完整模型权重放进 `deploy/platform/state/models/<模型ID>/`。多个可选模型及目录结构见 [模型部署说明](../local-embedding/README.md)。也可在私有 `.env` 设置 `C2K_MODEL_DIRECTORY=/absolute/models`。不存在的宿主目录会拒绝启动，不会自动建空目录冒充已安装模型。

```sh
python3 deploy/platform/deploy.py build --embedding
python3 deploy/platform/deploy.py up --embedding
python3 deploy/platform/deploy.py check --embedding
```

嵌入服务与后端共享网络命名空间，使用容器内回环 `127.0.0.1:19090`，不开放宿主推理端口、不放宽平台HTTPS端点门禁。启用服务后仍需在Web“模型配置”选择已安装模型，真实验证并保存，随后在知识库设置重建向量索引。服务健康不等于模型安装、推理或召回质量通过。

使用其他模型不需要启用embedding profile，由Web模型配置管理真实端点和专用凭证。运行时Agent模型仍只在设备配置。

## 运行、停止与升级

```sh
python3 deploy/platform/deploy.py status
python3 deploy/platform/deploy.py check
python3 deploy/platform/deploy.py backup
python3 deploy/platform/deploy.py down
```

启用了内置模型时，在以上命令加 `--embedding`。停止不删除数据卷，脚本没有重置/清库命令。启停和备份在Docker守护进程按项目互斥；进程被强制终止后若留下 `<project>-deploy-lock` 容器，请先确认没有部署操作仍在运行，再由管理员删除该锁容器，禁止自动抢锁。模型目录丢失不阻断status/down等维护命令。运行失败的原始诊断仅保存在私有状态目录 `diagnostic.log`，可能包含环境信息，不应上传工单。公开提示仅给失败退出码。

升级先备份，检出已审核的发布版本并构建，再执行 `up`（内置模型加 `--embedding`）。前后端标签建议同步使用明确版本，Flyway随后端启动自动迁移。单实例更新有短暂中断；内存会话会失效，需要重新登录，运行中的设备任务按现有租约规则处理，应在任务空闲时升级。

数据库迁移不承诺向后兼容；不能只切旧镜像声明回滚成功。保留原镜像及完整备份，涉及不兼容迁移时在隔离项目恢复备份、验证后切换入口。不要对原卷直接降级。

## 备份与恢复

`backup` 仅对默认本地对象存储提供一致性备份：短暂停止当前运行的Web、后端和可选向量服务，保留数据库运行；导出 `pg_dump -Fc`、平台卷和私有配置。成功后生成 `complete.json`，并恢复原先运行的服务。没有完成标记的目录不视为完整备份；失败也会尝试恢复原服务。

备份位于 `state/backups/<UTC时间-随机后缀>/`，包含密码、模型密钥和知识正文，应离线加密保存。模型权重只读挂载，不包含在备份里；按固定版本另行保留。备份前会核对实际后端容器的存储配置，配置漂移时拒绝停写；外部S3模式拒绝给出虚假的完整备份，应停写后同步备份数据库、平台配置卷及外部桶。

恢复应在**新Compose项目、新数据卷、新端口**演练，避免覆盖现有数据。以下命令在仓库根执行；先确认备份存在 `complete.json`：

```sh
# 将备份.env复制到新私有目录，并改HTTP端口及恢复用镜像版本；文件权限600、目录700。
python3 deploy/platform/deploy.py init --state /absolute/restore-state --project c2k-restore
# 用备份.env替换新生成配置后，在私有终端执行以下固定参数命令。
```

本工具不提供自动覆盖恢复。人工使用同一项目和私有配置启动空数据库，然后导入：

```sh
docker compose --project-name c2k-restore --env-file /absolute/restore-state/.env -f deploy/platform/compose.yaml up -d --wait postgres
docker compose --project-name c2k-restore --env-file /absolute/restore-state/.env -f deploy/platform/compose.yaml exec -T postgres pg_restore -U code2knowledge -d code2knowledge --exit-on-error < /absolute/backup/database.dump
docker compose --project-name c2k-restore --env-file /absolute/restore-state/.env -f deploy/platform/compose.yaml run --rm --no-deps -T --user 10001:10001 --entrypoint tar backend --no-same-owner -C /data -xzf - < /absolute/backup/platform.tar.gz
python3 deploy/platform/deploy.py up --state /absolute/restore-state --project c2k-restore
```

恢复目标数据库必须为空，平台卷必须为新卷；命令不使用 `--clean` 或删除卷。确认登录、知识目录、文件导出、索引状态和MCP读取后再切换入口。恢复的模型凭证只用于原受控部署边界，不跨客户复用。

## 交付验收

1. `check`通过；浏览器登录，刷新和知识库深链接正常，未登录API拒绝业务读取。
2. 创建测试系统、接入测试设备；安装链接可下载当前系统架构的运行时并校验摘要。
3. 导入合成知识包，审核、发布、目录预览和ZIP导出，确认对象持久化。
4. 重新创建应用容器后，账号、知识和模型设置保留；设备凭证保留数据库中，旧浏览器会话需重新登录。
5. 可选内置模型真实验证/保存、构建索引、执行语义检索；MCP专用身份仅访问已授权知识。
6. 在隔离项目恢复一致性备份，再核对同一知识文件和检索结果。

健康检查、合成产物验收和真实设备/模型质量分别记录。当前不提供高可用、跨节点会话、自动证书或自动数据库主版本升级。

## GitLab 知识接入与回写

GitLab 保存协作版本，平台继续以不可变对象快照提供审核、发布、索引与 MCP；平台只通过 GitLab API 读取选定目录的知识文件，不 clone 业务源码。先将历史 Skill 产物整理为可校验的独立知识根，根下包含 `ontology/domains/graph/mappings/rules`；README 等无关普通文件不读取，符号链接和子模块拒绝接收。沿用候选单包契约：最多128个知识文件、256个ZIP条目、每文件4MiB、总解包8MiB；不代表逆向任务或日志限制。

部署管理员准备私有 JSON 文件，环境变量 `C2K_GITLAB_PROFILES_FILE` 指向容器内绝对路径，例如 `/data/gitlab/profiles.json`。缺省为空时不启用任何连接；修改连接清单后重启后端。连接 ID 永久对应同一实例，换实例使用新 ID，避免历史追溯歧义。

```json
[
  {
    "id": "enterprise-knowledge",
    "name": "企业知识仓库",
    "tenantId": "当前部署的企业UUID",
    "url": "https://gitlab.example.com",
    "writeEnabled": false
  }
]
```

`tenantId` 使用数据库 `c2k_tenant.id`，不能填名称。URL 是受信任 GitLab 实例根（支持相对部署路径），不含项目、查询或凭证；HTTPS 证书须由 JVM 信任，禁止跳过证书校验。数字回环 HTTP 只用于本机隔离测试。

使用项目专用 access token：只导入需 `read_api`，回写需 `api` 且拥有目标项目建分支/写提交权限，并将 `writeEnabled` 改为 `true`。这里调用 REST API，不能用仅有 `read_repository/write_repository` 的 Git 凭证或 Deploy Token 代替。

令牌仅从后端环境变量 `C2K_GITLAB_TOKENS` 读取，不再支持 `tokenFile`。值为连接ID到令牌的单行JSON对象，支持多连接独立令牌。在服务器私有编辑器修改state/.env，不放命令参数、Web或聊天：

```dotenv
C2K_GITLAB_PROFILES_FILE=/data/gitlab/profiles.json
C2K_GITLAB_TOKENS={"enterprise-knowledge":"替换为GitLab令牌"}
```

上例中文占位必须替换；令牌仅接受ASCII字母、数字、下划线、点和短横线。不要在整个JSON外再加引号。连接JSON保留id/name/tenantId/url/writeEnabled五个字段，删除旧tokenFile字段。JSON文件归10001:10001、0600，目录0700；令牌只存服务器私有.env（0600），容器环境及备份也包含秘密，禁止分享docker inspect原文。修改令牌后执行新版release.py up重建容器，单纯restart不更新环境。

文件放入持久卷的示例（源配置由管理员私下准备）：

```sh
docker exec --user 0 code2knowledge-backend-1 sh -c 'mkdir -p /data/gitlab && chown 10001:10001 /data/gitlab && chmod 700 /data/gitlab'
docker cp /私有路径/profiles.json code2knowledge-backend-1:/data/gitlab/profiles.json
docker exec --user 0 code2knowledge-backend-1 sh -c 'chown 10001:10001 /data/gitlab/profiles.json && chmod 600 /data/gitlab/profiles.json'
```

从旧版迁移时，先准备新JSON和.env，再安装本次新版release.py并执行后端包upgrade；旧deploy.py不支持令牌JSON。无GitLab连接时不必设置该变量。启动发现连接缺少令牌、旧tokenFile字段或令牌格式非法会拒绝启动，错误不回显令牌。完成验证后可删除旧令牌文件。HTTPS证书必须可信，不关闭TLS校验。

- 配置：知识库 → 打开集合 → 知识库设置 → GitLab。选择部署连接、数字项目 ID、基线分支、知识目录，保存关联并点击“测试连接”，确认项目与分支只读可访问；该检查不证明写权限。需要 `knowledge.grant`；修改使用乐观版本保护。
- 导入：知识库 → 导入知识库 → GitLab 知识仓库 → 选择已关联集合 → 扫描知识目录 → 按需加载后续目录页 → 多选目录并检查 → 关联有分析权的平台仓库/资料 → 导入选中目录。每个目录独立生成候选；校验失败可独立处理，导入失败只重试未成功项，不回滚其他目录。需 `candidate.import`、`source.analyze`、`knowledge.evidence.read`，并同时具有该集合 KNOWLEDGE/EVIDENCE 授权；导入每项来源仍须当前系统分析授权。管理员全资源能力沿用既有规则。检查和提交固定同一完整 commit，分支推进不改变本次导入；同人、配置版本、commit、知识目录和映射重复提交复用原候选。刷新会清空浏览器扫描/选择状态，已成功候选及回执保留；重新扫描相同commit及映射可幂等恢复，跨固定版本不视为同一批。
- 治理：导入者继续预览、提交审核、审核确认、选择集合与包并发布；不会把 GitLab 文件视为已审核，不自动触发索引或开放 MCP。发布后复用既有关键词、向量索引及独立知识授权。
- 回写：知识库设置 → GitLab → 选择已发布包 → 回写并确认。页面入口需要 `knowledge.grant`；回写接口另需 `knowledge.publish`、`knowledge.evidence.read` 和集合两项 ACL。原始知识包及必要证据写入 `<知识目录>/packages/<稳定包ID>`；其他包、已有 Skill 文件和基线分支保持原样。独立分支格式 `c2k/<包ID>/<发布ID>-<配置版本>`；基线内容相同则创建指向基线的分支，不制造空提交。用户在 GitLab 检查和合并，本版不自动创建 MR 或合并。
- 恢复：相同发布版本与配置可重试；已存在分支必须与完整包一致，否则409拒绝覆盖。远端写入与平台回执不是跨系统原子事务，网络中断或权限/配置变化可能出现“GitLab已有分支、平台尚无成功回执”；先查看独立分支，保持同版重试，禁止强推。成功历史保留当时连接 ID、项目、目录、分支及 commit，配置变更不改历史。停用关联不删除已导入或已发布知识。

GitLab传输使用四路有界读取，每个HTTP请求独立30秒超时，Web等待最多5分钟；失败不自动重跑，不影响已发布知识。当前不支持 Git LFS 知识正文、自动双向同步、Webhook 自动发布、任意源码读取。多目录批量导入逐根执行，不将多个知识根合并成一个候选。企业 GitLab 的网络、证书、凭证与具体版本必须在客户内网实测。

### 历史Skill产物迁移

本地迁移不修改或推送原仓库。更新并构建 contracts/runtime 后，在仓库根执行（输出目录须不存在，且与源仓库目录互不包含）：

```sh
node apps/runtime/dist/history-prepare.js /绝对路径/知识仓库 /绝对路径/迁移输出
```

工具发现独立五类知识根，编号目录保存 original.zip、migration.zip；只有通过完整平台校验的目录才生成 import.zip。report.json 记录原包/迁移包SHA256、降级数量与脱敏问题定位。confirmed/rejected统一恢复pending，保留原包供审计；不修改VERIFIED核验状态、不伪造来源commit、不修造映射路径。通过后使用“导入知识库 → ZIP”上传import.zip并逐项映射来源，再走现有审核发布。迁移失败项独立阻断，不影响其他根；禁止把migration.zip当作已通过文件。YAML格式可能因序列化变化，原字节以original.zip为准。该工具不自动关联GitLab连接或将迁移副本写回远端。

## 推荐：内网离线镜像升级

生产服务器不再执行源码构建。构建机和服务器需Docker Engine 28+（支持按平台检查/导出镜像）、Docker Compose v2及Python 3.10+；构建机另需Buildx和完整依赖网络。当前入口用于接管已有部署，不自动初始化空实例。默认日常更新包仅包含前后端；首次接管使用完整包，包含数据库、前后端和CPU向量服务。模型权重与GitLab凭证单独安装一次，不随发布分发。

构建机在干净、已通过工程检查的提交执行（服务器为x86_64时使用amd64）：

```sh
# 日常应用更新：仅前端和后端
python3 deploy/platform/release.py pack --version 2026.12.15-2 --output /absolute/output/code2knowledge-app-2026.12.15-2.tar.gz

# 仅前端发生变化时；后端同理使用 --services backend
python3 deploy/platform/release.py pack --version 2026.12.15-2 --services web --output /absolute/output/code2knowledge-web-2026.12.15-2.tar.gz

# 向量推理软件独立升级，不携带模型权重
python3 deploy/platform/release.py pack --version 2026.12.15-2 --services embedding --output /absolute/output/code2knowledge-embedding-2026.12.15-2.tar.gz

# 首次离线接管或本机缺少基础镜像
python3 deploy/platform/release.py pack --version 2026.12.15-2 --full --output /absolute/output/code2knowledge-full-2026.12.15-2.tar.gz
```

生成归档、SHA256文件、可读manifest清单和独立release.py启动入口。按服务选择打包，不自动推断代码变更，也不是Docker镜像层差分；每个选中服务仍携带完整镜像。`--reuse-images`仅用于复用已经构建验证的同版本目标架构镜像，不重新构建。只从可信交付方取得这三份文件；清单摘要校验用于发现损坏，不是数字签名或不可信发布者的认证。不要上传state或私密配置。镜像构建会运行现有构建检查，但打包成功不代表完整业务验收。

将三份文件上传堡垒机目录，先校验外层归档：

```sh
cd /tmp/kxh
sha256sum -c code2knowledge-2026.12.15-1.tar.gz.sha256
install -d -m 755 /opt/code2knowledge
install -m 755 release.py /opt/code2knowledge/release.py
python3 /opt/code2knowledge/release.py upgrade /tmp/kxh/code2knowledge-2026.12.15-1.tar.gz --state /root/code2Knowledge/code/code2Knowledge/deploy/platform/state --embedding
```

新格式部分包必须配套上传并安装新版release.py；新入口也支持旧完整包。未携带的服务沿用原配置，要求对应目标架构镜像已在本机存在，缺失时在加载和备份前报错；此时使用完整包或先安装缺少的服务包。日常更新无需重传模型权重。

升级自动校验包内文件和镜像架构、仅导入随包镜像、取得原项目锁、创建一致性备份、更新镜像版本、禁止构建和拉取、启动并健康检查。必须沿用原project（默认code2knowledge）和原state路径；首次启用内置模型前先安装完整权重到state/models。embedding选择会保存在配置里，后续升级可省略--embedding。GitLab连接仍需按本文配置一次；升级不会自动创建令牌或对外开放权限。

原源码目录和state继续保留，无需git pull；服务使用的compose脚本副本保存在state/releases，成功版本记录在state/active-release.json。数据库主版本不随离线包自动变更。S3部署暂拒绝自动升级备份，需先单独设计外部对象一致性流程。升级失败保留备份、诊断与新配置，不自动降级已迁移数据库。业务任务应空闲时升级。

验收新版本后可清理接管时记录的旧应用镜像：

```sh
python3 /opt/code2knowledge/release.py cleanup --state /root/code2Knowledge/code/code2Knowledge/deploy/platform/state
```

清理不使用force/prune，不删除数据卷、备份、模型、源码或其他项目；被引用的镜像保留。原构建进程需要在原终端Ctrl+C结束，不用kill Docker。生产源码目录包含state，禁止整目录删除。旧备份由运维按保留策略管理，不随升级自动清理。

离线接管后维护统一通过稳定入口（status也适用于升级失败后的排查）：

```sh
python3 /opt/code2knowledge/release.py status --state /root/code2Knowledge/code/code2Knowledge/deploy/platform/state
python3 /opt/code2knowledge/release.py check --state /root/code2Knowledge/code/code2Knowledge/deploy/platform/state
python3 /opt/code2knowledge/release.py backup --state /root/code2Knowledge/code/code2Knowledge/deploy/platform/state
```

也支持up/down；优先使用pending-release.json记录的待修复版本，成功后使用active-release.json。新发布脚本在停服务前持久化，失败仍可维护；up仅用于修复当前版本，不是数据库回滚。

### 平台与设备运行时独立更新（清单格式 3）

默认 `pack` 只打包 backend/web，Web 镜像不再内置六套设备安装包。
独立的 runtime 静态分发服务沿用 `/downloads/` 地址，安装器和设备自动更新无需改地址。
模型服务与权重继续独立更新。

```bash
# 日常平台功能更新
python3 deploy/platform/release.py pack --version <版本> --output <平台包.tar.gz>
# 只有运行时代码/依赖变化时生成
python3 deploy/platform/release.py pack --version <版本> --services runtime --output <运行时包.tar.gz>
# 首次安装或希望同时更新平台和运行时
python3 deploy/platform/release.py pack --version <版本> --services backend web runtime --output <应用及运行时包.tar.gz>
```

服务器仍使用同一个 `release.py upgrade <包> --state <原state> --project <原项目>`。
首次拆分必须包含 web。默认复用旧 Web 镜像内已有的安装包，以镜像摘要固定为运行时分发服务；不会重复传输安装包，不改变设备可见的运行时版本。旧镜像缺少下载文件时会在备份和改配置前阻断，请使用同时包含 web/runtime 的包。迁移后旧镜像由分发容器引用，请勿强制删除。首次接管后，可单独升级 runtime；设备将按现有空闲升级规则获取新版本。

`--full` 包含 runtime、应用、数据库与向量服务镜像，但不包含模型权重。包是组件级完整镜像，不是二进制差分；平台包不再重复携带设备分发文件，但后端依赖仍是完整镜像。

设备端仓库拉取失败的检查方法见[设备 Git 拉取诊断](runtime-git-diagnostics.md)。
