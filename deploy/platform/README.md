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

私有 `.env` 使用 `KEY=value` 的字面形式；不支持引号、插值或命令替换。脚本以该文件为唯一部署配置，不继承shell中的C2K同名参数。

| 配置 | 默认/作用 |
| --- | --- |
| `C2K_BIND_ADDRESS` / `C2K_HTTP_PORT` | `127.0.0.1` / `8080`，默认只本机访问 |
| `C2K_TENANT_NAME` | 初始化企业名称，后续启动不重命名已有企业 |
| `C2K_COOKIE_SECURE` | 默认 `false`，外部HTTPS部署应设 `true` |
| `C2K_DATABASE_PASSWORD` | 初始化随机生成；不能直接修改已有数据库卷的密码 |
| `C2K_BOOTSTRAP_PASSWORD` | 仅首次引导管理员使用 |
| `C2K_BACKEND_IMAGE` / `C2K_WEB_IMAGE` | 默认 `code2knowledge/backend:local`、`code2knowledge/web:local`；正式交付改成不可变版本标签/摘要 |
| `POSTGRES_IMAGE` | `pgvector/pgvector:0.8.1-pg17`；不要直接跨PostgreSQL主版本升级旧卷 |
| `C2K_CANDIDATE_STORAGE` | 默认 `local`，对象在平台数据卷；也支持 `s3` |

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
