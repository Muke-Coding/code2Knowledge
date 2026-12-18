/** 成果只读渲染器；Markdown禁用原始HTML与远程图片，结构化文件仅解析与高亮，不执行包内容。 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Segmented, Select, Table } from 'antd';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { load, JSON_SCHEMA } from 'js-yaml';
import hljs from 'highlight.js/lib/core';
import yaml from 'highlight.js/lib/languages/yaml';
import json from 'highlight.js/lib/languages/json';
import '../../knowledge-reader.css';

hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('json', json);
/** 当前只读文件；回调只能打开同一清单已授权文件。 */
interface Props {
  /** 成果内相对路径，不含宿主路径。 */
  path: string;
  /** 已由服务端逐次鉴权取得的UTF8正文。 */
  content: string;
  /** 当前不可变包全部文件路径，不用于扩大权限。 */
  paths: string[];
  /** 可选标题或业务条目锚点，空串定位顶部。 */
  fragment: string;
  /** 在同一成果内导航；anchor为空字符串时打开文件顶部。 */
  onOpen: (path: string, anchor?: string) => void;
}
/** 文档内目录条目，由实际渲染标题提取，不从源码伪造章节。 */
interface Heading {
  /** 只在本阅读区有效的标题ID。 */
  id: string;
  /** 可见标题。 */
  label: string;
}
/** @param value 不可信字符串 @returns 标准标题锚点；不作为HTML或CSS直接插入 */
function headingId(value: string): string {
  return value
    .toLocaleLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}
