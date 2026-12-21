/** 设备本地 Git 自检；沿用真实任务拉取路径，结果仅在本机输出，不保存或回传凭证。 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fetchSource, sourceLocator } from './remote-sources.js';
import { AnalysisFailure } from './analysis-failure.js';
import { inspectRepositorySnapshot } from './mainbot-repositories.js';
import { MainbotToolFailure } from './mainbot-tool-failure.js';
import { repositoryRoot } from './source-bindings.js';
import { SourceFetchFailure } from './source-fetch-failure.js';
/** @param url 平台登记的无凭证仓库地址 @param branch 平台登记分支 @param progress 本机阶段提示，不传入凭证 @param environment 当前进程环境，测试可注入隔离 Git 配置 @returns 当前进程环境与真实拉取结果，临时仓库完成后删除 */
export async function diagnoseGit(
  url: string,
  branch: string,
  progress: (message: string) => void = () => {},
  environment: NodeJS.ProcessEnv = process.env,
) {
  sourceLocator(url);
  const context = {
    user: userInfo().username,
    domain: process.env.USERDOMAIN ?? '',
    home: homedir(),
    gitPaths: [] as string[],
    gitVersion: '',
    customGlobalConfig: Boolean(environment.GIT_CONFIG_GLOBAL),
    userProfileMatches: !process.env.USERPROFILE || process.env.USERPROFILE === homedir(),
  };
  try {
    context.gitPaths = execFileSync(
      process.platform === 'win32' ? 'where.exe' : '/usr/bin/which',
      ['git'],
      { env: environment, encoding: 'utf8', windowsHide: true, timeout: 5000 },
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
  } catch {
    // 精简 Linux 环境可能没有 which；Git 自身能否启动才是判据。
  }
  try {
    const version = execFileSync('git', ['--version'], {
      env: environment,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    }).trim();
    context.gitVersion = /^git version [\w.+-]+$/.test(version) ? version : 'unknown';
  } catch {
    return { ok: false, stage: 'TOOL', code: 'SOURCE_FETCH_TOOL', context };
  }
  const directory = await mkdtemp(join(tmpdir(), 'c2k-git-check-'));
  try {
    progress('正在使用当前账号的 Git 配置验证凭证并拉取指定分支；不调用模型。');
    const repository = await fetchSource(
      randomUUID(),
      url,
      branch,
      directory,
      new AbortController().signal,
      environment,
    );
    progress('代码已拉取，正在校验仓库目录与属主。');
    repositoryRoot(repository);
    progress('目录校验通过，正在使用 Main Bot 同一路径读取提交和文件树。');
    const snapshot = await inspectRepositorySnapshot(
      repository,
      {
        branch,
        paths: [],
      },
      new AbortController().signal,
    );
    return {
      ok: true,
      stage: 'COMPLETE',
      code: '',
      commit: snapshot.commit,
      fileCount: snapshot.files.length,
      context,
    };
  } catch (error) {
    if (error instanceof AnalysisFailure && error.code === 'REPOSITORY_INVALID')
      return {
        ok: false,
        stage: 'VALIDATION',
        code: error.code,
        message: '仓库目录校验失败，请检查目录属主、链接及本机访问权限',
        context,
      };
    if (error instanceof MainbotToolFailure)
      return { ok: false, stage: 'READ', code: error.code, message: error.message, context };
    if (!(error instanceof SourceFetchFailure)) throw error;
    return {
      ok: false,
      stage: error.stage,
      code: error.code,
      message: error.message,
      diagnostic: error.diagnostic,
      context,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
