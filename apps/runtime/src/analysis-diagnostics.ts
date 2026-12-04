/** 任务结束后的本机诊断留存；只接受固定校验码及受控资产定位，不保留源码、宿主路径、模型文字、提示词或账号资料。 */
import { readLocalSecretFile } from './agent-profile.js';
import { isValidationLocations } from './validation-locations.js';
import { privateDirectory } from './store.js';
import { readdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
/**
 * 清理原料前复制受控诊断；最多保留20次任务，诊断失败不能改变任务成功、失败或取消事实。
 * @param home 已验证的设备私有根
 * @param directory 当前任务私有目录
 * @param attemptId 当前平台尝试UUID，不接收模型路径
 * @returns 无诊断或记录不合法时忽略；合法诊断仅本机留存
 */
export function retainValidationDiagnostics(
  home: string,
  directory: string,
  attemptId: string,
): void {
  try {
    if (!/^[a-f0-9-]{36}$/.test(attemptId)) return;
    const records: unknown = JSON.parse(
      readLocalSecretFile(join(directory, 'analysis-validation.json'), 4194304).toString('utf8'),
    );
    const stages = ['SCOPE', 'BATCH', 'MERGE', 'FINAL'];
    const issues = [
      'OUTPUT_FILES',
      'OUTPUT_SIZE',
      'SCOPE_JSON',
      'SCOPE_PATHS',
      'COVERAGE_JSON',
      'COVERAGE_ITEMS',
      'PLACEHOLDER',
      'CONTRACT',
      'REPORT',
      'REVIEW_FACTS',
      'EVIDENCE_PATH',
      'EVIDENCE_RANGE',
    ];
    if (
      !Array.isArray(records) ||
      records.length > 30 ||
      !records.length ||
      records.some(
        (item) =>
          !item ||
          typeof item !== 'object' ||
          !['attempt,issue,stage', 'attempt,issue,locations,stage'].includes(
            Object.keys(item).sort().join(),
          ) ||
          (item.locations !== undefined && !isValidationLocations(item.locations)) ||
          !stages.includes(item.stage) ||
          !issues.includes(item.issue) ||
          !Number.isSafeInteger(item.attempt) ||
          item.attempt < 1,
      )
    )
      return;
    const target = privateDirectory(join(home, 'diagnostics'));
    // 使用完成时间前缀排序；只回收本模块命名的普通文件，不递归操作未知条目。
    const name = Date.now() + '-' + attemptId + '.json';
    writeFileSync(join(target, name), JSON.stringify({ version: 1, attemptId, records }), {
      mode: 0o600,
      flag: 'wx',
    });
    const known = readdirSync(target, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^\d{13}-[a-f0-9-]{36}\.json$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const old of known.slice(0, Math.max(0, known.length - 20))) rmSync(join(target, old));
  } catch {
    /* 排障记录不可写时仍清理原料，不改变平台已经确认的任务事实。 */
  }
}
