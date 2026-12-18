"""离线交付隔离测试：归档篡改、路径穿越和配置保留，不调用真实生产Docker。"""
import importlib.util
import io
from contextlib import nullcontext
import types
from unittest.mock import patch
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location('release', Path(__file__).parents[1] / 'deploy/platform/release.py')
RELEASE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RELEASE)


class ReleaseTest(unittest.TestCase):
    """验证不可信归档在执行任何镜像加载或部署前被拒绝。"""

    def test_persisted_deploy_entry_accepts_original_state(self):
        """真实部署模块复制到state/releases后仍允许维护原state，避免源码路径规则误伤。"""
        with tempfile.TemporaryDirectory() as temporary:
            state = Path(temporary)
            release = state / 'releases' / 'test'
            release.mkdir(parents=True)
            __import__('shutil').copyfile(RELEASE.ROOT / 'deploy.py', release / 'deploy.py')
            (release / 'manifest.json').write_text('{}')
            deployed = RELEASE.module(release)
            deployed.validate_state(state)

    def test_config_update_preserves_secrets_and_unrelated_settings(self):
        """只更新镜像与启用项，旧密码、端口和其他配置保留且没有重复键。"""
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / '.env'
            path.write_text('C2K_DATABASE_PASSWORD=private-value\nC2K_HTTP_PORT=8179\nC2K_BACKEND_IMAGE=old\n')
            RELEASE.update_config(path, {'C2K_BACKEND_IMAGE': 'new'})
            self.assertEqual(path.read_text(), 'C2K_DATABASE_PASSWORD=private-value\nC2K_HTTP_PORT=8179\nC2K_BACKEND_IMAGE=new\n')
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_archive_integrity_and_tampering(self):
        """完整归档通过；镜像文件篡改在提取校验时拒绝。"""
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            files = {name: name.encode() for name in ('images.tar', 'deploy.py', 'compose.yaml', 'release.py')}
            manifest = {'format': 1, 'version': 'test-1', 'platform': 'linux/amd64',
                        'files': {name: __import__('hashlib').sha256(value).hexdigest() for name, value in files.items()},
                        'images': {name: {'id': 'sha256:' + 'a' * 64, 'tag': 'pgvector/pgvector:0.8.1-pg17' if name == 'postgres' else f'code2knowledge/{name}:test-1'} for name in ('backend', 'web', 'embedding', 'postgres')}}
            files['manifest.json'] = json.dumps(manifest).encode()
            for corrupted in (False, True):
                archive = root / ('bad.tar.gz' if corrupted else 'good.tar.gz')
                with tarfile.open(archive, 'w:gz') as stream:
                    for name, value in files.items():
                        if corrupted and name == 'images.tar':
                            value = b'changed'
                        entry = tarfile.TarInfo(name)
                        entry.size = len(value)
                        stream.addfile(entry, io.BytesIO(value))
                destination = root / ('bad' if corrupted else 'good')
                destination.mkdir()
                if corrupted:
                    with self.assertRaisesRegex(ValueError, '校验失败'):
                        RELEASE.unpack(archive, destination)
                else:
                    self.assertEqual(RELEASE.unpack(archive, destination)['version'], 'test-1')

    def test_upgrade_preserves_failure_maintenance_and_stops_after_backup_failure(self):
        """完整编排使用永久发布目录；健康失败保留维护入口，备份失败不修改现有配置。"""
        for backup_failure in (False, True):
            with tempfile.TemporaryDirectory() as temporary:
                state = Path(temporary)
                (state / '.env').write_text('C2K_DATABASE_PASSWORD=unchanged\n')
                images = {name: {'tag': name, 'id': 'sha256:' + 'a' * 64} for name in RELEASE.SERVICES}
                images['postgres']['tag'] = 'pgvector/pgvector:0.8.1-pg17'
                metadata = {'version': 'test', 'platform': 'linux/amd64', 'images': images}
                calls = []

                def unpack(archive, directory):
                    """生成测试发布脚本文件，避免实际解压大镜像。"""
                    (directory / 'manifest.json').write_text('{}')
                    return metadata

                def compose(args, env, command, **kwargs):
                    """模拟无旧设备容器，启动失败用于检查维护材料持久化。"""
                    calls.append(command)
                    if command[0] == 'up':
                        raise RuntimeError('health failed')
                    return ''

                fake = types.SimpleNamespace(settings=lambda path: {}, project_lock=lambda *args: nullcontext(),
                                             backup=lambda *args: (_ for _ in ()).throw(RuntimeError('backup failed')) if backup_failure else None,
                                             compose=compose, check=lambda *args: None)
                args = types.SimpleNamespace(state=state, project='code2knowledge', embedding=False, archive=state / 'archive')
                with patch.object(RELEASE, 'unpack', side_effect=unpack), patch.object(RELEASE, 'module', return_value=fake), patch.object(RELEASE, 'run', side_effect=lambda command: 'amd64' if command[1] == 'info' else 'sha256:' + 'a' * 64), patch.object(RELEASE.subprocess, 'run'):
                    with self.assertRaises(RuntimeError):
                        RELEASE.upgrade(args)
                if backup_failure:
                    self.assertEqual((state / '.env').read_text(), 'C2K_DATABASE_PASSWORD=unchanged\n')
                    self.assertFalse(any(command[0] == 'up' for command in calls))
                else:
                    pending = json.loads((state / 'pending-release.json').read_text())
                    self.assertTrue((Path(pending['directory']) / 'manifest.json').exists())
                    self.assertFalse((state / 'active-release.json').exists())

    def test_partial_upgrade_preserves_other_services(self):
        """只更新web时保留其他镜像和端口，成功记录仍包含全部启用服务。"""
        with tempfile.TemporaryDirectory() as temporary:
            state = Path(temporary)
            settings = {'C2K_BACKEND_IMAGE': 'code2knowledge/backend:old',
                        'C2K_EMBEDDING_IMAGE': 'code2knowledge/embedding:old',
                        'POSTGRES_IMAGE': 'pgvector/pgvector:0.8.1-pg17',
                        'C2K_HTTP_PORT': '8179', 'C2K_RELEASE_EMBEDDING': 'true'}
            (state / '.env').write_text(''.join(key + '=' + value + '\n' for key, value in settings.items()))
            models = state / 'models' / 'test'
            models.mkdir(parents=True)
            (models / 'modules.json').write_text('[]')
            identity = 'sha256:' + 'b' * 64
            metadata = {'version': 'new', 'platform': 'linux/amd64',
                        'images': {'web': {'tag': 'code2knowledge/web:new', 'id': identity}}}

            def unpack(archive, directory):
                """生成已验证包的隔离清单占位，不加载真实镜像。"""
                (directory / 'manifest.json').write_text('{}')
                return metadata

            def run(command):
                """模拟目标架构镜像及导入后身份，不访问Docker。"""
                if command[1] == 'info':
                    return 'amd64'
                if '{{.Id}}' in command:
                    return identity
                return json.dumps([{'Os': 'linux', 'Architecture': 'amd64', 'Id': identity}])

            fake = types.SimpleNamespace(settings=lambda path: settings,
                                         project_lock=lambda *args: nullcontext(), backup=lambda *args: None,
                                         compose=lambda *args, **kwargs: '', check=lambda *args: None)
            args = types.SimpleNamespace(state=state, project='code2knowledge', embedding=False, archive=state / 'archive')
            with patch.object(RELEASE, 'unpack', side_effect=unpack), patch.object(RELEASE, 'module', return_value=fake), patch.object(RELEASE, 'run', side_effect=run), patch.object(RELEASE.subprocess, 'run'):
                RELEASE.upgrade(args)
            result = (state / '.env').read_text()
            for key, value in settings.items():
                self.assertIn(key + '=' + value + '\n', result)
            self.assertIn('C2K_WEB_IMAGE=code2knowledge/web:new', result)
            active = json.loads((state / 'active-release.json').read_text())
            self.assertEqual(set(active['images']), set(RELEASE.SERVICES) - {'runtime'})

    def test_missing_inherited_image_stops_before_load_and_backup(self):
        """部分包缺少基础镜像时阻断加载与备份，不修改配置。"""
        with tempfile.TemporaryDirectory() as temporary:
            state = Path(temporary)
            (state / '.env').write_text('C2K_HTTP_PORT=8179\n')
            metadata = {'version': 'new', 'platform': 'linux/amd64', 'images': {'web': {'tag': 'web'}}}
            fake = types.SimpleNamespace(settings=lambda path: {}, backup=__import__('unittest.mock').mock.Mock())

            def run(command):
                """模拟Docker存在但本机缺少应用依赖镜像。"""
                if command[1] == 'info':
                    return 'amd64'
                raise __import__('subprocess').CalledProcessError(1, command)

            with patch.object(RELEASE, 'unpack', return_value=metadata), patch.object(RELEASE, 'module', return_value=fake), patch.object(RELEASE, 'run', side_effect=run), patch.object(RELEASE.subprocess, 'run') as process:
                with self.assertRaisesRegex(ValueError, '缺少本地服务镜像'):
                    RELEASE.upgrade(types.SimpleNamespace(state=state, project='code2knowledge', embedding=False, archive=state / 'archive'))
                process.assert_not_called()
                fake.backup.assert_not_called()
            self.assertEqual((state / '.env').read_text(), 'C2K_HTTP_PORT=8179\n')

    def test_format_two_accepts_partial_and_rejects_unknown_services(self):
        """新格式允许单服务归档，未知服务和空镜像列表拒绝。"""
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for services in ({'web'}, {'other'}, set()):
                files = {name: b'content' for name in ('images.tar', 'deploy.py', 'compose.yaml', 'release.py')}
                manifest = {'format': 2, 'version': 'test', 'platform': 'linux/amd64',
                            'images': {service: {'tag': f'code2knowledge/{service}:test', 'id': 'sha256:' + 'a' * 64} for service in services},
                            'files': {name: __import__('hashlib').sha256(value).hexdigest() for name, value in files.items()}}
                files['manifest.json'] = json.dumps(manifest).encode()
                archive = root / 'package.tar.gz'
                with tarfile.open(archive, 'w:gz') as stream:
                    for name, value in files.items():
                        entry = tarfile.TarInfo(name)
                        entry.size = len(value)
                        stream.addfile(entry, io.BytesIO(value))
                destination = root / ('-'.join(services) or 'empty')
                destination.mkdir()
                if services == {'web'}:
                    self.assertEqual(set(RELEASE.unpack(archive, destination)['images']), {'web'})
                else:
                    with self.assertRaisesRegex(ValueError, '镜像列表无效'):
                        RELEASE.unpack(archive, destination)

    def test_format_three_upgrade_transition_and_runtime_only(self):
        """首次必须含Web；迁移后运行时独立更新保留应用版本，记录分发状态。"""
        for split, service in ((False, 'backend'), (False, 'web'), (True, 'runtime')):
            with tempfile.TemporaryDirectory() as temporary:
                state = Path(temporary)
                values = {'C2K_BACKEND_IMAGE': 'backend-old', 'C2K_WEB_IMAGE': 'web-old',
                          'C2K_RUNTIME_IMAGE': 'runtime-old'}
                if split:
                    values['C2K_DOWNLOADS_SPLIT'] = 'true'
                (state / '.env').write_text(''.join(key + '=' + value + '\n' for key, value in values.items()))
                identity = 'sha256:' + 'e' * 64
                metadata = {'format': 3, 'version': 'new', 'platform': 'linux/amd64',
                            'images': {service: {'tag': service + '-new', 'id': identity}}}

                def unpack(archive, directory):
                    """只生成无私密信息的发布目录标记。"""
                    (directory / 'manifest.json').write_text('{}')
                    return metadata

                def run(command):
                    """模拟镜像检查及架构，不访问真实Docker。"""
                    if command[1] == 'info':
                        return 'amd64'
                    if '{{.Id}}' in command:
                        return identity
                    return json.dumps([{'Os': 'linux', 'Architecture': 'amd64', 'Id': identity}])

                fake = types.SimpleNamespace(settings=lambda path: values, project_lock=lambda *args: nullcontext(),
                                             backup=__import__('unittest.mock').mock.Mock(),
                                             compose=lambda *args, **kwargs: '', check=lambda *args: None)
                args = types.SimpleNamespace(state=state, project='code2knowledge', embedding=False, archive=state / 'archive')
                with patch.object(RELEASE, 'unpack', side_effect=unpack), patch.object(RELEASE, 'module', return_value=fake), patch.object(RELEASE, 'run', side_effect=run), patch.object(RELEASE.subprocess, 'run') as process:
                    if not split and service != 'web':
                        with self.assertRaisesRegex(ValueError, '首次拆分'):
                            RELEASE.upgrade(args)
                        process.assert_not_called()
                        fake.backup.assert_not_called()
                    else:
                        args.no_backup = split
                        RELEASE.upgrade(args)
                        if split:
                            fake.backup.assert_not_called()
                        else:
                            fake.backup.assert_called_once()
                        result = (state / '.env').read_text()
                        self.assertIn('C2K_DOWNLOADS_SPLIT=true', result)
                        self.assertIn('C2K_' + service.upper() + '_IMAGE=' + service + '-new', result)
                        if service == 'runtime':
                            self.assertIn('C2K_WEB_IMAGE=web-old', result)
                            self.assertIn('C2K_BACKEND_IMAGE=backend-old', result)

    def test_split_runtime_reuses_legacy_image_by_identity(self):
        """首次拆分以旧Web摘要保留下载，不随新Web标签替换；检查归档存在。"""
        metadata = {'format': 3, 'platform': 'linux/amd64',
                    'images': {name: {} for name in ('backend', 'web', 'postgres')}}
        identity = 'sha256:' + 'c' * 64
        with patch.object(RELEASE, 'run', return_value=json.dumps([{'Os': 'linux', 'Architecture': 'amd64', 'Id': identity}])), patch.object(RELEASE.subprocess, 'run') as invoke:
            inherited = RELEASE.inherited_images(metadata, {'C2K_WEB_IMAGE': 'old-web'}, False)
        self.assertEqual(inherited['runtime'], {'tag': identity, 'id': identity})
        self.assertIn('--network', invoke.call_args.args[0])

    def test_split_runtime_preserves_independent_version(self):
        """后续平台更新沿用独立运行时镜像，不再访问旧Web。"""
        metadata = {'format': 3, 'platform': 'linux/amd64',
                    'images': {name: {} for name in ('backend', 'web', 'postgres')}}
        with patch.object(RELEASE, 'run', return_value=json.dumps([{'Os': 'linux', 'Architecture': 'amd64', 'Id': 'sha256:' + 'd' * 64}])) as inspect, patch.object(RELEASE.subprocess, 'run') as invoke:
            inherited = RELEASE.inherited_images(metadata, {'C2K_RUNTIME_IMAGE': 'runtime-v1'}, False)
        self.assertEqual(inherited['runtime']['tag'], 'runtime-v1')
        self.assertEqual(inspect.call_args.args[0][-1], 'runtime-v1')
        invoke.assert_not_called()

    def test_missing_legacy_downloads_blocks_migration(self):
        """旧镜像不含安装包时阻断迁移，要求提供独立运行时包。"""
        metadata = {'format': 3, 'platform': 'linux/amd64',
                    'images': {name: {} for name in ('backend', 'web', 'postgres')}}
        with patch.object(RELEASE, 'run', return_value=json.dumps([{'Os': 'linux', 'Architecture': 'amd64', 'Id': 'sha256:' + 'd' * 64}])), patch.object(RELEASE.subprocess, 'run', side_effect=__import__('subprocess').CalledProcessError(1, 'test')):
            with self.assertRaises(ValueError):
                RELEASE.inherited_images(metadata, {}, False)

    def test_archive_path_escape_is_rejected(self):
        """归档不能写出临时目录，也不接受符号链接。"""
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / 'bad.tar.gz'
            with tarfile.open(archive, 'w:gz') as stream:
                stream.addfile(tarfile.TarInfo('../outside'))
            with self.assertRaises(ValueError):
                RELEASE.unpack(archive, root)
            self.assertFalse((root.parent / 'outside').exists())


if __name__ == '__main__':
    unittest.main()
