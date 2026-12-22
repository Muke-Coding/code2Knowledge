#!/usr/bin/env python3
"""Code2Knowledge单实例部署入口；只管理显式Compose项目，凭证存私有目录，不删除数据卷或操作设备身份。"""
import argparse
from contextlib import contextmanager
import datetime
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parent


def validate_state(state):
    """拒绝把私有配置与备份放入构建源码目录；state为绝对部署目录，无返回；避免自定义位置穿过源码白名单。"""
    repository = ROOT.parents[1]
    actual = state.resolve()
    # 离线交付的固定发布目录位于state/releases/<version>，只读脚本不参与源码构建。
    if ROOT.parent == actual / 'releases' and (ROOT / 'manifest.json').is_file():
        return
    if actual in (repository, ROOT, ROOT.parent):
        raise ValueError('部署状态必须使用专用私有子目录，不能使用仓库或部署源码目录本身')
    for name in ('apps', 'packages', 'backend', 'scripts', 'verification', 'deploy/local-embedding'):
        if actual.is_relative_to(repository / name):
            raise ValueError('部署状态不能放入构建源码目录；请选择默认state、.local或仓库外私有目录')


def initialize(state):
    """创建部署私有目录和随机初始密码；state为专用目录，已存在配置不覆盖；返回配置路径，符号链接拒绝。"""
    if state.is_symlink():
        raise ValueError('部署状态目录不能是符号链接')
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    state.chmod(0o700)
    config = state / '.env'
    if config.is_symlink():
        raise ValueError('部署配置不能是符号链接')
    if not config.exists():
        content = (
            '# 部署私有凭证，不提交、不粘贴到工单；初始账号admin。\n'
            f'C2K_DATABASE_PASSWORD={secrets.token_hex(24)}\n'
            f'C2K_BOOTSTRAP_PASSWORD={secrets.token_urlsafe(24)}\n'
            'C2K_TENANT_NAME=企业\n'
            'C2K_BIND_ADDRESS=127.0.0.1\n'
            'C2K_HTTP_PORT=8080\n'
            'C2K_COOKIE_SECURE=false\n'
            'C2K_LOCAL_LOGIN_ENABLED=true\n'
            'C2K_CANDIDATE_STORAGE=local\n'
            'C2K_DOWNLOADS_SPLIT=true\n'
        )
        with config.open('x', encoding='utf-8') as stream:
            os.chmod(config, 0o600)
            stream.write(content)
    config.chmod(0o600)
    (state / 'models').mkdir(exist_ok=True)
    return config


def settings(config):
    """读取本工具生成的KEY=value配置；config为私有文件路径，返回字符串字典；拒绝重复键和非简单配置，不输出原文。"""
    if config.is_symlink() or not config.is_file():
        raise ValueError('请先运行init创建私有配置')
    result = {}
    for line in config.read_text(encoding='utf-8').splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        key, separator, value = line.partition('=')
        if not separator or not re.fullmatch(r'[A-Z][A-Z0-9_]*', key) or key in result:
            raise ValueError('部署配置格式错误或重复键')
        if key == 'C2K_GITLAB_TOKENS':
            try:
                tokens = json.loads(value)
            except ValueError:
                raise ValueError('GitLab令牌须为连接ID到令牌的JSON对象') from None
            if not isinstance(tokens, dict) or any(
                not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', identity)
                or not isinstance(token, str)
                or not re.fullmatch(r'[A-Za-z0-9_.-]+', token)
                for identity, token in tokens.items()
            ):
                raise ValueError('GitLab令牌映射无效；连接标识和令牌仅接受安全字面字符')
        elif any(char in value for char in ('\r', '\n', '$', '"', "'", '`')):
            raise ValueError('部署配置仅接受不含插值或引号的字面值')
        result[key] = value
    for key in ('C2K_DATABASE_PASSWORD', 'C2K_BOOTSTRAP_PASSWORD'):
        if len(result.get(key, '')) < 16 or not result[key].isascii():
            raise ValueError('部署密码需至少16个ASCII字符')
    port = result.get('C2K_HTTP_PORT', '8080')
    if not port.isdigit() or not 1 <= int(port) <= 65535:
        raise ValueError('HTTP端口无效')
    local_login = result.get('C2K_LOCAL_LOGIN_ENABLED', 'true')
    ldap_login = result.get('C2K_LDAP_LOGIN_ENABLED', '') or ('true' if result.get('C2K_LDAP_URL') else 'false')
    if local_login not in ('true', 'false') or ldap_login not in ('true', 'false'):
        raise ValueError('登录方式开关须为true或false')
    if local_login == 'false' and ldap_login == 'false':
        raise ValueError('本地登录和LDAP登录必须至少开启一种')
    if ldap_login == 'true':
        ldap_url = result.get('C2K_LDAP_URL', '')
        if not re.fullmatch(r'ldaps?://[a-zA-Z0-9.-]+:[0-9]{1,5}', ldap_url):
            raise ValueError('开启LDAP须配置有效目录地址')
        if ldap_url.startswith('ldap:') and result.get('C2K_LDAP_ALLOW_PLAINTEXT', 'false') != 'true':
            raise ValueError('LDAP明文连接须显式允许')
    if result.get('C2K_COOKIE_SECURE', 'false') not in ('true', 'false'):
        raise ValueError('Cookie安全配置须为true或false')
    if result.get('C2K_CANDIDATE_STORAGE', 'local') not in ('local', 's3'):
        raise ValueError('对象存储仅支持local或s3')
    if result.get('C2K_CANDIDATE_STORAGE') == 's3':
        for key in ('C2K_S3_ENDPOINT', 'C2K_S3_BUCKET', 'C2K_S3_ACCESS_KEY', 'C2K_S3_SECRET_KEY'):
            if not result.get(key):
                raise ValueError('S3模式须完整配置端点、桶和专用凭证')
    return result


