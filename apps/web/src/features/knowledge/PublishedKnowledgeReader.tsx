/** 已发布知识的目录阅读入口；仅使用知识授权接口，不读取候选或源码原包。 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Drawer, Empty, Input, Spin, Tree, Typography } from 'antd';
import { FileTextOutlined, FolderOutlined, MenuOutlined } from '@ant-design/icons';
import type { DataNode } from 'antd/es/tree';
import type { KnowledgeFile, KnowledgeFileContent } from '@c2k/contracts';
import { failureMessage, knowledgeFile, knowledgeFiles } from '../../api';
import KnowledgeAssetPreview from './KnowledgeAssetPreview';
/** 已授权集合阅读上下文；版本变化销毁旧文件内容。 */
interface Props {
  /** 集合UUID，不能为空。 */
  collectionId: string;
  /** 当前发布完整快照；停止发布后不保留正文。 */
  releaseId: string;
}
const titles: Record<string, string> = {
  readme: '阅读指南',
  overview: '业务概览',
  rules: '业务规则',
  flows: '业务流程',
  concepts: '业务概念',
  capabilities: '业务能力',
  nodes: '代码图谱',
  flow_mappings: '流程映射',
  rule_mappings: '规则映射',
};
/** @param path 发布目录路径 @returns 业务标题或实际文件名 */
function titleFor(path: string): string {
  const name = path.split('/').pop() ?? path;
  return titles[name.replace(/\.(md|ya?ml|json)$/i, '').toLowerCase()] ?? name;
}
/** @param rows 当前快照白名单文件 @param query 文件名筛选，空串全部 @returns 包、目录、文件原生树节点，不接受任意设备路径 */
function fileTree(rows: KnowledgeFile[], query: string): DataNode[] {
  const roots: DataNode[] = [];
  for (const file of rows.filter((row) =>
    [row.packageName, row.path, titleFor(row.path)].some((value) =>
      value.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )) {
    let root = roots.find((node) => node.key === file.packageId);
    if (!root) {
      root = {
        key: file.packageId,
        title: file.packageName,
        icon: <FolderOutlined />,
        selectable: false,
        children: [],
      };
      roots.push(root);
    }
    let nodes = root.children!;
    const parts = file.path.split('/');
    let key = file.packageId;
    for (let index = 0; index < parts.length; index++) {
      key += '/' + parts[index];
      let node = nodes.find((item) => item.key === key);
      if (!node) {
        const leaf = index === parts.length - 1;
        node = {
          key,
          title: leaf ? (
            <span title={file.path} aria-label={`${titleFor(file.path)} ${parts[index]}`}>
              {titleFor(file.path)}
            </span>
          ) : (
            parts[index]
          ),
          isLeaf: leaf,
          selectable: leaf,
          icon: leaf ? <FileTextOutlined /> : <FolderOutlined />,
          ...(leaf ? {} : { children: [] }),
        };
        nodes.push(node);
      }
      if (node.children) nodes = node.children;
    }
  }
  return roots;
}
/** @param props 当前授权集合 @returns 真实发布目录及知识文件阅读区；请求竞态隔离，失败不沿用旧正文 */
export default function PublishedKnowledgeReader(props: Props) {
  const { collectionId, releaseId } = props;
  const [params, setParams] = useSearchParams();
  const [files, setFiles] = useState<KnowledgeFile[]>([]);
  const [content, setContent] = useState<KnowledgeFileContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [treeOpen, setTreeOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const selectedPath = params.get('file') ?? '';
  const selectedPackage = params.get('package') ?? '';
  const selected = selectedPath
    ? files.find((row) => row.path === selectedPath && row.packageId === selectedPackage)
    : (files.find((row) => /(?:overview|README)\.md$/i.test(row.path)) ?? files[0]);
  useEffect(() => {
    let active = true;
    setFiles([]);
    setContent(null);
    setError('');
    setLoading(true);
    if (!releaseId) {
      setLoading(false);
      return;
    }
    knowledgeFiles(collectionId)
      .then((rows) => {
        if (active) setFiles(rows);
      })
      .catch((reason) => {
        if (active) setError(failureMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [collectionId, releaseId, reload]);
  useEffect(() => {
    let active = true;
    setContent(null);
    if (!selected) return;
    setLoading(true);
    setError('');
    knowledgeFile(collectionId, selected.packageId, selected.path, selected.releaseId)
      .then((row) => {
        if (active) setContent(row);
      })
      .catch((reason) => {
        if (active) setError(failureMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [collectionId, selected, reload]);
  const nodes = useMemo(() => fileTree(files, query), [files, query]);
  /** @param pack 当前包UUID @param path 已在当前包目录中的路径 @param anchor 章节锚点，空串到顶部 @returns 更新可刷新阅读定位，无业务写入 */
  function open(pack: string, path: string, anchor = ''): void {
    const next = new URLSearchParams(params);
    next.set('package', pack);
    next.set('file', path);
    next.set('anchor', anchor);
    next.delete('entry');
    setParams(next);
    setTreeOpen(false);
  }
  const navigation = (
    <>
      <Input.Search
        aria-label="筛选知识文件"
        placeholder="搜索知识包、目录或文件"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        allowClear
      />
      {nodes.length === 0 && query && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配文件" />
      )}
      <Tree
        showIcon
        blockNode
        defaultExpandAll
        key={releaseId + query + Boolean(files.length)}
        treeData={nodes}
        selectedKeys={selected ? [selected.packageId + '/' + selected.path] : []}
        onSelect={(keys) => {
          const file = files.find((row) => row.packageId + '/' + row.path === keys[0]);
          if (file) open(file.packageId, file.path);
        }}
      />
    </>
  );
  if (!releaseId) return <Empty description="尚未发布知识" />;
  return (
    <div className="published-reader">
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={() => setReload((value) => value + 1)}>重新加载</Button>}
        />
      )}
      <div className="knowledge-reader">
        <aside className="knowledge-file-tree" aria-label="已发布知识目录">
          {navigation}
        </aside>
        <article className="knowledge-asset-document">
          <div className="knowledge-document-header">
            <Button
              className="knowledge-tree-toggle"
              icon={<MenuOutlined />}
              aria-label="打开知识目录"
              onClick={() => setTreeOpen(true)}
            />
            <div className="knowledge-file-identity">
              <h3>{selected ? titleFor(selected.path) : '知识文档'}</h3>
              <Typography.Text type="secondary">
                {selected ? selected.packageName + ' / ' + selected.path : ''}
              </Typography.Text>
            </div>
          </div>
          {loading ? (
            <div className="page-loading">
              <Spin />
            </div>
          ) : content && selected ? (
            <KnowledgeAssetPreview
              path={content.path}
              content={content.content}
              paths={files
                .filter((row) => row.packageId === selected.packageId)
                .map((row) => row.path)}
              fragment={params.get('anchor') ?? ''}
              onOpen={(path, anchor) => open(selected.packageId, path, anchor)}
            />
          ) : (
            !error &&
            (selectedPath ? (
              <Empty description="当前版本中找不到该文件">
                {files[0] && (
                  <Button onClick={() => open(files[0]!.packageId, files[0]!.path)}>
                    打开首个文件
                  </Button>
                )}
              </Empty>
            ) : (
              <Empty description="暂无知识文件" />
            ))
          )}
        </article>
      </div>
      <Drawer
        aria-label="知识目录"
        title="知识目录"
        width={300}
        open={treeOpen}
        onClose={() => setTreeOpen(false)}
      >
        {navigation}
      </Drawer>
    </div>
  );
}