/** 包内链接的受控导航目标，不包含宿主地址。 */
interface LocalTarget {
  /** 同一不可变包内的精确路径。 */
  path: string;
  /** 可选标题锚点，空串表示顶部。 */
  anchor: string;
}
/** @param base 当前文件相对路径 @param href 不可信包内链接 @param paths 不可变文件清单 @returns 存在的同包文件与锚点；越界、绝对地址或未知文件返回null */
function localTarget(base: string, href: string, paths: string[]): LocalTarget | null {
  if (/^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(href)) return null;
  const [file, rawAnchor = ''] = href.split('#');
  let decoded: string;
  let anchor: string;
  try {
    decoded = decodeURIComponent(file ?? '');
    anchor = decodeURIComponent(rawAnchor);
  } catch {
    return null;
  }
  const parts = decoded ? base.split('/').slice(0, -1) : base.split('/');
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join('/');
  return paths.includes(path) ? { path, anchor } : null;
}
/** @param props 当前已授权成果文件 @returns 文档阅读、映射表或语法高亮，均无编辑及设备文件系统能力 */
export default function KnowledgeAssetPreview(props: Props) {
  const { path, content, paths, fragment, onOpen } = props;
  const pane = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState('preview');
  const [headings, setHeadings] = useState<Heading[]>([]);
  const markdown = /\.md$/i.test(path);
  // 前置元数据保留在原文件中；阅读态从首个正文开始，避免将校验信息误作业务内容。
  const body = markdown
    ? content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    : content;
  const structured = useMemo(() => {
    if (!/\.(?:ya?ml|json)$/i.test(path)) return null;
    try {
      // 包契约无需YAML锚点或别名；遇到可能的引用语法只显示源文件，避免循环引用或指数展开。
      if (/(?:^|[\s,[{])(?:&|\*)[^\s,[\]{}]+/m.test(content)) return null;
      const value: unknown = load(content, { schema: JSON_SCHEMA });
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }, [path, content]);
  const mappings = path.startsWith('mappings/') && structured;
  const rows = useMemo<Record<string, unknown>[]>(
    () =>
      mappings
        ? ['capability_mappings', 'rule_mappings', 'flow_mappings', 'entry_points'].flatMap(
            (key) =>
              Array.isArray(mappings[key])
                ? (mappings[key] as unknown[])
                    .filter(
                      (item): item is Record<string, unknown> => !!item && typeof item === 'object',
                    )
                    .map((item, index) => ({ ...item, key: `${key}:${index}`, category: key }))
                : [],
          )
        : [],
    [mappings],
  );
  const highlighted = useMemo(
    () =>
      hljs.highlight(content, {
        language: /\.json$/i.test(path) ? 'json' : 'yaml',
        ignoreIllegals: true,
      }).value,
    [path, content],
  );
  // 目录由渲染后的真实标题生成；重复标题添加序号，包内标题链接仍能定位第一个匹配项。
  useEffect(() => {
    const nodes =
      pane.current?.querySelectorAll<HTMLElement>(
        '.knowledge-markdown h1, .knowledge-markdown h2, .knowledge-markdown h3',
      ) ?? [];
    const seen = new Map<string, number>();
    const entries: Heading[] = [];
    for (const node of nodes) {
      const base = headingId(node.textContent ?? '') || 'section';
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      node.id = count ? `${base}-${count}` : base;
      entries.push({ id: node.id, label: node.textContent ?? '' });
    }
    setHeadings(entries);
  }, [content, mode]);
  // 文件/锚点变化恢复位置；不滚动外层页面或抢占正在阅读的键盘焦点。
  useEffect(() => {
    if (!pane.current) return;
    const target = fragment
      ? [...pane.current.querySelectorAll<HTMLElement>('[id]')].find((node) => node.id === fragment)
      : null;
    if (target)
      pane.current.scrollTop +=
        target.getBoundingClientRect().top - pane.current.getBoundingClientRect().top - 20;
    else pane.current.scrollTop = 0;
  }, [fragment, headings, mode]);
  /** @param href 已由Markdown解析的链接 @param children 可见链接文字 @returns 包内导航、受控外链或不可点击文字，不渲染脚本URL */
  function link(href: string | undefined, children: ReactNode): ReactNode {
    const local = href && localTarget(path, href, paths);
    if (local)
      return (
        <a
          href={`#${encodeURIComponent(local.anchor)}`}
          onClick={(event) => {
            event.preventDefault();
            onOpen(local.path, local.anchor);
          }}
        >
          {children}
        </a>
      );
    if (href && /^https?:\/\//i.test(href))
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          {children}
        </a>
      );
    return <span>{children}</span>;
  }
  return (
    <>
      <div className="knowledge-preview-toolbar">
        {markdown || mappings ? (
          <Segmented
            aria-label="文件显示方式"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'preview', label: '阅读' },
              { value: 'source', label: '源文件' },
            ]}
          />
        ) : (
          <span />
        )}
        {mode === 'preview' && headings.length > 1 && (
          <Select
            aria-label="跳转文档章节"
            placeholder="章节目录"
            value={undefined}
            options={headings.map((heading) => ({ value: heading.id, label: heading.label }))}
            onChange={(anchor) => onOpen(path, anchor)}
            popupMatchSelectWidth={300}
          />
        )}
      </div>
      <div ref={pane} className="knowledge-preview-scroll" tabIndex={0} aria-label="文件正文">
        {markdown && mode === 'preview' ? (
          <article className="knowledge-markdown">
            <Markdown
              remarkPlugins={[remarkGfm]}
              skipHtml
              components={{
                a: ({ href, children }) => link(href, children),
                img: ({ alt }) => (
                  <span className="knowledge-image-placeholder">
                    {alt ? `图片：${alt}` : '图片'}
                  </span>
                ),
                input: ({ checked }) => (
                  <input type="checkbox" checked={checked} disabled readOnly />
                ),
              }}
            >
              {body}
            </Markdown>
          </article>
        ) : mappings && mode === 'preview' ? (
          <div className="knowledge-mapping-preview">
            <Table
              rowKey="key"
              onRow={(row) => ({
                id: String(
                  row.capability_id ?? row.rule_id ?? row.flow_id ?? row.node_id ?? row.key,
                ),
              })}
              size="small"
              dataSource={rows}
              pagination={false}
              scroll={{ x: 640 }}
              expandable={{
                expandedRowRender: (row) => (
                  <pre className="knowledge-source">{JSON.stringify(row, null, 2)}</pre>
                ),
              }}
              columns={[
                {
                  title: '类型',
                  dataIndex: 'category',
                  width: 100,
                  render: (value: string) =>
                    ({
                      capability_mappings: '业务能力',
                      rule_mappings: '业务规则',
                      flow_mappings: '业务流程',
                      entry_points: '代码入口',
                    })[value] ?? value,
                },
                {
                  title: '业务条目',
                  width: 260,
                  ellipsis: true,
                  render: (_, row) => (
                    <span>{String(row.capability_id ?? row.rule_id ?? row.flow_id ?? '—')}</span>
                  ),
                },
                {
                  title: '代码节点',
                  ellipsis: true,
                  render: (_, row) => (
                    <span>
                      {Array.isArray(row.graph_nodes)
                        ? row.graph_nodes.join('\n')
                        : String(row.node_id ?? '—')}
                    </span>
                  ),
                },
              ]}
            />
          </div>
        ) : (
          <>
            {!markdown && !structured && /\.(?:yaml|yml|json)$/i.test(path) && (
              <Alert type="warning" message="无法解析结构，已显示原文件" />
            )}
            <pre className="knowledge-source" aria-label="文件源内容">
              {markdown || !/\.(?:ya?ml|json)$/i.test(path) ? (
                content
              ) : (
                <code dangerouslySetInnerHTML={{ __html: highlighted }} />
              )}
            </pre>
          </>
        )}
        {!!fragment &&
          !markdown &&
          !rows.some((row) =>
            [row.capability_id, row.rule_id, row.flow_id, row.node_id].includes(fragment),
          ) && <Alert type="info" message={`未找到条目定位：${fragment}；请在源文件中查看引用`} />}
      </div>
    </>
  );
}
