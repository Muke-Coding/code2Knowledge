"""部署入口隔离回归；不调用真实Docker、不读取现有凭证，验证初始化、错误阻断和备份恢复控制。"""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('c2k_deploy', Path(__file__).parents[1] / 'deploy/platform/deploy.py')
DEPLOY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DEPLOY)


class DeploymentTest(unittest.TestCase):
    """部署工具的文件与命令安全边界；临时目录每例隔离，不改业务数据。"""

    def test_initialization_is_private_and_does_not_rotate_credentials(self):
        """重复初始化保留密码，目录0700、配置0600，默认只绑定回环。"""
        with tempfile.TemporaryDirectory() as root:
            state = Path(root) / 'state'
            config = DEPLOY.initialize(state)
            first = config.read_text()
            DEPLOY.initialize(state)
            self.assertEqual(first, config.read_text())
            self.assertEqual(config.stat().st_mode & 0o777, 0o600)
            self.assertEqual(state.stat().st_mode & 0o777, 0o700)
            values = DEPLOY.settings(config)
            self.assertEqual(values['C2K_BIND_ADDRESS'], '127.0.0.1')
            self.assertGreaterEqual(len(values['C2K_BOOTSTRAP_PASSWORD']), 16)

    def test_login_methods_require_available_authentication(self):
        """关闭全部方式、错误开关或无效LDAP配置必须在重启服务前被阻止。"""
        with tempfile.TemporaryDirectory() as root:
            config = DEPLOY.initialize(Path(root))
            original = config.read_text()
            for options in (
                'C2K_LOCAL_LOGIN_ENABLED=false\nC2K_LDAP_LOGIN_ENABLED=false\n',
                'C2K_LOCAL_LOGIN_ENABLED=maybe\n',
                'C2K_LDAP_LOGIN_ENABLED=true\n',
                'C2K_LDAP_LOGIN_ENABLED=true\nC2K_LDAP_URL=ldap://directory.example:389\n',
            ):
                base = '\n'.join(line for line in original.splitlines() if not line.startswith('C2K_LOCAL_LOGIN_ENABLED='))
                config.write_text(base + '\n' + options)
                with self.assertRaises(ValueError):
                    DEPLOY.settings(config)
            config.write_text(base + '\nC2K_LOCAL_LOGIN_ENABLED=false\nC2K_LDAP_LOGIN_ENABLED=true\nC2K_LDAP_URL=ldaps://directory.example:636\n')
            self.assertEqual(DEPLOY.settings(config)['C2K_LOCAL_LOGIN_ENABLED'], 'false')

    def test_symlink_and_missing_configuration_are_rejected(self):
        """符号链接不能间接覆盖其他配置，未初始化不能启动。"""
        with tempfile.TemporaryDirectory() as root:
            actual = Path(root) / 'actual'
            actual.mkdir()
            linked = Path(root) / 'linked'
            linked.symlink_to(actual)
            with self.assertRaises(ValueError):
                DEPLOY.initialize(linked)
            with self.assertRaises(ValueError):
                DEPLOY.settings(actual / '.env')

    def test_state_cannot_live_in_allowlisted_source_tree(self):
        """自定义私有目录不能位于会发送给构建器的源码树，默认部署state仍允许。"""
        repository = DEPLOY.ROOT.parents[1]
        for name in ('apps/web/public/private-state', 'backend/src/private-state', 'scripts/private-state'):
            with self.assertRaises(ValueError):
                DEPLOY.validate_state(repository / name)
        DEPLOY.validate_state(DEPLOY.ROOT / 'state')
        DEPLOY.validate_state(repository / '.local/deploy-test')

    def test_invalid_configuration_does_not_echo_secret(self):
        """重复键、插值、弱密码、无效端口与不完整S3在执行Docker前阻断，诊断不含原值。"""
        with tempfile.TemporaryDirectory() as root:
            config = DEPLOY.initialize(Path(root))
            original = config.read_text()
            variants = ['C2K_HTTP_PORT=99999', 'C2K_HTTP_PORT=$(secret-command)',
                        'C2K_DATABASE_PASSWORD=private-test-secret', 'C2K_COOKIE_SECURE=maybe',
                        'C2K_CANDIDATE_STORAGE=s3']
            for change in variants:
                key = change.split('=')[0]
                modified = '\n'.join(change if line.startswith(key + '=') else line for line in original.splitlines())
                if key == 'C2K_DATABASE_PASSWORD':
                    modified += '\n' + change
                config.write_text(modified)
                with self.assertRaises(ValueError) as caught:
                    DEPLOY.settings(config)
                self.assertNotIn('private-test-secret', str(caught.exception))
                self.assertNotIn('secret-command', str(caught.exception))

    def test_gitlab_token_json_environment_is_literal_and_private(self):
        """令牌JSON允许引号但拒绝插值，错误不回显秘密；普通环境值仍禁止引号。"""
        with tempfile.TemporaryDirectory() as root:
            config = DEPLOY.initialize(Path(root))
            original = config.read_text()
            value = '{"enterprise":"synthetic-credential"}'
            config.write_text(original + 'C2K_GITLAB_TOKENS=' + value + '\n')
            self.assertEqual(DEPLOY.settings(config)['C2K_GITLAB_TOKENS'], value)
            for invalid in ('{private-invalid', '{"enterprise":"$private"}', '{"enterprise":42}'):
                config.write_text(original + 'C2K_GITLAB_TOKENS=' + invalid + '\n')
                with self.assertRaises(ValueError) as caught:
                    DEPLOY.settings(config)
                self.assertNotIn('private', str(caught.exception))

    def test_docker_failures_are_redacted(self):
        """Docker底层错误可能包含环境凭证，公开异常不回显stderr。"""
        result = types.SimpleNamespace(returncode=1, stderr=b'private-test-secret', stdout=b'')
        with patch.object(DEPLOY.subprocess, 'run', return_value=result):
            with self.assertRaises(RuntimeError) as caught:
                DEPLOY.docker(['compose', 'version'], {})
            self.assertNotIn('private-test-secret', str(caught.exception))

    def test_compose_scopes_project_and_never_removes_volumes(self):
        """Compose命令显式指定项目、配置和目录，不隐式删除数据卷。"""
        args = types.SimpleNamespace(project='isolated', state=Path('/private/state'), embedding=True)
        with patch.object(DEPLOY, 'docker', return_value='') as run:
            DEPLOY.compose(args, {}, ['down', '--remove-orphans'])
            command = run.call_args.args[0]
            self.assertIn('isolated', command)
            self.assertIn('/private/state/.env', command)
            self.assertIn('--profile', command)
            self.assertNotIn('-v', command)
            self.assertNotIn('--volumes', command)

    def test_backup_restarts_only_previously_running_apps_after_failure(self):
        """数据库备份失败仍恢复原运行应用，不启动之前停止的embedding，不留下完成标记。"""
        with tempfile.TemporaryDirectory() as root:
            state = Path(root)
            DEPLOY.initialize(state)
            args = types.SimpleNamespace(project='isolated', state=state, embedding=False)
            calls = []

            def invoke(args, env, command, **kwargs):
                """记录隔离Compose命令并模拟pg_dump失败；返回固定运行服务清单。"""
                calls.append(command)
                if command[0] == 'ps':
                    return 'postgres\nbackend\nweb\n'
                if command[0] == 'exec':
                    raise RuntimeError('隔离备份故障')
                return ''

            with patch.object(DEPLOY, 'compose', side_effect=invoke), patch.object(DEPLOY, 'backend_storage', return_value='local'):
                with self.assertRaises(RuntimeError):
                    DEPLOY.backup(args, {})
            self.assertIn(['stop', 'web', 'backend'], calls)
            self.assertIn(['start', 'backend', 'web'], calls)
            self.assertEqual(list(state.glob('backups/*/complete.json')), [])

    def test_s3_backup_refuses_incomplete_consistency_claim(self):
        """外部对象存储不被本地卷备份覆盖；明确拒绝误报完整备份。"""
        with self.assertRaises(ValueError):
            DEPLOY.backup(None, {'C2K_CANDIDATE_STORAGE': 's3'})

    def test_actual_storage_drift_is_rejected_before_stopping_apps(self):
        """运行容器仍为S3时即使配置已改local也拒绝备份，不停止任何服务。"""
        args = types.SimpleNamespace()
        with patch.object(DEPLOY, 'compose', return_value='container-id') as compose, patch.object(DEPLOY, 'docker', return_value='s3'):
            with self.assertRaises(ValueError):
                DEPLOY.backup(args, {'C2K_CANDIDATE_STORAGE': 'local'})
            self.assertEqual(compose.call_count, 1)

    def test_project_lock_releases_own_lock_even_when_operation_fails(self):
        """部署失败仍按ID释放自己的锁，不按名称误删其他操作的锁。"""
        args = types.SimpleNamespace(project='isolated')
        with patch.object(DEPLOY, 'compose', return_value=''), patch.object(DEPLOY, 'docker', side_effect=['image-id', 'lock-id', '']) as docker:
            with self.assertRaisesRegex(ValueError, 'operation'):
                with DEPLOY.project_lock(args, {}):
                    raise ValueError('operation')
            self.assertIn('isolated-deploy-lock', docker.call_args_list[1].args[0])
            self.assertEqual(docker.call_args_list[2].args[0], ['rm', 'lock-id'])

    def test_upgrade_lock_uses_new_release_instead_of_removed_old_image(self):
        """构建替换标签后旧容器摘要可能不可创建；锁优先使用新发布标签，不能阻断升级。"""
        args = types.SimpleNamespace(project='isolated')
        with patch.object(DEPLOY, 'compose', side_effect=AssertionError('不应读取旧镜像')), patch.object(DEPLOY, 'docker', side_effect=['new-image', 'lock-id', '']) as docker:
            with DEPLOY.project_lock(args, {'C2K_BACKEND_IMAGE': 'customer/backend:release-2'}):
                pass
            self.assertIn('customer/backend:release-2', docker.call_args_list[1].args[0])

    def test_competing_project_lock_never_removes_existing_lock(self):
        """守护进程已有锁时立即拒绝，不进入业务操作，也不释放别人的锁。"""
        args = types.SimpleNamespace(project='isolated')
        with patch.object(DEPLOY, 'compose', return_value=''), patch.object(DEPLOY, 'docker', side_effect=['image-id', RuntimeError('busy')]) as docker:
            with self.assertRaises(RuntimeError):
                with DEPLOY.project_lock(args, {}):
                    self.fail('锁竞争不得进入临界区')
            self.assertEqual(docker.call_count, 2)

    def test_missing_models_do_not_block_maintenance(self):
        """权重挂载丢失时仍允许status，防止修复前连维护状态也不可查询。"""
        with tempfile.TemporaryDirectory() as root:
            state = Path(root)
            config = DEPLOY.initialize(state)
            with config.open('a') as stream:
                stream.write('C2K_MODEL_DIRECTORY=' + str(state / 'missing') + '\n')
            with patch.object(DEPLOY.sys, 'argv', ['deploy.py', 'status', '--state', root, '--embedding']), patch.object(DEPLOY, 'docker', return_value=''), patch.object(DEPLOY, 'compose', return_value='') as compose:
                DEPLOY.main()
                self.assertEqual(compose.call_args.args[2], ['ps'])

    def test_healthcheck_requires_all_expected_healthy_services(self):
        """仅running不等于健康；选择embedding时也必须验证其健康。"""
        args = types.SimpleNamespace(embedding=True)
        rows = '\n'.join(json.dumps({'Service': name, 'State': 'running', 'Health': 'healthy'}) for name in ['postgres', 'backend', 'web'])
        with patch.object(DEPLOY, 'compose', return_value=rows):
            with self.assertRaisesRegex(RuntimeError, 'embedding'):
                DEPLOY.check(args, {})


if __name__ == '__main__':
    unittest.main()
