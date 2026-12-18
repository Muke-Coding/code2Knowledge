#!/usr/bin/env python3
"""离线发布入口：构建机打包固定架构镜像，服务器校验、备份后接管原单实例；不删除业务数据。"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import types

ROOT = Path(__file__).resolve().parent
SERVICES = ('backend', 'web', 'embedding', 'postgres', 'runtime')


def run(command):
    """执行无凭证构建命令；失败阻断后续打包，返回标准输出。"""
    return subprocess.check_output(command, text=True).strip()


def digest(path):
    """流式计算交付文件SHA256，避免大镜像归档占满内存。"""
    checksum = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            checksum.update(chunk)
    return checksum.hexdigest()


def module(directory):
    """从交付目录加载固定部署入口，复用私有配置、锁和一致性备份。"""
    spec = importlib.util.spec_from_file_location('release_deploy', directory / 'deploy.py')
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


def pack(args):
    """按显式服务列表构建离线包，默认仅后端与前端；完整包才携带基础服务，不含模型或凭证。"""
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}', args.version):
        raise ValueError('发布版本格式无效')
    output = args.output.absolute()
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise ValueError('输出文件已存在，请使用新的发布文件名')
    repository = ROOT.parents[1]
    if run(['git', '-C', str(repository), 'status', '--porcelain']):
        raise ValueError('发布打包要求干净且已提交的工作区，请先提交并完成检查')
    with tempfile.TemporaryDirectory(prefix='c2k-release-') as temporary:
        directory = Path(temporary)
        images = {}
        selected = SERVICES if args.full else tuple(args.services)
        for service in selected:
            if service == 'postgres':
                continue
            tag = f'code2knowledge/{service}:{args.version}'
            command = ['docker', 'buildx', 'build', '--platform', args.platform, '--load', '-t', tag]
            if args.registry_prefix:
                sources = {'BASE_IMAGE': 'python:3.12.12-slim'} if service == 'embedding' else {'NODE_IMAGE': 'node:22-bookworm-slim', 'MAVEN_IMAGE': 'maven:3.9.11-eclipse-temurin-21', 'JAVA_IMAGE': 'eclipse-temurin:21-jre-jammy', 'NGINX_IMAGE': 'nginx:1.28-alpine'}
                for key, source in sources.items():
                    command += ['--build-arg', key + '=' + args.registry_prefix.rstrip('/') + '/library/' + source]
            if service == 'embedding':
                command += [str(repository / 'deploy/local-embedding')]
            else:
                command += ['--target', service, '-f', str(ROOT / 'Dockerfile'), str(repository)]
            if not args.reuse_images:
                subprocess.run(command, check=True)
            images[service] = tag
        postgres = 'pgvector/pgvector:0.8.1-pg17'
        postgres_source = args.registry_prefix.rstrip('/') + '/' + postgres if args.registry_prefix else postgres
        if 'postgres' in selected:
            if not args.reuse_images:
                subprocess.run(['docker', 'pull', '--platform', args.platform, postgres_source], check=True)
                if postgres_source != postgres:
                    subprocess.run(['docker', 'tag', postgres_source, postgres], check=True)
            images['postgres'] = postgres
        identities = {}
        for service, image in images.items():
            inspected = json.loads(run(['docker', 'image', 'inspect', '--platform', args.platform, image]))[0]
            if inspected['Os'] + '/' + inspected['Architecture'] != args.platform:
                raise ValueError('镜像架构与发布目标不一致')
            identities[service] = {'tag': image, 'id': inspected['Id']}
        subprocess.run(['docker', 'image', 'save', '--platform', args.platform, '-o', str(directory / 'images.tar'), *images.values()], check=True)
        for name in ('deploy.py', 'compose.yaml', 'release.py'):
            shutil.copyfile(ROOT / name, directory / name)
        metadata = {'format': 3, 'version': args.version, 'platform': args.platform,
                    'commit': run(['git', '-C', str(repository), 'rev-parse', 'HEAD']),
                    'imageSource': 'existing-local-images' if args.reuse_images else 'built-from-commit',
                    'images': identities,
                    'files': {name: digest(directory / name) for name in ('images.tar', 'deploy.py', 'compose.yaml', 'release.py')}}
        (directory / 'manifest.json').write_text(json.dumps(metadata, indent=2) + '\n')
        partial = output.with_name(output.name + '.part')
        try:
            with tarfile.open(partial, 'w:gz') as archive:
                for path in directory.iterdir():
                    archive.add(path, arcname=path.name, recursive=False)
            partial.replace(output)
        finally:
            partial.unlink(missing_ok=True)
        output.with_name(output.name + '.sha256').write_text(digest(output) + '  ' + output.name + '\n')
        output.with_name(output.name + '.manifest.json').write_text(json.dumps(metadata, indent=2) + '\n')
        # 首次接管只需上传启动脚本和离线包，之后固定使用此入口。
        shutil.copyfile(ROOT / 'release.py', output.parent / 'release.py')
        print('离线包已生成：' + str(output))


def unpack(archive, destination):
    """只提取固定平面文件，拒绝重复项、链接及路径穿越；摘要全部通过才返回清单。"""
    expected = {'manifest.json', 'images.tar', 'deploy.py', 'compose.yaml', 'release.py'}
    with tarfile.open(archive, 'r:gz') as stream:
        members = stream.getmembers()
        if len(members) != len(expected) or {item.name for item in members} != expected or any(not item.isfile() for item in members):
            raise ValueError('发布包包含非法路径、链接或不完整文件')
        for item in members:
            with stream.extractfile(item) as source, (destination / item.name).open('xb') as target:
                shutil.copyfileobj(source, target)
    metadata = json.loads((destination / 'manifest.json').read_text())
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}', str(metadata.get('version', ''))):
        raise ValueError('发布版本格式无效')
    if metadata.get('format') not in (1, 2, 3) or set(metadata.get('files', {})) != expected - {'manifest.json'}:
        raise ValueError('发布清单版本或文件列表无效')
    included = set(metadata.get('images', {}))
    if not included or not included <= set(SERVICES) or (metadata['format'] == 1 and included != {'backend', 'web', 'embedding', 'postgres'}):
        raise ValueError('发布包镜像列表无效')
    for service, image in metadata['images'].items():
        expected_tag = 'pgvector/pgvector:0.8.1-pg17' if service == 'postgres' else f'code2knowledge/{service}:{metadata["version"]}'
        if image.get('tag') != expected_tag or not re.fullmatch(r'sha256:[a-f0-9]{64}', image.get('id', '')):
            raise ValueError('镜像标签或身份无效')
    for name, checksum in metadata['files'].items():
        if digest(destination / name) != checksum:
            raise ValueError('发布文件校验失败：' + name)
    return metadata


def update_config(path, values):
    """原子更新镜像版本配置，保留原有私密值和其他部署选项。"""
    lines = path.read_text().splitlines()
    result = [line for line in lines if line.partition('=')[0] not in values]
    result += [key + '=' + value for key, value in values.items()]
    temporary = path.with_name('.env.release-tmp')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, 'w') as stream:
            stream.write('\n'.join(result) + '\n')
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)



def inherited_images(metadata, values, embedding):
    """校验未随包交付的已安装服务镜像，返回身份以保留完整版本记录；缺失时要求完整包。"""
    inherited = {}
    for service in SERVICES:
        if service == 'runtime' and metadata.get('format', 2) < 3:
            continue
        if service in metadata['images'] or (service == 'embedding' and not embedding):
            continue
        key = 'POSTGRES_IMAGE' if service == 'postgres' else f'C2K_{service.upper()}_IMAGE'
        if service == 'runtime' and key not in values:
            # 首次拆分复用旧Web的下载目录；以摘要固定，后续Web升级不能改变该镜像。
            legacy = values.get('C2K_WEB_IMAGE', 'code2knowledge/web:local')
            tag = legacy
        else:
            tag = values.get(key, 'pgvector/pgvector:0.8.1-pg17' if service == 'postgres' else f'code2knowledge/{service}:local')
        try:
            inspected = json.loads(run(['docker', 'image', 'inspect', '--platform', metadata['platform'], tag]))[0]
        except (subprocess.CalledProcessError, ValueError, IndexError) as failure:
            raise ValueError('缺少本地服务镜像：' + service + '；请使用完整包或先安装对应服务包') from failure
        if inspected['Os'] + '/' + inspected['Architecture'] != metadata['platform']:
            raise ValueError('已有服务镜像架构不匹配：' + service)
        if service == 'runtime' and key not in values:
            try:
                subprocess.run(['docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'sh', inspected['Id'], '-c', 'test -s /usr/share/nginx/html/downloads/c2k-runtime-darwin-arm64.json'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except subprocess.CalledProcessError as failure:
                raise ValueError('旧Web缺少运行时下载；首次拆分请同时携带web与runtime服务包') from failure
            tag = inspected['Id']
        inherited[service] = {'tag': tag, 'id': inspected['Id']}
    return inherited


def upgrade(args):
    """校验离线包、镜像架构与已有部署，锁内默认备份（显式跳过除外）后启用固定镜像；失败保留诊断，不降级数据库。"""
    state = args.state.absolute()
    if not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,62}', args.project):
        raise ValueError('Compose项目名称无效')
    # 先校验本机已安装的入口，不从未经校验的归档执行启动代码。
    if state.is_symlink() or not state.is_dir() or not (state / '.env').is_file():
        raise ValueError('请指定已有部署的真实state目录，不自动初始化或跟随目录链接')
    with tempfile.TemporaryDirectory(prefix='c2k-upgrade-', dir=state) as temporary:
        directory = Path(temporary)
        metadata = unpack(args.archive, directory)
        architecture = run(['docker', 'info', '--format', '{{.Architecture}}'])
        architecture = {'x86_64': 'amd64', 'aarch64': 'arm64'}.get(architecture, architecture)
        if metadata['platform'] != 'linux/' + architecture:
            raise ValueError('发布镜像与服务器架构不匹配')
        releases = state / 'releases'
        releases.mkdir(exist_ok=True, mode=0o700)
        active = releases / (metadata['version'] + '-' + os.urandom(4).hex())
        shutil.copytree(directory, active, ignore=shutil.ignore_patterns('images.tar'))
        deploy = module(active)
        values = deploy.settings(state / '.env')
        if 'postgres' in metadata['images'] and values.get('POSTGRES_IMAGE', 'pgvector/pgvector:0.8.1-pg17') != metadata['images']['postgres']['tag']:
            raise ValueError('数据库镜像版本与交付包不一致，禁止隐式升级数据库')
        env = {key: value for key, value in os.environ.items() if not key.startswith('C2K_') and key not in ('POSTGRES_IMAGE', 'COMPOSE_PROFILES')}
        env.update(values)
        env.setdefault('C2K_MODEL_DIRECTORY', str(state / 'models'))
        env['C2K_DEPLOY_DIAGNOSTIC_PATH'] = str(state / 'diagnostic.log')
        selected = args.embedding or values.get('C2K_RELEASE_EMBEDDING') == 'true'
        operation = types.SimpleNamespace(project=args.project, state=state, embedding=selected)
        if selected and (not Path(env['C2K_MODEL_DIRECTORY']).is_dir() or not any(Path(env['C2K_MODEL_DIRECTORY']).glob('*/modules.json'))):
            raise ValueError('请先在模型目录安装完整模型权重，再启用内置向量服务')
        # 增量包未携带的服务必须已在本机可用；加载与备份前阻断缺失，禁止联网补拉。
        if metadata.get('format', 2) >= 3 and 'web' not in metadata['images'] and values.get('C2K_DOWNLOADS_SPLIT') != 'true':
            raise ValueError('首次拆分请先升级平台包或同时携带web，之后可独立升级运行时')
        inherited = inherited_images(metadata, values, selected)
        subprocess.run(['docker', 'image', 'load', '-i', str(directory / 'images.tar')], check=True)
        for image in metadata['images'].values():
            if run(['docker', 'image', 'inspect', '--platform', metadata['platform'], '--format', '{{.Id}}', image['tag']]) != image['id']:
                raise ValueError('加载后的镜像身份与清单不符')
        with deploy.project_lock(operation, env):
            previous = {}
            for service in ('backend', 'web', 'embedding', 'runtime'):
                container = deploy.compose(operation, env, ['ps', '-a', '-q', service], capture=True).strip()
                if container:
                    previous[service] = run(['docker', 'inspect', '--format', '{{.Image}}', container])
            if not getattr(args, 'no_backup', False):
                deploy.backup(operation, env)
            else:
                print('已按 --no-backup 跳过业务备份')
            replacements = {('POSTGRES_IMAGE' if service == 'postgres' else f'C2K_{service.upper()}_IMAGE'): image['tag'] for service, image in metadata['images'].items()}
            if metadata.get('format', 2) >= 3:
                replacements['C2K_DOWNLOADS_SPLIT'] = 'true'
                if 'runtime' in inherited:
                    replacements['C2K_RUNTIME_IMAGE'] = inherited['runtime']['tag']
            replacements['C2K_RELEASE_EMBEDDING'] = str(selected).lower()
            update_config(state / '.env', replacements)
            env.update(replacements)
            (state / 'pending-release.json').write_text(json.dumps({'directory': str(active), 'version': metadata['version']}, indent=2))
            try:
                deploy.compose(operation, env, ['up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '240'])
                deploy.check(operation, env)
            except Exception:
                print('升级未通过；新配置已保留。请检查私有diagnostic.log；不要直接降级数据库。')
                raise
            (state / 'active-release.json').write_text(json.dumps({'directory': str(active), 'images': {**inherited, **metadata['images']}, 'embedding': selected, 'previousImages': previous}, indent=2))
            (state / 'pending-release.json').unlink(missing_ok=True)
            print('升级完成：' + metadata['version'] + '；原数据卷及配置已沿用，需重新登录。')


def cleanup(args):
    """仅清理成功接管时记录的旧应用镜像；不强制删除、不清理卷、构建缓存或其他项目。"""
    record = json.loads((args.state / 'active-release.json').read_text())
    active = {image['id'] for image in record['images'].values()}
    for image in set(record.get('previousImages', {}).values()) - active:
        if not re.fullmatch(r'sha256:[a-f0-9]{64}', image):
            raise ValueError('历史镜像身份无效')
        result = subprocess.run(['docker', 'image', 'rm', image], capture_output=True)
        print(('已清理旧镜像：' if result.returncode == 0 else '旧镜像仍被引用或已移除，保留：') + image)
    print('清理完成；源码目录、备份、配置、模型和数据卷未删除。')


def maintain(args):
    """通过已持久化的待修复或成功发布目录执行维护，不依赖旧源码检出。"""
    state = args.state.absolute()
    record = state / 'pending-release.json'
    if not record.exists():
        record = state / 'active-release.json'
    directory = Path(json.loads(record.read_text())['directory'])
    if directory.parent != state / 'releases' or not (directory / 'manifest.json').is_file():
        raise ValueError('发布维护目录无效')
    subprocess.run(['python3', str(directory / 'deploy.py'), args.command, '--state', str(state), '--project', args.project], check=True)


def main():
    """区分构建机打包与服务器升级命令，服务器默认沿用显式指定的私有状态目录。"""
    parser = argparse.ArgumentParser(description='Code2Knowledge离线镜像交付')
    commands = parser.add_subparsers(dest='command', required=True)
    build = commands.add_parser('pack')
    build.add_argument('--version', required=True)
    build.add_argument('--registry-prefix', default='', help='构建机可选镜像代理前缀，不写入服务器配置')
    build.add_argument('--platform', choices=['linux/amd64', 'linux/arm64'], default='linux/amd64')
    build.add_argument('--output', required=True, type=Path)
    selection = build.add_mutually_exclusive_group()
    selection.add_argument('--full', action='store_true', help='首次离线接管：包含应用、向量服务与固定数据库镜像')
    selection.add_argument('--services', nargs='+', choices=['backend', 'web', 'embedding', 'runtime'], default=['backend', 'web'], help='仅携带指定变更服务；默认backend web')
    build.add_argument('--reuse-images', action='store_true', help='复用本机已构建的同版本目标架构镜像，不执行构建或拉取')
    update = commands.add_parser('upgrade')
    update.add_argument('archive', type=Path)
    update.add_argument('--state', required=True, type=Path)
    update.add_argument('--project', default='code2knowledge')
    update.add_argument('--no-backup', action='store_true', help='显式跳过本次业务备份，不影响校验和健康检查')
    update.add_argument('--embedding', action='store_true')
    clean = commands.add_parser('cleanup')
    clean.add_argument('--state', required=True, type=Path)
    for name in ('status', 'check', 'up', 'down', 'backup'):
        maintenance = commands.add_parser(name)
        maintenance.add_argument('--state', required=True, type=Path)
        maintenance.add_argument('--project', default='code2knowledge')
    args = parser.parse_args()
    if args.command == 'pack':
        pack(args)
    elif args.command == 'upgrade':
        upgrade(args)
    elif args.command == 'cleanup':
        cleanup(args)
    else:
        maintain(args)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as failure:
        print('离线交付未完成：' + (str(failure) if isinstance(failure, (ValueError, RuntimeError)) else type(failure).__name__))
        raise SystemExit(1)
