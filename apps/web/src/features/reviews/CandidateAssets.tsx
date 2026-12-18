/** 候选与审核共用的只读成果工作区；目录来自不可变清单，正文读取始终使用各自鉴权接口。 */
import { pollTimer } from '../../shared/hooks/poll-timer';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Drawer, Empty, Input, Spin, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { FileTextOutlined, FolderOutlined, CodeOutlined, MenuOutlined } from '@ant-design/icons';
import type { CandidateContent, CandidateReport } from '@c2k/contracts';
import '../../knowledge-reader.css';
import {
  failureMessage,
  getCandidateContent,
  getReviewContent,
  getCandidateSummary,
  getReview,
} from '../../api';

/** 文档解析及高亮按成果打开后加载，不进入登录与列表首包。 */
const AssetPreview = lazy(() => import('../knowledge/KnowledgeAssetPreview'));
/** 资产阅读上下文；不能将候选所有者接口复用于受派审核。 */
interface AssetProps {
  /** 候选或审核标识，非空。 */
  id: string;
  /** 审核上下文为true，缺省为候选读取。 */
  review?: boolean;
  /** 已通过契约校验的不可变清单，不授予读取权限。 */
  report: CandidateReport;
}
/** @param paths 当前清单相对路径 @param query 文件名或目录搜索词，空串显示全部 @returns Ant Design原生目录树，文件键保持完整相对路径 */
function assetTree(paths: string[], query: string): DataNode[] {
  const roots: DataNode[] = [];
  for (const path of paths.filter((value) =>
    value.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  )) {
    let level = roots;
    const parts = path.split('/');
    for (let index = 0; index < parts.length; index++) {
      const key = parts.slice(0, index + 1).join('/');
      let node = level.find((value) => value.key === key);
      if (!node) {
        const leaf = index === parts.length - 1;
        node = {
          key,
          title: parts[index],
          isLeaf: leaf,
          selectable: leaf,
          icon: leaf ? (
            /\.md$/i.test(path) ? (
              <FileTextOutlined />
            ) : (
              <CodeOutlined />
            )
          ) : (
            <FolderOutlined />
          ),
          ...(leaf ? {} : { children: [] }),
        };
        level.push(node);
      }
      level = node.children ?? [];
    }
  }
  return roots;
}
/** @param props 已授权清单与读取上下文 @returns 可恢复文件导航与独立预览；失权或读取失败清空正文，不保留上一文件 */
export default function CandidateAssets(props: AssetProps) {
  const { id, review = false, report } = props;
  const scope = `${review ? 'review' : 'candidate'}:${id}`;
  const [params, setParams] = useSearchParams();
  const paths = useMemo(() => report.assets.map((asset) => asset.path), [report]);
  const requested = params.get('assetOwner') === id ? (params.get('asset') ?? '') : '';
  const fallback =
    paths.find((path) => /^domains\/overview\.md$/i.test(path)) ??
    paths.find((path) => /overview\.md$/i.test(path)) ??
    paths.find((path) => path.endsWith('.md')) ??
    paths[0] ??
    '';
  const path = requested && paths.includes(requested) ? requested : fallback;
  const fragment = params.get('assetOwner') === id ? (params.get('assetAnchor') ?? '') : '';
  const [loaded, setLoaded] = useState<{
    /** 取得正文时的授权上下文。 */ scope: string;
    /** 通过当前接口取得的正文。 */ value: CandidateContent;
  } | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [expanded, setExpanded] = useState<React.Key[] | undefined>();
  const readerHeading = useRef<HTMLHeadingElement>(null);
  const tree = useMemo(() => assetTree(paths, query), [paths, query]);
  const folders = useMemo(
    () => [
      ...new Set(
        paths.flatMap((value) =>
          value
            .split('/')
            .slice(0, -1)
            .map((_, index) =>
              value
                .split('/')
                .slice(0, index + 1)
                .join('/'),
            ),
        ),
      ),
    ],
    [paths],
  );
  // 初始文件写入URL，刷新与浏览器前进后退可还原；使用replace避免自动打开增加历史记录。
  useEffect(() => {
    if (!path || requested === path) return;
    const next = new URLSearchParams(params);
    next.set('assetOwner', id);
    next.set('asset', path);
    next.delete('assetAnchor');
    setParams(next, { replace: true });
  }, [id, path, requested, params, setParams]);
  useEffect(() => {
    let active = true;
    let pending = false;
    let fetched = false;
    const timer = pollTimer(read, 5000);
    setLoaded(null);
    setError('');
    /** @returns 单飞读取并复核权限；失败销毁正文，重试由用户发起，不复用过期内容 */
    async function read(): Promise<void> {
      if (!active || pending || !path) return;
      pending = true;
      timer.cancel();
      try {
        if (fetched) {
          if (review) await getReview(id);
          else await getCandidateSummary(id);
        } else {
          const value = await (review ? getReviewContent(id, path) : getCandidateContent(id, path));
          if (active) {
            setLoaded({ scope, value });
            fetched = true;
          }
        }
      } catch (reason) {
        if (active) {
          setLoaded(null);
          setError(failureMessage(reason));
          active = false;
        }
      } finally {
        pending = false;
        if (active) timer.schedule();
      }
    }
    /** @returns 页面重新可见时立即复核当前内容权限 */
    function revalidate(): void {
      if (document.visibilityState === 'visible') void read();
    }
    void read();
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      active = false;
      timer.cancel();
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [id, path, review, retry, scope]);
  /** @param value 清单内目标文件 @param anchor 可选文档标题或业务条目锚点，空串定位文件顶部 @returns 同页导航，不访问设备目录或外部地址 */
  function openFile(value: string, anchor = ''): void {
    if (!paths.includes(value)) return;
    const next = new URLSearchParams(params);
    next.set('assetOwner', id);
    next.set('asset', value);
    if (anchor) next.set('assetAnchor', anchor);
    else next.delete('assetAnchor');
    setParams(next);
    setDirectoryOpen(false);
    readerHeading.current?.focus();
  }
  const directory = (
    <>
      <Input.Search
        aria-label="搜索成果文件"
        placeholder="搜索文件"
        allowClear
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {tree.length ? (
        <Tree.DirectoryTree
          aria-label="成果文件结构"
          blockNode
          showIcon
          treeData={tree}
          selectedKeys={[path]}
          expandedKeys={query ? folders : (expanded ?? folders.filter((key) => !key.includes('/')))}
          onExpand={(keys) => setExpanded(keys)}
          onSelect={(_, info) => {
            if (info.node.isLeaf) openFile(String(info.node.key));
          }}
        />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配文件" />
      )}
    </>
  );
  if (!paths.length) return <Empty description="没有资产" />;
  const content = loaded?.scope === scope && loaded.value.path === path ? loaded.value : null;
  return (
    <section className="knowledge-reader" aria-label="成果预览">
      <aside className="knowledge-file-tree" aria-label="文件目录">
        {directory}
      </aside>
      <div className="knowledge-asset-document">
        <header className="knowledge-document-header">
          <Button
            className="knowledge-tree-toggle"
            icon={<MenuOutlined />}
            aria-label="打开文件目录"
            onClick={() => setDirectoryOpen(true)}
          />
          <div className="knowledge-file-identity">
            <h3 ref={readerHeading} tabIndex={-1}>
              {path.split('/').at(-1)}
            </h3>
            <Typography.Text type="secondary" title={path}>
              {path}
            </Typography.Text>
          </div>
        </header>
        {error ? (
          <Alert
            role="alert"
            type="error"
            message={error}
            action={<Button onClick={() => setRetry((value) => value + 1)}>重新读取</Button>}
          />
        ) : !content ? (
          <div className="knowledge-reader-loading">
            <Spin />
          </div>
        ) : (
          <Suspense
            fallback={
              <div className="knowledge-reader-loading">
                <Spin />
              </div>
            }
          >
            <AssetPreview
              key={`${id}:${path}`}
              path={path}
              content={content.content}
              paths={paths}
              fragment={fragment}
              onOpen={openFile}
            />
          </Suspense>
        )}
      </div>
      <Drawer
        title="成果文件"
        placement="left"
        width="min(320px, 90vw)"
        open={directoryOpen}
        onClose={() => setDirectoryOpen(false)}
      >
        {directory}
      </Drawer>
    </section>
  );
}
