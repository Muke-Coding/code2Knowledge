/** 工具定位信息的隐私回归：兼容双供应商封套，正文和认证字段永不投影。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolSummary } from './acp-tool-summary.js';
await test('Claude延迟参数和Codex封套显示定位字段，不复制正文及未知字段', () => {
  assert.deepEqual(toolSummary('c2k_knowledge: list_files', {}), { title: '列出文件' });
  assert.deepEqual(toolSummary('c2k_knowledge: list_files', { prefix: 'code/', offset: 200 }), {
    title: '列出文件',
    input: 'code/ · 偏移 200',
  });
  const summary = toolSummary('mcp.c2k_knowledge.write_asset', {
    server: 'c2k_knowledge',
    tool: 'write_asset',
    arguments: {
      path: 'overview.md',
      content: 'private-content',
      authorization: 'private-auth',
      query: 'private-extra-field',
    },
  });
  assert.deepEqual(summary, { title: '写入产物', input: 'overview.md' });
  assert.deepEqual(toolSummary('unknown', { path: 'private-path' }), {});
  assert.deepEqual(toolSummary('other_c2k_knowledge: read_file', { path: 'private-path' }), {});
  assert.deepEqual(
    toolSummary('mcp.c2k_knowledge.read_file', {
      server: 'other',
      tool: 'read_file',
      arguments: { path: 'private-path' },
    }),
    { title: '读取文件' },
  );
  assert.deepEqual(
    toolSummary('mcp__c2k_knowledge__read_file', {
      path: 'code/main.ts',
      startLine: 12,
      lineCount: 40,
    }),
    {
      title: '读取文件',
      input: 'code/main.ts · 起始行 12 · 行数 40',
    },
  );
});
