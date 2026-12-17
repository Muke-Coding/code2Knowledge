#!/bin/sh
# 用户级设备安装入口：按系统架构下载自带Node的归档，摘要校验后配对和安装服务；不改系统Node、不覆盖既有目录。
set -eu
umask 077
# 仅回收本轮下载；失败后保留安装目录与准确的恢复入口，不泄漏配对码。
cleanup() {
  c2k_exit=$?
  if [ -n "${c2k_download:-}" ]; then rm -rf "$c2k_download"; fi
  if [ "$c2k_exit" -ne 0 ] && [ "${c2k_stage:-}" = 'installed' ]; then
    printf '\n安装包已保留；请在终端依次运行以下命令恢复，不必重新下载：\n' >&2
    printf '"%s/c2k-runtime" connect --server "%s"\n"%s/c2k-runtime" service install\n' "$c2k_install" "$c2k_server" "$c2k_install" >&2
  elif [ "$c2k_exit" -ne 0 ] && [ "${c2k_stage:-}" = 'paired' ]; then
    printf '\n设备已配对；服务尚未安装。修复系统服务前置条件后运行：\n"%s/c2k-runtime" service install\n' "$c2k_install" >&2
  fi
}
trap cleanup EXIT HUP INT TERM
c2k_upgrade=false
if [ "$#" -eq 2 ] && [ "$2" = '--upgrade' ]; then c2k_upgrade=true; set -- "$1"; fi
if [ "$#" -ne 1 ]; then echo '用法：sh install.sh https://平台地址' >&2; exit 2; fi
c2k_server=${1%/}
# 引导不能依赖Node。仅接受无认证、路径、查询的HTTPS origin或显式回环开发地址。
if ! printf '%s\n' "$c2k_server" | LC_ALL=C grep -Eq '^https://([A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:]+\])(:[0-9]{1,5})?$|^http://(127\.0\.0\.1|localhost):[0-9]{1,5}$'; then
  echo '平台地址必须是无认证信息的HTTPS根地址或本机回环开发地址' >&2; exit 1
fi
case "$(uname -s)" in Darwin) c2k_os=darwin;; Linux) c2k_os=linux;; *) echo '暂不支持此系统；设备服务支持macOS和Linux' >&2; exit 1;; esac
case "$(uname -m)" in arm64|aarch64) c2k_arch=arm64;; x86_64|amd64) c2k_arch=x64;; *) echo '暂不支持此架构；请选择ARM64或x64设备' >&2; exit 1;; esac
for c2k_tool in git curl tar; do
  command -v "$c2k_tool" >/dev/null 2>&1 || { printf '请先安装%s，再重试\n' "$c2k_tool" >&2; exit 1; }
done
if command -v sha256sum >/dev/null 2>&1; then c2k_hash=sha256sum
elif command -v shasum >/dev/null 2>&1; then c2k_hash=shasum
else echo '需要sha256sum或shasum用于安装包完整性校验' >&2; exit 1; fi
c2k_install=${C2K_INSTALL_DIR:-"$HOME/.local/share/code2knowledge/runtime"}
if [ "$c2k_upgrade" = true ]; then
  [ -x "$c2k_install/c2k-runtime" ] && [ ! -L "$c2k_install" ] || exit 1
  [ -f "${C2K_RUNTIME_HOME:-$HOME/.code2knowledge/runtime}/device.json" ] || { echo '未找到已配对的设备'; exit 1; }
  case "$c2k_server" in https://*) ;; *) exit 1;; esac
elif [ -e "$c2k_install" ] || [ -L "$c2k_install" ]; then
  printf '安装目录已存在，不会覆盖。新版包可执行：\n"%s/c2k-runtime" connect --server "%s"\n"%s/c2k-runtime" service install\n已配对时跳过connect；旧版包请先卸载其服务，再移至备份目录后安装，保留设备数据目录。\n' "$c2k_install" "$c2k_server" "$c2k_install" >&2
  exit 1
fi
c2k_download=$(mktemp -d)
c2k_name="c2k-runtime-$c2k_os-$c2k_arch"
case "$c2k_server" in https://*) c2k_protocol='=https'; c2k_redirects=5;; *) c2k_protocol='=http'; c2k_redirects=0;; esac
printf '下载设备运行时（%s-%s，已内置Node）\n' "$c2k_os" "$c2k_arch"
curl --proto "$c2k_protocol" --proto-redir "$c2k_protocol" --max-redirs "$c2k_redirects" -fSL "$c2k_server/downloads/$c2k_name.tar.gz" -o "$c2k_download/runtime.tar.gz"
curl --proto "$c2k_protocol" --proto-redir "$c2k_protocol" --max-redirs "$c2k_redirects" -fSL "$c2k_server/downloads/$c2k_name.sha256" -o "$c2k_download/runtime.sha256"
# 清单仅允许一个摘要及当前目标名；不使用可指向其他本机文件的sha256sum -c。
c2k_expected=$(awk -v name="$c2k_name.tar.gz" 'NR==1 && NF==2 && length($1)==64 && $1 !~ /[^a-f0-9]/ && $2==name {digest=$1; next} {bad=1} END {if (NR==1 && !bad && digest!="") print digest; else exit 1}' "$c2k_download/runtime.sha256") || { echo '安装包校验失败，已停止' >&2; exit 1; }
if [ "$c2k_hash" = sha256sum ]; then c2k_actual=$(sha256sum "$c2k_download/runtime.tar.gz" | awk '{print $1}')
else c2k_actual=$(shasum -a 256 "$c2k_download/runtime.tar.gz" | awk '{print $1}'); fi
[ "$c2k_expected" = "$c2k_actual" ] || { echo '安装包校验失败，已停止' >&2; exit 1; }
if [ "$c2k_upgrade" = true ]; then
  c2k_backup="$c2k_install.backup-$(date +%Y%m%d%H%M%S)"
  [ ! -e "$c2k_backup" ] || exit 1
  mkdir "$c2k_download/new"
  tar -xzf "$c2k_download/runtime.tar.gz" -C "$c2k_download/new" --strip-components=1
  "$c2k_download/new/c2k-runtime" doctor --server "$c2k_server"
  "$c2k_install/c2k-runtime" service uninstall
  mv "$c2k_install" "$c2k_backup" || { "$c2k_install/c2k-runtime" service install; exit 1; }
  if mv "$c2k_download/new" "$c2k_install" && "$c2k_install/c2k-runtime" service install; then
    echo "自动更新已启用，原程序备份在 $c2k_backup"; exit 0
  fi
  if [ -d "$c2k_install" ]; then mv "$c2k_install" "$c2k_backup.failed"; fi
  mv "$c2k_backup" "$c2k_install"
  "$c2k_install/c2k-runtime" service install
  exit 1
fi
mkdir -p "$(dirname "$c2k_install")"
mkdir "$c2k_install"
tar -xzf "$c2k_download/runtime.tar.gz" -C "$c2k_install" --strip-components=1
c2k_stage=installed
"$c2k_install/c2k-runtime" doctor --server "$c2k_server"
# curl管道占用stdin；必须从TTY输入，禁止配对码进入argv、环境或日志。
"$c2k_install/c2k-runtime" connect --server "$c2k_server" < /dev/tty
c2k_stage=paired
"$c2k_install/c2k-runtime" service install
c2k_stage=complete
printf '\n设备已连接，平台将自动展示发现的CLI；派发任务时选择设备与CLI即可。\n'