def docker(command, env, output=None, capture=False):
    """执行固定参数Docker命令；env为部署环境，output为可选二进制备份流；返回捕获文本或空串，失败仅报告退出码。"""
    result = subprocess.run(
        ['docker', *command], env=env, stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE if capture else output,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode:
        # 完整诊断仅写0600私有文件；避免把插值后的凭证打印到终端或工单。
        diagnostic = env.get('C2K_DEPLOY_DIAGNOSTIC_PATH')
        if diagnostic:
            descriptor = os.open(diagnostic, os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, 'O_NOFOLLOW', 0), 0o600)
            with os.fdopen(descriptor, 'ab') as stream:
                if hasattr(os, 'fchmod'):
                    os.fchmod(stream.fileno(), 0o600)
                stream.write(result.stderr)
        raise RuntimeError(f'Docker操作失败（退出码{result.returncode}），请检查Docker、镜像及服务状态；未回显可能含凭证的诊断')
    return result.stdout.decode('utf-8') if capture else ''


def compose(args, env, command, output=None, capture=False):
    """执行指定项目的Compose；args为CLI参数，command为固定参数数组；不追加-v或清理卷，返回可选状态文本。"""
    base = ['compose', '--project-name', args.project, '--project-directory', str(ROOT),
            '--env-file', str(args.state / '.env'), '-f', str(ROOT / 'compose.yaml')]
    if args.embedding:
        base += ['--profile', 'embedding']
    return docker([*base, *command], env, output, capture)


def check(args, env):
    """核对必需容器健康及同源应用代理；args含项目和embedding开关，env为部署配置；失败抛异常，不把容器启动当功能验收。"""
    rows = compose(args, env, ['ps', '--format', 'json'], capture=True).strip()
    data = json.loads(rows) if rows.startswith('[') else [json.loads(line) for line in rows.splitlines() if line]
    required = {'postgres', 'backend', 'web'} | ({'embedding'} if args.embedding else set())
    if env.get('C2K_DOWNLOADS_SPLIT') == 'true':
        required.add('runtime')
    ready = {row['Service'] for row in data if row.get('State') == 'running' and row.get('Health') == 'healthy'}
    if not required.issubset(ready):
        raise RuntimeError('服务未全部就绪：' + '、'.join(sorted(required - ready)))
    port = env.get('C2K_HTTP_PORT', '8080')
    address = env.get('C2K_BIND_ADDRESS', '127.0.0.1')
    host = '127.0.0.1' if address == '0.0.0.0' else address
    with urllib.request.urlopen(f'http://{host}:{port}/healthz', timeout=10) as response:
        if response.status != 200:
            raise RuntimeError('Web入口不可用')
    # 在容器内核对API代理和SPA深链接，不依赖宿主Node或暴露数据库。
    compose(args, env, ['exec', '-T', 'web', 'wget', '-q', '-O', '/dev/null', 'http://127.0.0.1:8080/api/v1/auth/csrf'])
    compose(args, env, ['exec', '-T', 'web', 'wget', '-q', '-O', '/dev/null', 'http://127.0.0.1:8080/knowledge'])
    if env.get('C2K_DOWNLOADS_SPLIT') == 'true':
        for name in ('install.sh', 'install.ps1', 'c2k-runtime-darwin-arm64.json', 'c2k-runtime-darwin-x64.json', 'c2k-runtime-linux-arm64.json', 'c2k-runtime-linux-x64.json', 'c2k-runtime-win-arm64.json', 'c2k-runtime-win-x64.json'):
            compose(args, env, ['exec', '-T', 'web', 'wget', '-q', '-O', '/dev/null', 'http://127.0.0.1:8080/downloads/' + name])
    print('部署健康检查通过：数据库、后端、Web及API代理；业务全链路仍需验收。')


