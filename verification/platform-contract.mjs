/** 平台公开视图生成器；源JSON Schema维护职责与字段说明，支持必填字段、字符串数组、已声明对象引用数组及显式开放的元数据对象；不支持的结构显式拒绝。 */
import { readFileSync, writeFileSync } from 'node:fs';
const source = JSON.parse(
  readFileSync(new URL('../packages/contracts/src/platform.schema.json', import.meta.url), 'utf8'),
);
/**
 * 将已声明Schema字段转为TypeScript；仅支持本仓库契约需要的类型、引用和显式null，不接受任意组合。
 * @param {object} field 当前字段Schema，不为空。
 * @returns {string} 对应类型表达式；引用必须指向本源文件的定义。
 * @throws {Error} 未注册引用、未知类型或开放对象未显式声明时拒绝生成。
 */
function fieldType(field) {
  if (field.$ref) {
    const name = field.$ref.match(/^#\/\$defs\/([A-Za-z][A-Za-z0-9]*)$/)?.[1];
    if (!name || !source.$defs[name]) throw new Error('未注册的类型引用');
    return name;
  }
  if (Array.isArray(field.type)) {
    if (field.type.length !== 2 || !field.type.includes('null'))
      throw new Error('仅支持显式可空字段');
    return fieldType({ ...field, type: field.type.find((value) => value !== 'null') }) + ' | null';
  }
  if (field.enum) return field.enum.map((value) => JSON.stringify(value)).join(' | ');
  if (field.type === 'array') return `(${fieldType(field.items)})[]`;
  if (field.type === 'object' && field.additionalProperties?.type === 'string')
    return 'Record<string, string>';
  if (field.type === 'object' && field.additionalProperties === true)
    return 'Record<string, unknown>';
  if (field.type === 'integer') return 'number';
  if (['string', 'boolean'].includes(field.type)) return field.type;
  throw new Error('不支持的字段类型');
}
let output = '/** 自动生成的平台响应类型；源 platform.schema.json，禁止直接修改。 */\n';
for (const [name, schema] of Object.entries(source.$defs)) {
  if (schema.type !== 'object' || schema.additionalProperties !== false)
    throw new Error('生成器仅支持具有显式required清单的对象');
  output += `/** ${schema.description} */\nexport interface ${name} {\n`;
  for (const [key, field] of Object.entries(schema.properties)) {
    output += `  /** ${field.description} */\n  ${key}${schema.required.includes(key) ? '' : '?'}: ${fieldType(field)};\n`;
  }
  output += '}\n';
}
const target = new URL('../packages/contracts/src/platform.generated.ts', import.meta.url);
if (process.argv.includes('--write')) writeFileSync(target, output);
else if (readFileSync(target, 'utf8') !== output)
  throw new Error(
    '平台视图类型与源Schema不一致，请执行node verification/platform-contract.mjs --write',
  );

// 本地推理与平台共享模型白名单；维度和查询前缀在部署源维护，禁止各端重复定义。
const modelCatalog = readFileSync(
  new URL('../deploy/local-embedding/models.json', import.meta.url),
  'utf8',
);
const modelTarget = new URL(
  '../backend/src/main/resources/builtin-embedding-models.json',
  import.meta.url,
);
if (process.argv.includes('--write')) writeFileSync(modelTarget, modelCatalog);
else if (readFileSync(modelTarget, 'utf8') !== modelCatalog)
  throw new Error('内置模型目录未同步，请运行platform-contract.mjs --write');
