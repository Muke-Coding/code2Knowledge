# 系统内置向量化模型

设置 → 资源管理 → 模型配置，选择“系统内置”，再选择已安装模型即可测试、保存，不填写地址、维度或密钥。“其他模型”继续使用 OpenAI兼容、OpenAI、百炼、Gemini或Voyage接口，外发业务文本须明确授权。

平台后端与独立CPU推理服务共享 `models.json` 白名单。服务只从本机离线权重加载，不联网下载、不执行远程模型代码；按模型ID缓存并串行推理。E5与BGE的查询/文档前缀由服务统一处理，完整输入超出真实模型上下文时返回413，由平台继续分片，不静默截断。

| 模型ID | 权重来源 | 维度 |
| --- | --- | --- |
| granite-embedding-97m-multilingual-r2 | ibm-granite/granite-embedding-97m-multilingual-r2 | 384 |
| bge-small-zh-v1.5 | BAAI/bge-small-zh-v1.5 | 512 |
| multilingual-e5-small | intfloat/multilingual-e5-small | 384 |

## 部署

管理员按企业许可和网络要求提前下载完整SentenceTransformer模型，使用固定版本权重，放入模型根目录下以模型ID命名的子目录。只需安装实际使用的模型，其余在Web中显示“未安装”。模型权重不随应用源码分发。

```text
/absolute/models/
  granite-embedding-97m-multilingual-r2/modules.json ...
  bge-small-zh-v1.5/modules.json ...
  multilingual-e5-small/modules.json ...
```

```sh
MODEL_DIRECTORY=/absolute/models docker compose -f deploy/local-embedding/compose.yaml up -d --build
curl -fsS http://127.0.0.1:19090/v1/models
```

也可在Python3.12独立环境安装CPU版torch==2.9.1及requirements.txt后运行：

```sh
C2K_LOCAL_MODELS_DIRECTORY=/absolute/models python -m uvicorn server:app --app-dir deploy/local-embedding --host 127.0.0.1 --port 19090 --no-access-log
```

已有离散权重目录可用 `C2K_LOCAL_MODELS_FILE` 指向仅部署管理员可写的JSON对象（模型ID→完整本机目录）。旧单模型 `C2K_LOCAL_MODEL_NAME` / `C2K_LOCAL_MODEL_PATH` 挂载仍支持，但模型ID必须在白名单中。新增模型目录后刷新Web中的“重新加载”；加载成功的权重驻留内存，更新/删除已加载权重须重启推理服务，禁止原地替换正在使用的权重。

`/health`只表示服务存活；`/v1/models`区分已安装与已加载；只有实际测试连接通过才表示固定测试句推理与返回维度通过，不代表业务语义质量。首次推理按需加载。模型加载、失败等错误不返回权重路径、正文或密钥。

平台默认访问本机 `http://127.0.0.1:19090/v1/embeddings`，运维可通过 `C2K_EMBEDDING_BUILTIN_ENDPOINT` 配置完整受保护HTTPS地址。Web只能选白名单ID，不能覆盖内置服务地址。推理服务不带公网认证，只应对可信后端开放；后端在容器内时需部署可达的受保护HTTPS入口。运行期禁止下载，镜像构建依赖需在离线交付前准备。

每次切换模型（含由旧兼容接口切为内置协议）须在知识库设置重建向量索引；索引包含模型、端点、维度及投影版本身份，不混用新旧向量。只测试不改变当前设置，保存前有真实推理与配置版本检查；保存失败保留旧设置。更改白名单后运行 `node verification/platform-contract.mjs --write` 同步Java资源；不能只改生成资源。

对象存储仍用 `C2K_CANDIDATE_STORAGE=s3` 及 `C2K_S3_*` 配置，不属于此模型入口。模型设置保存在 `c2k.embedding.settings-directory`（默认 `.local/platform-embedding`），应与只写凭证一起私有持久化与备份，当前配置写入适用于单平台实例。

模型设置按部署共享，管理身份除 `embedding.configure` 外，还须属于 `C2K_EMBEDDING_MANAGEMENT_TENANT_ID` 指定企业（默认初始化企业）。不支持不同企业共享可变端点；多企业独立模型需分别部署。内置模式重启时按当前部署端点和白名单重新解析，不复用旧保存地址。索引身份包含内置目录契约摘要，前缀变化同样需要重建。