def backend_storage(args, env):
    """只读取当前后端容器的存储模式；args定位项目，env为命令环境；容器缺失或模式不明时拒绝备份，不读取其他凭证。"""
    container = compose(args, env, ['ps', '-a', '-q', 'backend'], capture=True).strip()
    if not container or '\n' in container:
        raise ValueError('找不到唯一后端容器，不能核实备份存储边界')
    mode = docker(['inspect', '--format', '{{range .Config.Env}}{{if eq (index (split . "=") 0) "C2K_CANDIDATE_STORAGE"}}{{index (split . "=") 1}}{{end}}{{end}}', container], env, capture=True).strip()
    if mode != 'local' or mode != env.get('C2K_CANDIDATE_STORAGE', 'local'):
        raise ValueError('运行中存储模式不是local或与部署配置不一致；请先核对部署，不能声明完整本地备份')
    return mode


@contextmanager
def project_lock(args, env):
    """以Docker守护进程原子容器名称锁定项目写操作；args定位项目，env为配置；返回临界区，已有锁拒绝，退出只释放本次锁。"""
    # 不启动锁容器、不传凭证；不同私有目录和远程客户端操作同一守护进程项目也互斥。
    image = env.get('C2K_BACKEND_IMAGE', 'code2knowledge/backend:local')
    # 升级时旧容器的Image摘要可能已从本地镜像索引移除；优先用本轮发布标签，只在标签不存在时尝试原镜像。
    try:
        docker(['image', 'inspect', '--format', '{{.Id}}', image], env, capture=True)
    except RuntimeError:
        existing = compose(args, env, ['ps', '-a', '-q', 'backend'], capture=True).strip()
        if not existing:
            raise RuntimeError('部署镜像不存在，请先构建或加载镜像') from None
        image = docker(['inspect', '--format', '{{.Image}}', existing], env, capture=True).strip()
    try:
        lock = docker(['create', '--name', args.project + '-deploy-lock', '--label', 'com.code2knowledge.deployment-lock=true', '--entrypoint', '/usr/local/bin/node', image, '-e', 'process.exit(0)'], env, capture=True).strip()
    except RuntimeError as failure:
        raise RuntimeError('无法取得部署锁：可能已有操作进行中或所需镜像不存在；确认无进行中操作后才可人工清理项目deploy-lock容器') from failure
    try:
        yield
    finally:
        docker(['rm', lock], env, capture=True)


