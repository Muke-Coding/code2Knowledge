# 设备 Git 拉取诊断

当终端可以读取仓库而工单失败时，在执行设备上使用安装运行时的同一账号测试。运行时必须先升级到包含 `doctor-git` 的版本。

Windows PowerShell：

```powershell
& "$env:LOCALAPPDATA\Code2Knowledge\runtime\c2k-runtime.cmd" doctor-git --url 'https://git.example.com/group/repository.git' --branch 'master'
```

地址与分支使用平台登记的实际值，不在地址中嵌入账号或令牌。本命令按真实任务路径读取本机凭证并浅拉取指定分支，不调用模型，不执行仓库脚本；结束后删除测试仓库，不修改配对或注册平台任务。

- `ok: true`：当前命令进程的 Git 配置可以完成实际拉取。
- `stage: CREDENTIAL`：读取凭证助手阶段失败。
- `stage: TRANSFER`：Git 初始化、查询或传输阶段失败，按 `code` 区分认证、分支、证书、网络等。
- `stage: VALIDATION`：代码已拉取，但仓库根目录或 `.git` 的本机校验失败。
- `stage: TOOL`：Git 路径或版本检查失败。

结果中的 `context` 仅在本机显示当前账号、用户目录与 Git 路径，不证明后台服务使用相同环境。若自检成功而新任务仍失败，需核对后台运行账号、安装目录、平台配置的 URL 和分支，以及实际运行时版本。自动升级后的后台进程可能运行更新目录中的版本，原安装目录 CLI 不一定相同。

运行时以完整 URL 调用 Git 凭证助手，让 Git 自己处理 `credential.<url>` 和 `credential.useHttpPath`，凭证不发送平台。不允许后台弹出登录窗口；需先在同一账号的终端完成凭证保存。不要分享原始凭证助手输出、Git 配置正文或访问令牌。
