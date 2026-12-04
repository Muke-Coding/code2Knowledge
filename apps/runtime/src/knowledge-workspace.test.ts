/** 受控任务工具验收；真实MCP stdio协议验证分页、读取、搜索、写入与越界拒绝，不借用个人CLI或模型账号。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { knowledgeTool, type KnowledgeWorkspace } from './knowledge-workspace.js';
await test('真实MCP工具只读授权材料、记录原行号并写固定产物，拒绝穿越及链接', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-tools-'));
  const materials = join(root, 'materials'),
    output = join(root, 'output');
  mkdirSync(materials);
  mkdirSync(output);
  writeFileSync(join(materials, 'service.ts'), 'const business = 1;\nreturn business;\n');
  writeFileSync(join(output, 'overview.md'), '模板');
  const workspace: KnowledgeWorkspace = {
    materials,
    output,
    paths: ['service.ts'],
    outputs: ['overview.md'],
    reads: join(root, 'reads'),
  };
  const manifest = join(root, 'workspace.json');
  writeFileSync(manifest, JSON.stringify(workspace));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./knowledge-mcp.js', import.meta.url)), manifest],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'c2k-test', version: '1.0.0' });
  try {
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 7);
    const listed = await client.callTool({ name: 'list_files', arguments: {} });
    assert.match(JSON.stringify(listed), /service.ts/);
    const read = await client.callTool({
      name: 'read_file',
      arguments: { path: 'service.ts', startLine: 2, lineCount: 1 },
    });
    assert.match(JSON.stringify(read), /2: return business/);
    assert.match(readFileSync(workspace.reads, 'utf8'), /"start":2,"end":2/);
    const search = await client.callTool({
      name: 'search_files',
      arguments: { query: 'business' },
    });
    assert.match(JSON.stringify(search), /service.ts/);
    const denied = await client.callTool({
      name: 'read_file',
      arguments: { path: '../workspace.json' },
    });
    assert.equal(denied.isError, true);
    await client.callTool({
      name: 'write_asset',
      arguments: { path: 'overview.md', content: '# 合成业务知识' },
    });
    assert.equal(readFileSync(join(output, 'overview.md'), 'utf8'), '# 合成业务知识');
    const writeDenied = await client.callTool({
      name: 'write_asset',
      arguments: { path: '../escaped', content: '拒绝' },
    });
    assert.equal(writeDenied.isError, true);
    if (process.platform !== 'win32') {
      symlinkSync(manifest, join(materials, 'link'));
      await assert.rejects(
        knowledgeTool({ ...workspace, paths: ['link'] }, 'read_file', { path: 'link' }),
      );
    }
  } finally {
    await client.close();
    rmSync(root, { recursive: true, force: true });
  }
});
await test('文件目录超过单页仍可继续读取，不截断授权来源清单', async () => {
  const workspace = {
    paths: Array.from({ length: 251 }, (_, index) => 'file-' + index),
    materials: '',
    output: '',
    outputs: [],
    reads: '',
  };
  const first = JSON.parse(await knowledgeTool(workspace, 'list_files', {}));
  const second = JSON.parse(
    await knowledgeTool(workspace, 'list_files', { offset: first.nextOffset }),
  );
  assert.equal(first.paths.length + second.paths.length, 251);
  assert.equal(second.nextOffset, null);
});