def backup(args, env):
    """短暂停止当前项目应用以备份数据库、对象和模型设置；args含私有状态路径，env为部署环境；失败恢复原运行服务，半成品无完成标记。"""
    if env.get('C2K_CANDIDATE_STORAGE', 'local') != 'local':
        raise ValueError('S3部署需同时创建外部桶快照，本工具不声明跨S3一致性备份；请按部署文档停写后备份')
    backend_storage(args, env)
    running = compose(args, env, ['ps', '--services', '--status', 'running'], capture=True).splitlines()
    if 'postgres' not in running:
        raise ValueError('数据库未运行，不能执行逻辑备份')
    application = [name for name in ('web', 'embedding', 'backend') if name in running]
    target = args.state / 'backups' / (datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + secrets.token_hex(3))
    target.mkdir(parents=True, mode=0o700)
    try:
        if application:
            compose(args, env, ['stop', *application])
        with (target / 'database.dump').open('xb') as stream:
            os.chmod(stream.name, 0o600)
            compose(args, env, ['exec', '-T', 'postgres', 'pg_dump', '-U', 'code2knowledge', '-d', 'code2knowledge', '-Fc'], output=stream)
        with (target / 'platform.tar.gz').open('xb') as stream:
            os.chmod(stream.name, 0o600)
            compose(args, env, ['run', '--rm', '--no-deps', '-T', '--user', '10001:10001', '--entrypoint', 'tar', 'backend', '-C', '/data', '-czf', '-', '.'], output=stream)
        shutil.copyfile(args.state / '.env', target / '.env')
        (target / '.env').chmod(0o600)
        (target / 'complete.json').write_text(json.dumps({'format': 1, 'project': args.project, 'storage': 'local'}), encoding='utf-8')
    finally:
        failed = sys.exc_info()[0] is not None
        if application:
            try:
                compose(args, env, ['start', *reversed(application)])
            except RuntimeError as failure:
                raise RuntimeError(('备份失败且原服务未能全部恢复' if failed else '备份文件已生成但原服务未能全部恢复') + '；检查完成标记与私有诊断，修复后重新启动项目') from failure
    print('一致性备份已完成，目录：' + str(target) + '；含密钥，须离线加密保管。')


def main():
    """解析部署命令并管理固定Compose项目；无返回值，异常由入口转为脱敏失败状态，不隐式删除或重置数据。"""
    parser = argparse.ArgumentParser(description='Code2Knowledge单实例Docker部署')
    parser.add_argument('command', choices=['init', 'build', 'up', 'check', 'status', 'down', 'backup'])
    parser.add_argument('--state', type=Path, default=ROOT / 'state', help='私有配置与备份目录')
    parser.add_argument('--project', default='code2knowledge', help='Compose项目，独立实例必须不同')
    parser.add_argument('--embedding', action='store_true', help='启用已离线安装权重的内置模型服务')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,62}', args.project):
        raise ValueError('Compose项目名称无效')
    args.state = args.state.absolute()
    validate_state(args.state)
    if args.command == 'init':
        print('私有配置已就绪：' + str(initialize(args.state)) + '；账号admin，初始密码在该文件，不输出到日志。')
        return
    values = settings(args.state / '.env')
    args.embedding = args.embedding or values.get('C2K_RELEASE_EMBEDDING') == 'true'
    # 使用私有文件作为唯一部署配置来源；不继承shell中同名C2K配置造成端口或凭证静默漂移。
    env = {key: value for key, value in os.environ.items() if not key.startswith('C2K_') and key not in ('POSTGRES_IMAGE', 'COMPOSE_PROFILES')}
    env.update(values)
    env.setdefault('C2K_MODEL_DIRECTORY', str(args.state / 'models'))
    env['C2K_DEPLOY_DIAGNOSTIC_PATH'] = str(args.state / 'diagnostic.log')
    if args.embedding and args.command in ('build', 'up') and not Path(env['C2K_MODEL_DIRECTORY']).is_dir():
        raise ValueError('模型目录不存在，需先按模型目录白名单离线安装')
    docker(['compose', 'version'], env, capture=True)
    if args.command == 'build':
        compose(args, env, ['build'])
    elif args.command == 'up':
        with project_lock(args, env):
            compose(args, env, ['up', '-d', '--no-build', '--wait', '--wait-timeout', '240'])
            check(args, env)
    elif args.command == 'check':
        check(args, env)
    elif args.command == 'status':
        compose(args, env, ['ps'])
    elif args.command == 'down':
        with project_lock(args, env):
            compose(args, env, ['down', '--remove-orphans'])
        print('应用已停止；数据库和知识持久化卷保留。')
    elif args.command == 'backup':
        with project_lock(args, env):
            backup(args, env)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, RuntimeError, OSError, json.JSONDecodeError) as failure:
        # OSError可能含本机路径，但不含环境值；配置解析始终只返回固定诊断。
        print('部署未完成：' + (str(failure) if isinstance(failure, (ValueError, RuntimeError)) else type(failure).__name__), file=sys.stderr)
        sys.exit(1)
