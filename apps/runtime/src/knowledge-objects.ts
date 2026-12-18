/** 任务级业务对象写入及派生映射；来源元数据由执行器冻结，引用仍由共享内核最终严格校验。 */
import { staleObjects } from './incremental-merge.js';
import { KnowledgeToolError } from './knowledge-tool-error.js';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parseAsset, validateContract } from '@code2knowledge/kernel';
import { SkillContractFailure } from './skill-adapter.js';
import { evidenceRegistry, resolveEvidence } from './knowledge-evidence.js';
import type { KnowledgeWorkspace } from './knowledge-workspace.js';
import { authorizedPath } from './knowledge-workspace.js';
/** 允许逐条维护的权威对象集合；映射及入口由证据派生，不接受模型重复维护。 */
const collections = [
  'terms',
  'concepts',
  'capabilities',
  'rules',
  'flows',
  'claims',
  'nodes',
  'edges',
];
/** @param workspace 固定任务 @returns 全部授权业务文件的当前结构与正文 @throws {Error} 任一固定文件损坏或越界 */
export async function objectAssets(
  workspace: KnowledgeWorkspace,
): Promise<Map<string, ReturnType<typeof parseAsset>>> {
  const assets = new Map<string, ReturnType<typeof parseAsset>>();
  for (const path of workspace.outputs)
    assets.set(
      path,
      parseAsset(
        path,
        await readFile(await authorizedPath(workspace.output, path, workspace.outputs), 'utf8'),
      ),
    );
  return assets;
}
/** @param target 授权文件绝对路径 @param content 完整新版本 @returns 同目录原子替换，不留下半份知识文件 @throws {Error} 写入或重命名失败 */
export async function saveAsset(target: string, content: string): Promise<void> {
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}
/** @param workspace 固定任务 @param input 对象文件、集合及完整单条对象，按稳定ID替换 @returns 保存位置和当前全包问题；前向引用允许暂存，但不能通过最终校验 @throws {Error} 非法集合、重复ID、伪造来源或证据 */
export async function writeObject(
  workspace: KnowledgeWorkspace,
  input: Record<string, unknown>,
): Promise<string> {
  const path = typeof input.path === 'string' ? input.path : '';
  const collection = typeof input.collection === 'string' ? input.collection : '';
  const target = await authorizedPath(workspace.output, path, workspace.outputs);
  const assets = await objectAssets(workspace);
  const asset = assets.get(path)!;
  if (
    !path.endsWith('.yaml') ||
    path.startsWith('mappings/') ||
    !collections.includes(collection) ||
    !Array.isArray(asset.value[collection])
  )
    throw new KnowledgeToolError('请选择模板中已有对象集合；映射由程序生成');
  const item = resolveEvidence(input.object, await evidenceRegistry(workspace)) as Record<
    string,
    unknown
  >;
  if (
    !item ||
    typeof item !== 'object' ||
    Array.isArray(item) ||
    typeof item.id !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9:_-]*$/.test(item.id)
  )
    throw new KnowledgeToolError('对象须包含稳定id；修改沿用原id');
  if (
    item.evidence !== undefined &&
    (!Array.isArray(item.evidence) ||
      item.evidence.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry)))
  )
    throw new KnowledgeToolError('evidence必须是登记证据对象列表，不能包含null或标量');
  assertExecutionFacts(item);
  if (collection === 'nodes' && Array.isArray(item.evidence)) {
    const evidence = item.evidence.find((entry) => entry?.kind === 'code');
    if (evidence) {
      const codePath = `${evidence.repository}/${evidence.path}`;
      if (item.path !== undefined && item.path !== codePath)
        throw new KnowledgeToolError('图节点path必须与登记代码证据一致');
      item.path = codePath;
    }
  }
  if (
    item.entry_points !== undefined &&
    (!Array.isArray(item.entry_points) ||
      item.entry_points.some((entry) => typeof entry !== 'string'))
  )
    throw new KnowledgeToolError('能力entry_points须为已核实入口节点ID列表，无法核实留空');
  for (const [file, other] of assets)
    for (const [key, values] of Object.entries(other.value)) {
      if (!collections.includes(key) || !Array.isArray(values)) continue;
      if ((file !== path || key !== collection) && values.some((value) => value?.id === item.id))
        throw new KnowledgeToolError('对象ID已归属其他文件或集合，不能重复创建');
    }
  if (
    ['capabilities', 'rules', 'flows'].includes(collection) &&
    Array.isArray(item.evidence) &&
    item.evidence.some((entry) => entry?.kind === 'code' && typeof entry.node_id !== 'string')
  )
    throw new KnowledgeToolError(
      '能力、规则及流程的代码证据须指定node_id，避免把同文件其他符号误作映射',
    );
  const values = asset.value[collection] as Record<string, unknown>[];
  const index = values.findIndex((value) => value.id === item.id);
  if (workspace.delta?.protectedIds.includes(item.id))
    throw new KnowledgeToolError(
      '该对象未命中变化范围，禁止替换或移除。需要扩大分析范围时请全量校准',
    );
  if ('remove' in item) {
    if (
      item.remove !== true ||
      Object.keys(item).length !== 2 ||
      index < 0 ||
      !workspace.delta?.impacted.includes(item.id)
    )
      throw new KnowledgeToolError('仅可明确删除增量影响范围内的已存在对象');
    values.splice(index, 1);
  } else if (index < 0) values.push(item);
  else values[index] = item;
  await saveAsset(target, JSON.stringify(asset.value, null, 2) + '\n');
  return JSON.stringify({
    saved: true,
    path,
    collection,
    id: item.id,
    ...(await checkObjects(workspace)),
  });
}
/** @param value 当前模型对象 @returns 拒绝伪造人工审核和测试记录 @throws {Error} 含非pending审核、负责人或执行结果 */
export function assertExecutionFacts(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertExecutionFacts(item);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  if (
    (record.review_status !== undefined && record.review_status !== 'pending') ||
    (record.owner !== undefined && record.owner !== null) ||
    (Array.isArray(record.executions) && record.executions.length)
  )
    throw new KnowledgeToolError(
      '设备不能代替人工审核或编造测试：review_status须pending、owner须null、executions须空',
    );
  for (const item of Object.values(record)) assertExecutionFacts(item);
}
/** @param workspace 固定任务 @returns 按权威业务对象的代码证据派生映射；不创建或删除业务结论，不猜测节点 */
export async function assembleMappings(workspace: KnowledgeWorkspace): Promise<void> {
  const assets = await objectAssets(workspace);
  const nodes = [...assets.values()].flatMap((asset) =>
    Array.isArray(asset.value.nodes) ? (asset.value.nodes as Record<string, unknown>[]) : [],
  );
  for (const [path, asset] of assets) {
    if (!path.startsWith('mappings/')) continue;
    const value = asset.value;
    const entries: Record<string, unknown>[] = [];
    for (const [collection, key, idKey] of [
      ['capabilities', 'capability_mappings', 'capability_id'],
      ['rules', 'rule_mappings', 'rule_id'],
      ['flows', 'flow_mappings', 'flow_id'],
    ]) {
      const mappings: Record<string, unknown>[] = [];
      for (const source of assets.values())
        for (const claim of (Array.isArray(source.value[collection!])
          ? source.value[collection!]
          : []) as Record<string, unknown>[]) {
          const refs: Record<string, unknown>[] = [];
          const graph = new Set<string>();
          for (const [index, evidence] of (Array.isArray(claim.evidence)
            ? claim.evidence
            : []
          ).entries()) {
            if (!evidence || evidence.kind !== 'code') continue;
            const matching = nodes.filter(
              (node) =>
                node.path === `${evidence.repository}/${evidence.path}` &&
                node.id === evidence.node_id,
            );
            if (!matching.length) continue;
            refs.push({ claim_id: claim.id, index });
            for (const node of matching) graph.add(String(node.id));
          }
          if (refs.length) {
            mappings.push({ [idKey!]: claim.id, graph_nodes: [...graph], evidence_refs: refs });
            if (collection === 'capabilities')
              for (const node_id of Array.isArray(claim.entry_points) ? claim.entry_points : []) {
                entries.push({ node_id, capability_id: claim.id });
              }
          }
        }
      value[key!] = mappings;
    }
    value.entry_points = entries;
    await saveAsset(
      await authorizedPath(workspace.output, path, workspace.outputs),
      JSON.stringify(value, null, 2) + '\n',
    );
  }
}
/** 任务对象契约检查结果；错误数量包含全部问题，提示内容按约束轮流供模型局部修复。 */
export interface KnowledgeCheck {
  /** 结构及引用同时通过，不表示业务审核通过。 */
  valid: boolean;
  /** 全量阻断问题数，不因提示窗口而截断校验。 */
  issueCount: number;
  /** 仅当前模型读取的相对资产与字段约束。 */
  issues: string[];
}
/** @param assets 当前已解析业务快照 @returns 共享内核之外的图端点和明确入口约束，未知引用不能静默丢弃 */
function referenceIssues(assets: Map<string, ReturnType<typeof parseAsset>>): string[] {
  const nodes = new Set(
    [...assets.values()].flatMap((asset) =>
      Array.isArray(asset.value.nodes) ? asset.value.nodes.map((node) => node?.id) : [],
    ),
  );
  const errors: string[] = [];
  for (const [path, asset] of assets) {
    for (const edge of Array.isArray(asset.value.edges) ? asset.value.edges : []) {
      if (!edge || typeof edge !== 'object') continue;
      for (const key of ['from', 'to'])
        if (!nodes.has(edge[key]))
          errors.push(`${path}#${edge.id}：图谱关系引用不存在的节点：${key} -> ${edge[key]}`);
    }
    for (const claim of Array.isArray(asset.value.capabilities) ? asset.value.capabilities : []) {
      if (!claim || typeof claim !== 'object') continue;
      for (const node of Array.isArray(claim.entry_points) ? claim.entry_points : []) {
        if (
          !nodes.has(node) ||
          !(Array.isArray(claim.evidence) ? claim.evidence : []).some(
            (evidence: Record<string, unknown> | null) =>
              evidence?.kind === 'code' && evidence.node_id === node,
          )
        )
          errors.push(`${path}#${claim.id}：能力入口没有对应代码证据：${node}`);
      }
    }
  }
  return errors;
}
/** @param workspace 固定任务 @returns 完整问题数量与轮流投影的同任务修复定位；不是发布或审核授权 */
export async function checkObjects(workspace: KnowledgeWorkspace): Promise<KnowledgeCheck> {
  await assembleMappings(workspace);
  const report = await validateContract(workspace.output);
  const assets = await objectAssets(workspace);
  const errors = [...report.errors, ...referenceIssues(assets)];
  if (workspace.delta) {
    const targets = new Map(workspace.sources?.map((s) => [s.repository, s.commit]));
    for (const [path, asset] of assets)
      for (const id of staleObjects(asset.value, targets))
        errors.push(`${path}#${id}：证据仍指向旧代码，请重新读取并更新该对象`);
  }
  return {
    valid: errors.length === 0,
    issueCount: errors.length,
    issues: new SkillContractFailure(errors).issues,
  };
}
