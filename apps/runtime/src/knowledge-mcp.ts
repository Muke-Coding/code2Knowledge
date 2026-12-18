/** 任务专属MCP stdio入口；仅连接执行器写入的本机文件契约，无平台凭证、不开放Shell。 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { KnowledgeToolError } from './knowledge-tool-error.js';
import { saveDraft } from './knowledge-resume.js';
import { readFile } from 'node:fs/promises';
import { knowledgeTool, type KnowledgeWorkspace } from './knowledge-workspace.js';
const workspace = JSON.parse(await readFile(process.argv[2]!, 'utf8')) as KnowledgeWorkspace;
const server = new Server(
  { name: 'c2k_knowledge', version: '1.0.0' },
  { capabilities: { tools: {} } },
);
server.setRequestHandler(ListToolsRequestSchema, () => ({
  tools: [
    {
      name: 'list_files',
      description:
        '分页列出本任务授权材料路径；增量任务changesOnly=true返回Git变更。nextOffset非空时继续读取。',
      inputSchema: {
        type: 'object',
        properties: {
          prefix: { type: 'string' },
          offset: { type: 'integer' },
          changesOnly: { type: 'boolean' },
        },
      },
    },
    {
      name: 'read_file',
      description: '读取授权材料原文件行号；超过单页继续读取，不代表整文件已读。',
      inputSchema: {
        type: 'object',
        required: ['path'],
        properties: {
          path: { type: 'string' },
          startLine: { type: 'integer' },
          lineCount: { type: 'integer' },
        },
      },
    },
    {
      name: 'search_files',
      description: '按字面文本搜索授权材料；分页返回原路径与原行号。',
      inputSchema: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          prefix: { type: 'string' },
          offset: { type: 'integer' },
        },
      },
    },
    {
      name: 'write_object',
      description:
        '按稳定ID新增或替换单个业务对象；path/collection对应模板集合，object含id及完整业务字段。证据使用{evidence_id:读取结果evidence.id,supports:具体结论,symbol:符号,node_id:节点ID}，不手填来源与行号。返回跨文件校验问题，前向引用可继续补齐。',
      inputSchema: {
        type: 'object',
        required: ['path', 'collection', 'object'],
        properties: {
          path: { type: 'string' },
          collection: { type: 'string' },
          object: { type: 'object' },
        },
      },
    },
    {
      name: 'read_asset',
      description: '读取当前业务资产，用于局部修复或查看已登记对象；不能读取材料白名单之外的文件。',
      inputSchema: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } },
    },
    {
      name: 'check_assets',
      description:
        '程序派生mapping并检查完整知识契约，返回精确对象及约束；有错误继续局部修复，不删除真实结论规避校验。',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'write_asset',
      description:
        '写入Markdown正文与claim_refs，保留冻结元数据；YAML请用write_object，mapping由设备生成。',
      inputSchema: {
        type: 'object',
        required: ['path', 'content'],
        properties: { path: { type: 'string' }, content: { type: 'string' } },
      },
    },
  ],
}));
// 同一任务工具串行提交，防止并发upsert丢失对象或检查点捕获半份跨文件更新。
let pending: Promise<unknown> = Promise.resolve();
server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
  const result = pending.then(async () => {
    try {
      return {
        content: [
          {
            type: 'text',
            text: await knowledgeTool(workspace, params.name, params.arguments ?? {}),
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text:
              error instanceof KnowledgeToolError
                ? error.message
                : '工具失败：检查参数、授权材料路径及设备磁盘；禁止访问任务目录外文件。',
          },
        ],
      };
    } finally {
      await saveDraft(workspace);
    }
  });
  pending = result.catch(() => undefined);
  return result;
});
await server.connect(new StdioServerTransport());
