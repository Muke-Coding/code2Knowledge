/** 本地开发PG17向量环境升级；先备份并在新卷恢复校验，旧容器和原卷保持可回退，不用于客户生产自动迁移。 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { environment, containerName } from './local-environment.mjs';
const env = environment();
/** 固定官方pgvector版本及镜像摘要，PG主版本保持17。 */
const image =
  'pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21';
/** 原开发容器快照名；存在即停止重复升级，要求先明确检查。 */
const original = containerName + '-prevector';
/** 隔离恢复验证容器，不复用其他应用服务。 */
const staging = containerName + '-vector-restore';
/** 新PG17数据卷，与原卷分离，不覆盖旧数据。 */
const volume = 'c2k-platform-local-vector-data';
/** @param {string[]} args 固定Docker命令，不包含秘密 @param {object} options 可选私有二进制stdin @returns {Buffer} 有界命令输出，不自动打印 @throws {Error} Docker失败或超时中止，不移除原卷 */
function docker(args, options = {}) {
  return execFileSync('docker', args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 120000,
    maxBuffer: 268435456,
    ...options,
  });
}
/** @param {string} name 当前项目容器 @returns {boolean} 是否存在；读取失败时认为不存在，不触碰其他容器 */
function exists(name) {
  try {
    docker(['inspect', name]);
    return true;
  } catch {
    return false;
  }
}
/** @param {string} name 本项目运行容器 @returns {string} 关键表行数摘要，用于恢复前后精确比较 @throws {Error} SQL或容器访问失败 */
function counts(name) {
  return docker([
    'exec',
    name,
    'psql',
    '-U',
    'code2knowledge',
    '-d',
    'code2knowledge',
    '-Atc',
    'SELECT (SELECT count(*) FROM c2k_account),(SELECT count(*) FROM c2k_source),(SELECT count(*) FROM c2k_candidate),(SELECT count(*) FROM c2k_workorder)',
  ])
    .toString()
    .trim();
}
if (exists(original) || exists(staging))
  throw new Error('存在先前升级容器，请先核对恢复状态，不自动覆盖');
if (
  docker([
    'inspect',
    '--format',
    '{{ index .Config.Labels "com.code2knowledge.purpose" }}',
    containerName,
  ])
    .toString()
    .trim() !== 'local-development'
)
  throw new Error('数据库容器不属于本项目');
const before = counts(containerName);
mkdirSync('.local/backups', { recursive: true, mode: 0o700 });
const dump = docker([
  'exec',
  containerName,
  'pg_dump',
  '-U',
  'code2knowledge',
  '-d',
  'code2knowledge',
  '-Fc',
]);
const backup = resolve(
  '.local/backups',
  'pre-vector-' + new Date().toISOString().replaceAll(':', '-') + '.dump',
);
writeFileSync(backup, dump, { mode: 0o600, flag: 'wx' });
docker([
  'run',
  '-d',
  '--name',
  staging,
  '--label',
  'com.code2knowledge.purpose=vector-upgrade',
  '--env-file',
  resolve('.local/postgres.env'),
  '-v',
  volume + ':/var/lib/postgresql/data',
  image,
]);
try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      docker(['exec', staging, 'pg_isready', '-U', env.C2K_DATABASE_USER]);
      ready = true;
      break;
    } catch {
      await new Promise((done) => setTimeout(done, 500));
    }
  }
  if (!ready) throw new Error('恢复数据库未就绪');
  docker(
    [
      'exec',
      '-i',
      staging,
      'pg_restore',
      '-U',
      'code2knowledge',
      '-d',
      'code2knowledge',
      '--no-owner',
      '--exit-on-error',
    ],
    { input: dump },
  );
  if (counts(staging) !== before) throw new Error('恢复行数核对失败，原库未改动');
  docker([
    'exec',
    staging,
    'psql',
    '-U',
    'code2knowledge',
    '-d',
    'code2knowledge',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    'CREATE EXTENSION vector',
  ]);
  docker(['stop', staging]);
  docker(['rm', staging]);
  docker(['stop', containerName]);
  docker(['rename', containerName, original]);
  try {
    docker([
      'run',
      '-d',
      '--name',
      containerName,
      '--label',
      'com.code2knowledge.purpose=local-development',
      '--env-file',
      resolve('.local/postgres.env'),
      '-p',
      '127.0.0.1:16432:5432',
      '-v',
      volume + ':/var/lib/postgresql/data',
      image,
    ]);
    let healthy = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        docker(['exec', containerName, 'pg_isready', '-U', env.C2K_DATABASE_USER]);
        healthy = true;
        break;
      } catch {
        await new Promise((done) => setTimeout(done, 500));
      }
    }
    if (!healthy || counts(containerName) !== before) throw new Error('升级后健康或行数校验失败');
  } catch (error) {
    if (exists(containerName)) docker(['rm', '-f', containerName]);
    docker(['rename', original, containerName]);
    docker(['start', containerName]);
    throw error;
  }
  console.log(
    '本地PG17已通过新卷备份恢复与行数核对，pgvector已启用。原数据库容器和原卷保留，备份路径：' +
      backup,
  );
} catch {
  if (exists(staging)) docker(['stop', staging]);
  throw new Error('向量升级未完成；原卷和私有备份保留，请检查项目容器状态后恢复，禁止删除原卷');
}
