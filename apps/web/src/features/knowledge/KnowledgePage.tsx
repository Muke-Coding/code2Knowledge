/** 已发布业务知识入口；与源码分析分权，仅展示激活版本，下载仅包含与在线阅读相同的知识投影。 */
import { useSystemScope } from '../systems/SystemScope';
import '../../reading-workspace.css';
import PublishedKnowledgeReader from './PublishedKnowledgeReader';
import KnowledgeUpdates from './KnowledgeUpdates';
import KnowledgeExport from './KnowledgeExport';
import KnowledgeSystemBinding from './KnowledgeSystemBinding';
import OperationNotice from '../../shared/ui/OperationNotice';
import { ReloadOutlined, SettingOutlined } from '@ant-design/icons';
import type {
  KnowledgeCollection,
  KnowledgeEntry,
  KnowledgePage as KnowledgePageData,
  KnowledgeRelease,
  Session,
} from '@c2k/contracts';
import {
  Button,
  Empty,
  Drawer,
  Form,
  Input,
  Popconfirm,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tabs,
  Typography,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RetrievalStatus } from '../../api';
import {
  activateKnowledge,
  publishKnowledge,
  deleteKnowledge,
  failureMessage,
  getKnowledge,
  getKnowledgeEntry,
  knowledgeReleases,
  listKnowledge,
  readKnowledgeEvidence,
  retrievalStatus,
  searchKnowledge,
  searchAllKnowledge,
  knowledgePackages,
  knowledgeIndex,
  relatedKnowledge,
  type KnowledgePackage,
  type KnowledgeIndexStatus,
} from '../../api';
import DeleteAction from '../../shared/ui/DeleteAction';
import GitLabKnowledgeSettings from './GitLabKnowledgeSettings';
import KnowledgeImport from './KnowledgeImport';
import ListToolbar from '../../shared/ui/ListToolbar';
import McpAccess from './McpAccess';
import SettingsFilters from '../../shared/ui/SettingsFilters';
/** 页面资格仅控制按钮，服务端按请求计算动作和集合范围。 */
interface Props {
  /** 当前可信会话公开快照。 */
  session: Session;
}
/** 结构化知识字段的业务阅读名称；未知字段仍保留原键以保证可追溯。 */
const fields: Record<string, string> = {
  documents: '知识文档',
  content: '正文',
  rules: '业务规则',
  flows: '业务流程',
  capabilities: '业务能力',
  concepts: '业务概念',
  nodes: '代码节点',
  edges: '代码关系',
  capability_mappings: '能力映射',
  rule_mappings: '规则映射',
  flow_mappings: '流程映射',
  entry_points: '代码入口',
  name: '名称',
  desc: '说明',
  trigger: '触发条件',
  scope: '范围',
  subject: '业务对象',
  severity: '级别',
  preconditions: '前置条件',
  steps: '流程步骤',
  data_changes: '数据变化',
  async_events: '异步事件',
  failures: '异常分支',
  compensation: '补偿',
  applicability: '适用边界',
  conditions: '适用条件',
  limitations: '限制',
  versions: '核验版本',
  status: '代码核验状态',
  review_status: '原包审核标记',
  lifecycle: '生命周期',
  checked_scope: '核验范围',
  claim_type: '声明类型',
  graph_nodes: '代码节点',
  capability_id: '能力标识',
  rule_id: '规则标识',
  flow_id: '流程标识',
  node_id: '节点标识',
  type: '类型',
  service: '服务',
  path: '路径',
  source: '起点',
  target: '终点',
  relation: '关系',
};
/** @param value 结构化业务字段，不含证据 @param depth 当前展示深度 @returns 有界可读结构，深层使用纯文本JSON且不执行HTML或链接 */
function businessValue(value: unknown, depth = 0): React.ReactNode {
  if (value === null || value === undefined) return '—';
  if (typeof value !== 'object') return <span className="knowledge-value">{String(value)}</span>;
  if (depth >= 4) return <pre className="knowledge-json">{JSON.stringify(value, null, 2)}</pre>;
  if (Array.isArray(value))
    return (
      <ul className="knowledge-value-list">
        {value.map((row, index) => (
          <li key={index}>{businessValue(row, depth + 1)}</li>
        ))}
      </ul>
    );
  return (
    <dl className="knowledge-definition">
      {Object.entries(value)
        .filter(([key]) => !['id', 'name'].includes(key))
        .map(([key, row]) => (
          <div key={key}>
            <dt>{fields[key] ?? key}</dt>
            <dd>{businessValue(row, depth + 1)}</dd>
          </div>
        ))}
    </dl>
  );
}
/** @param body 服务端业务JSON @returns 结构化item；损坏时安全展示提示，不执行或回显未知正文 */
function readBusiness(body: string): unknown {
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== 'object' || !('item' in value)) return '内容格式不可读取';
    return (value as Record<string, unknown>).item;
  } catch {
    return '内容格式不可读取';
  }
}
/** @param props 当前会话 @returns 集合目录、结构化知识阅读及不可变发布历史，关键词检索明确不冒充语义RAG */
export default function KnowledgePage(props: Props) {
  const { systemId: scopeId } = useSystemScope();
  const [updates, setUpdates] = useState<KnowledgeCollection | null>(null);
  const updateTrigger = useRef<HTMLElement | null>(null);
  const canUpdate = [
    'analysis.create',
    'analysis.read',
    'source.analyze',
    'device.read',
    'knowledge.read',
    'knowledge.evidence.read',
  ].every((permission) => props.session.permissions.includes(permission));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [params, setParams] = useSearchParams(),
    selected = params.get('collection') ?? '';
  const [page, setPage] = useState(() => {
      const value = Number(params.get('page'));
      return Number.isInteger(value) && value >= 1 && value <= 100000 ? value : 1;
    }),
    [query, setQuery] = useState(params.get('query') ?? ''),
    [keyword, setKeyword] = useState(params.get('query') ?? ''),
    [kind, setKind] = useState(params.get('kind') ?? ''),
    [refresh, setRefresh] = useState(0);
  const previousScope = useRef(scopeId);
  useEffect(() => {
    if (previousScope.current !== scopeId && !selected) setPage(1);
    previousScope.current = scopeId;
  }, [scopeId, selected]);
  const [data, setData] = useState<KnowledgePageData | null>(null),
    [collection, setCollection] = useState<KnowledgeCollection | null>(null),
    [releases, setReleases] = useState<KnowledgeRelease[]>([]),
    [entries, setEntries] = useState<KnowledgeEntry[]>([]),
    [entry, setEntry] = useState<KnowledgeEntry | null>(null);
  const [mode, setMode] = useState(params.get('mode') ?? 'hybrid'),
    [retrieval, setRetrieval] = useState<RetrievalStatus | null>(null),
    [evidence, setEvidence] = useState(''),
    [evidenceLoading, setEvidenceLoading] = useState(false);
  useEffect(() => {
    let active = true;
    retrievalStatus()
      .then((value) => {
        if (active) setRetrieval(value);
      })
      .catch(() => {
        if (active) setRetrieval(null);
      });
    return () => {
      active = false;
    };
  }, []);
  const [searchScope, setSearchScope] = useState<'collections' | 'knowledge'>('collections');
  const [packages, setPackages] = useState<KnowledgePackage[]>([]);
  const [packageId, setPackageId] = useState('');
  const [settingsTab, setSettingsTab] = useState('packages');
  const [index, setIndex] = useState<KnowledgeIndexStatus | null>(null);

  const [related, setRelated] = useState<KnowledgeEntry[]>([]);
  useEffect(() => {
    if (!selected) {
      setPackages([]);
      setIndex(null);
      return;
    }
    let active = true;
    knowledgePackages(selected)
      .then((rows) => {
        if (active) setPackages(rows);
      })
      .catch(() => {
        if (active) setPackages([]);
      });
    knowledgeIndex(selected)
      .then((row) => {
        if (active) setIndex(row);
      })
      .catch(() => {
        if (active) setIndex(null);
      });
    return () => {
      active = false;
    };
  }, [selected, refresh]);
  useEffect(() => {
    if (!selected || !index || !['QUEUED', 'BUILDING'].includes(index.state)) return;
    let active = true;
    const timer = setInterval(() => {
      void knowledgeIndex(selected)
        .then((row) => {
          if (active) setIndex(row);
        })
        .catch(() => {
          if (active) setIndex(null);
        });
    }, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [selected, index]);
  useEffect(() => {
    setRelated([]);
    if (!selected || !entry) return;
    let active = true;
    relatedKnowledge(selected, entry.entryKey)
      .then((rows) => {
        if (active) setRelated(rows);
      })
      .catch(() => {
        if (active) setRelated([]);
      });
    return () => {
      active = false;
    };
  }, [selected, entry]);
  /** @returns 对当前集合单独排队向量重建，不重复发布或修改知识包 */
  async function rebuildIndex(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setIndex(await knowledgeIndex(selected, true));
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  const [mcp, setMcp] = useState(false);
  const [importing, setImporting] = useState(false);
  const importTrigger = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [binding, setBinding] = useState<KnowledgeCollection | null>(null);
  // 构建期间只刷新当前集合状态；完成后停止轮询，避免列表长期消耗请求。
  useEffect(() => {
    if (!selected || !releases.some((row) => ['QUEUED', 'BUILDING'].includes(row.state))) return;
    const timer = setTimeout(() => setRefresh((old) => old + 1), 2500);
    return () => clearTimeout(timer);
  }, [selected, releases, refresh]);
  const canPublish = props.session.permissions.includes('knowledge.publish');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setData(null);
    setEntries([]);
    setEntry(null);
    setEvidence('');
    if (!selected && searchScope === 'knowledge')
      searchAllKnowledge(page, keyword, kind, scopeId)
        .then((rows) => {
          if (active) setEntries(rows);
        })
        .catch((reason) => {
          if (active) setError(failureMessage(reason));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    else if (!selected)
      listKnowledge(page, keyword, scopeId)
        .then((rows) => {
          if (active) setData(rows);
        })
        .catch((reason) => {
          if (active) setError(failureMessage(reason));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    else
      Promise.all([getKnowledge(selected), knowledgeReleases(selected)])
        .then(async ([info, versions]) => {
          if (active) {
            setCollection(info);
            setReleases(versions);
          }
          const rows = info.activeReleaseId
            ? await searchKnowledge(selected, page, keyword, kind, mode, packageId)
            : [];
          if (active) setEntries(rows);
        })
        .catch((reason) => {
          if (active) {
            setEntries([]);
            setError(failureMessage(reason));
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    return () => {
      active = false;
    };
  }, [selected, page, keyword, kind, mode, packageId, refresh, searchScope, scopeId]);
  const entryKey = params.get('entry') ?? '';
  const evidenceTarget = useRef('');
  evidenceTarget.current = `${selected}:${entryKey}:${entry?.releaseId ?? ''}`;
  useEffect(() => {
    let active = true;
    setEntry(null);
    setEvidence('');
    setEvidenceLoading(false);
    if (!selected || !entryKey) return;
    const listed = entries.find((row) => row.entryKey === entryKey);
    if (listed) setEntry(listed);
    else
      void getKnowledgeEntry(selected, entryKey)
        .then((row) => {
          if (active) setEntry(row);
        })
        .catch((reason) => {
          if (active) setError(failureMessage(reason));
        });
    return () => {
      active = false;
    };
  }, [selected, entries, entryKey]);
  /** @param row 当前已授权检索条目 @returns 定位同包已发布文件；清空检索条件，刷新仍保留文件位置 */
  function openPublishedEntry(row: KnowledgeEntry): void {
    const next = new URLSearchParams();
    next.set('collection', selected);
    next.set('package', row.packageId ?? '');
    next.set('file', row.assetPath);
    setQuery('');
    setKeyword('');
    setKind('');
    setPackageId('');
    setPage(1);
    setEvidence('');
    setParams(next);
  }
  /** @returns 按阅读结果的固定发布版本加载独立证据；失败仅显示安全错误，不沿用前条证据 */
  async function showEvidence(): Promise<void> {
    if (!entry || evidenceLoading) return;
    setEvidence('');
    setEvidenceLoading(true);
    setError('');
    const target = evidenceTarget.current;
    try {
      const value = await readKnowledgeEvidence(selected, entry.entryKey, entry.releaseId);
      if (evidenceTarget.current === target) setEvidence(value);
    } catch (reason) {
      if (evidenceTarget.current === target) setError(failureMessage(reason));
    } finally {
      if (evidenceTarget.current === target) setEvidenceLoading(false);
    }
  }
  /** @param row 当前活动的旧发布版本 @returns 显式创建固定审核副本的新发布，保留旧快照；失败显示原因，不自动确认旧审核 */
  async function upgradeReviewed(row: KnowledgeRelease): Promise<void> {
    if (!collection || busy) return;
    setBusy(true);
    try {
      await publishKnowledge(collection.id, row.reviewId, collection.revision, '', '', row.id);
      setRefresh((value) => value + 1);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  /** @returns 关闭导入并恢复仍存在的列表入口焦点；跳转成果时不聚焦已卸载元素 */
  function closeImport(): void {
    setImporting(false);
    requestAnimationFrame(() => importTrigger.current?.focus());
  }
  /** @param version 目标READY版本，空串停止 @returns 服务端CAS切换，失败保留旧内容并提示重新加载 */
  async function activate(version: string): Promise<void> {
    if (!collection || busy) return;
    setBusy(true);
    setError('');
    try {
      setCollection(await activateKnowledge(collection.id, version, collection.revision));
      setEntry(null);
      setRefresh((old) => old + 1);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  /** @param row 明确选择的集合元数据 @returns 打开该集合，清理前集合筛选与正文 */
  function open(row: KnowledgeCollection): void {
    setCollection(row);
    setKeyword('');
    setQuery('');
    setKind('');
    setPackageId('');
    setMode('hybrid');
    setPage(1);
    setParams({ collection: row.id });
  }
  return (
    <section className="knowledge-page">
      {canUpdate && updates && (
        <KnowledgeUpdates
          key={updates.id}
          collection={updates}
          onClose={() => {
            setUpdates(null);
            requestAnimationFrame(() => updateTrigger.current?.focus());
          }}
        />
      )}
      {importing && <KnowledgeImport onClose={closeImport} />}
      <header className={`page-heading${selected ? ' has-record-heading' : ''}`}>
        {selected ? (
          <div className="knowledge-record-heading">
            <h1>{collection?.name ?? '所属系统'}</h1>
          </div>
        ) : (
          <h1>知识库</h1>
        )}
      </header>
      <SettingsFilters
        variant="workspace"
        loading={loading}
        onSearch={() => {
          if (selected) setParams({ collection: selected, query: query.trim(), kind, mode });
          setKeyword(query.trim());
          setPage(1);
        }}
        onReset={() => {
          if (selected) setParams({ collection: selected });
          setQuery('');
          setKeyword('');
          setKind('');
          setMode('hybrid');
          setPackageId('');
          setPage(1);
        }}
      >
        <Form.Item label={selected || searchScope === 'knowledge' ? '业务知识' : '所属系统'}>
          <Input
            aria-label={selected || searchScope === 'knowledge' ? '检索业务知识' : '搜索系统'}
            placeholder={
              selected || searchScope === 'knowledge' ? '输入业务关键词检索' : '搜索系统'
            }
            value={query}
            allowClear
            onChange={(event) => setQuery(event.target.value)}
          />
        </Form.Item>
        {selected && (
          <Form.Item label="知识类别">
            <Select
              aria-label="知识类别"
              value={kind}
              onChange={(value) => {
                setKind(value);
                if (entryKey)
                  setParams({ collection: selected, query: keyword, kind: value, mode: mode });
                setPage(1);
              }}
              options={[
                { value: '', label: '全部知识' },
                { value: 'rules', label: '业务规则' },
                { value: 'flows', label: '业务流程' },
                { value: 'capabilities', label: '业务能力' },
                { value: 'concepts', label: '业务概念' },
                { value: 'nodes', label: '代码图谱' },
                { value: 'flow_mappings', label: '流程映射' },
                { value: 'rule_mappings', label: '规则映射' },
              ]}
            />
          </Form.Item>
        )}
        {selected && (
          <Form.Item label="检索方式">
            <Select
              aria-label="检索方式"
              value={mode}
              onChange={(value) => {
                setMode(value);
                if (entryKey)
                  setParams({ collection: selected, query: keyword, kind: kind, mode: value });
                setPage(1);
              }}
              options={[
                { value: 'hybrid', label: '智能检索' },
                { value: 'keyword', label: '关键词检索' },
                { value: 'semantic', label: '语义检索', disabled: !retrieval?.semanticConfigured },
              ]}
              title={retrieval?.message ?? '检索状态暂不可读取'}
            />
          </Form.Item>
        )}
        {selected && packages.length > 1 && (
          <Form.Item label="知识包">
            <Select
              aria-label="知识包筛选"
              value={packageId}
              onChange={(value) => {
                setPackageId(value);
                if (entryKey)
                  setParams({ collection: selected, query: keyword, kind: kind, mode: mode });
                setPage(1);
              }}
              options={[
                { value: '', label: '全部知识包' },
                ...packages.map((row) => ({ value: row.id, label: row.name })),
              ]}
            />
          </Form.Item>
        )}
        {!selected && (
          <Form.Item label="查找内容">
            <Select
              aria-label="查找内容"
              value={searchScope}
              onChange={(value) => {
                setSearchScope(value);
                setPage(1);
                setEntries([]);
              }}
              options={[
                { value: 'collections', label: '所属系统' },
                { value: 'knowledge', label: scopeId ? '系统知识' : '跨库知识' },
              ]}
            />
          </Form.Item>
        )}
      </SettingsFilters>
      {error && (
        <OperationNotice className="form-alert" role="alert" type="error" message={error} />
      )}
      {!selected && searchScope === 'knowledge' ? (
        <div className="data-surface">
          <Table<KnowledgeEntry>
            loading={loading}
            rowKey={(row) => `${row.releaseId}:${row.entryKey}`}
            dataSource={entries}
            pagination={false}
            scroll={{ x: 640 }}
            columns={[
              { title: '知识标题', dataIndex: 'title', ellipsis: true },
              { title: '所属系统', dataIndex: 'collectionName', width: 180, ellipsis: true },
              {
                title: '类别',
                dataIndex: 'kind',
                width: 120,
                render: (value: string) => <Tag>{fields[value] ?? value}</Tag>,
              },
              {
                title: <span className="table-action-heading">操作</span>,
                className: 'table-action-cell',
                width: 80,
                render: (_: unknown, row: KnowledgeEntry) => (
                  <Button
                    type="link"
                    onClick={() => {
                      const next = new URLSearchParams();
                      next.set('collection', row.collectionId ?? '');
                      next.set('entry', row.entryKey);
                      next.set('query', keyword);
                      setParams(next);
                      setPackageId('');
                      setKind('');
                      setMode('hybrid');
                      setPage(1);
                    }}
                  >
                    阅读
                  </Button>
                ),
              },
            ]}
          />
          {(page > 1 || entries.length === 20) && (
            <Space className="knowledge-pagination">
              <Button disabled={page === 1} onClick={() => setPage((value) => value - 1)}>
                上一页
              </Button>
              <span>第 {page} 页</span>
              <Button disabled={entries.length < 20} onClick={() => setPage((value) => value + 1)}>
                下一页
              </Button>
            </Space>
          )}
        </div>
      ) : !selected ? (
        <div className="data-surface">
          <ListToolbar
            title="系统知识库"
            loading={loading}
            actions={
              <>
                <Button
                  icon={<ReloadOutlined />}
                  aria-label="刷新知识"
                  onClick={() => setRefresh((old) => old + 1)}
                  loading={loading}
                >
                  刷新
                </Button>
                {props.session.permissions.includes('knowledge.mcp.manage') && (
                  <Button onClick={() => setMcp(true)}>MCP 接入</Button>
                )}
                {props.session.permissions.includes('candidate.import') &&
                  props.session.permissions.includes('source.analyze') && (
                    <Button ref={importTrigger} onClick={() => setImporting(true)}>
                      导入知识库
                    </Button>
                  )}
              </>
            }
          />
          <Table<KnowledgeCollection>
            rowKey="id"
            loading={loading}
            dataSource={data?.items ?? []}
            scroll={{ x: 760 }}
            pagination={{
              current: page,
              pageSize: 20,
              total: data?.total ?? 0,
              showTotal: (total) => `共 ${total} 个系统`,
              hideOnSinglePage: false,
              showSizeChanger: false,
              onChange: setPage,
            }}
            locale={{
              emptyText: (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可访问的系统知识库" />
              ),
            }}
            columns={[
              {
                title: '所属系统',
                dataIndex: 'name',
                width: '40%',
                ellipsis: true,
                render: (value: string, row: KnowledgeCollection) => (
                  <Button type="link" className="system-link" onClick={() => open(row)}>
                    {value}
                  </Button>
                ),
              },
              {
                title: '发布状态',
                key: 'state',
                width: 120,
                render: (_: unknown, row: KnowledgeCollection) => (
                  <Tag color={row.activeReleaseId ? 'success' : 'default'}>
                    {!row.systemId ? '待关联系统' : row.activeReleaseId ? '已发布' : '尚未发布'}
                  </Tag>
                ),
              },
              {
                title: '活动版本',
                dataIndex: 'activeReleaseId',
                ellipsis: true,
                render: (value: string) => value || '—',
              },
              {
                title: <span className="table-action-heading">操作</span>,
                className: 'table-action-cell',
                key: 'actions',
                width: canUpdate ? 182 : 160,
                fixed: 'right',
                render: (_: unknown, row: KnowledgeCollection) => (
                  <Space size={0}>
                    <Button type="link" onClick={() => open(row)}>
                      打开
                    </Button>
                    {canUpdate && row.systemId && row.activeReleaseId && (
                      <Button
                        type="link"
                        onClick={(e) => {
                          updateTrigger.current = e.currentTarget;
                          setUpdates(row);
                        }}
                      >
                        更新知识
                      </Button>
                    )}
                    {!row.systemId &&
                      props.session.permissions.includes('knowledge.grant') &&
                      props.session.permissions.includes('catalog.update') && (
                        <Button type="link" onClick={() => setBinding(row)}>
                          关联系统
                        </Button>
                      )}
                    <DeleteAction
                      allowed={
                        !row.systemId && props.session.permissions.includes('knowledge.delete')
                      }
                      name={row.name}
                      disabled={busy}
                      description="请先停止发布；删除后Web和MCP均不可读取且不能恢复，历史版本保留。在途构建会阻止删除。"
                      onDelete={() => deleteKnowledge(row.id, row.revision)}
                      onDeleted={() => {
                        setPage(1);
                        setRefresh((old) => old + 1);
                      }}
                      onError={setError}
                    />
                  </Space>
                ),
              },
            ]}
          />
        </div>
      ) : loading ? (
        <div className="page-loading">
          <Spin />
        </div>
      ) : (
        <div className="data-surface">
          <ListToolbar
            title={!keyword && !entryKey && !kind && !packageId ? '知识目录' : '检索结果'}
            loading={loading}
            actions={
              <>
                <Button
                  icon={<ReloadOutlined />}
                  aria-label="刷新知识"
                  onClick={() => setRefresh((old) => old + 1)}
                  loading={loading}
                >
                  刷新
                </Button>

                <KnowledgeExport
                  collectionId={selected}
                  releaseId={collection?.activeReleaseId ?? ''}
                />
                <Button
                  icon={<SettingOutlined aria-hidden />}
                  onClick={() => setSettingsOpen(true)}
                >
                  知识库设置
                </Button>
              </>
            }
          />
          {!keyword && !entryKey && !kind && !packageId ? (
            <PublishedKnowledgeReader
              collectionId={selected}
              releaseId={collection?.activeReleaseId ?? ''}
            />
          ) : (
            <div className={`knowledge-reader-layout${entry ? ' has-selection' : ''}`}>
              <div className="knowledge-results">
                <Table<KnowledgeEntry>
                  rowKey="entryKey"
                  rowClassName={(row) =>
                    row.entryKey === entryKey ? 'knowledge-selected-entry' : ''
                  }
                  dataSource={entries}
                  pagination={false}
                  scroll={{ x: 360 }}
                  locale={{
                    emptyText: (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={error ? '当前内容不可读取' : '没有匹配的知识'}
                      />
                    ),
                  }}
                  columns={[
                    {
                      title: '类别',
                      dataIndex: 'kind',
                      width: 100,
                      render: (value: string) => <Tag>{fields[value] ?? value}</Tag>,
                    },
                    { title: '知识标题', dataIndex: 'title', ellipsis: true },
                    {
                      title: <span className="table-action-heading">操作</span>,
                      className: 'table-action-cell',
                      key: 'actions',
                      width: 80,
                      render: (_: unknown, row: KnowledgeEntry) => (
                        <Button
                          type="link"
                          className="knowledge-result-button"
                          onClick={() => {
                            const next = new URLSearchParams(params);
                            next.set('entry', row.entryKey);
                            next.set('page', String(page));
                            next.set('query', keyword);
                            next.set('kind', kind);
                            next.set('mode', mode);
                            setParams(next);
                            setEvidence('');
                          }}
                        >
                          阅读
                        </Button>
                      ),
                    },
                  ]}
                />
                {(page > 1 || entries.length === 20) && (
                  <Space className="knowledge-pagination">
                    <Button disabled={page === 1} onClick={() => setPage((old) => old - 1)}>
                      上一页
                    </Button>
                    <span>第 {page} 页</span>
                    <Button
                      disabled={entries.length < 20}
                      onClick={() => setPage((old) => old + 1)}
                    >
                      下一页
                    </Button>
                  </Space>
                )}
              </div>
              {entry && (
                <article className="knowledge-document">
                  <Tag>{fields[entry.kind] ?? entry.kind}</Tag>
                  <div className="knowledge-entry-heading">
                    <h2>{entry.title}</h2>
                    <Space wrap>
                      <Button onClick={() => openPublishedEntry(entry)}>定位文件</Button>
                      <Button
                        onClick={() => {
                          const next = new URLSearchParams(params);
                          next.delete('entry');
                          setParams(next);
                        }}
                      >
                        关闭正文
                      </Button>
                    </Space>
                  </div>
                  {businessValue(readBusiness(entry.body))}
                  {props.session.permissions.includes('knowledge.evidence.read') && (
                    <div className="knowledge-evidence">
                      <Button
                        key={`${entry.releaseId}:${entry.entryKey}`}
                        aria-label={evidence ? '收起证据片段' : '查看证据片段'}
                        aria-expanded={Boolean(evidence)}
                        aria-controls="knowledge-evidence-content"
                        disabled={evidenceLoading}
                        onClick={() => (evidence ? setEvidence('') : void showEvidence())}
                        loading={evidenceLoading}
                      >
                        {evidence ? '收起证据片段' : '查看证据片段'}
                      </Button>
                      <div id="knowledge-evidence-content">
                        {evidence && <pre className="knowledge-json">{evidence}</pre>}
                      </div>
                    </div>
                  )}
                  {related.length > 0 && (
                    <section className="knowledge-related">
                      <h3>关联知识</h3>
                      <Space direction="vertical" style={{ width: '100%' }}>
                        {related.map((row) => (
                          <Button
                            key={row.entryKey}
                            type="link"
                            onClick={() => {
                              setEntries((old) => [
                                row,
                                ...old.filter((item) => item.entryKey !== row.entryKey),
                              ]);
                              const next = new URLSearchParams(params);
                              next.set('entry', row.entryKey);
                              setParams(next);
                            }}
                          >
                            {row.title}
                          </Button>
                        ))}
                      </Space>
                    </section>
                  )}
                  <details className="knowledge-reference">
                    <summary>文件与版本</summary>
                    <div className="knowledge-citation">
                      <Typography.Text type="secondary">{entry.assetPath}</Typography.Text>
                      <Typography.Text copyable>{entry.releaseId}</Typography.Text>
                    </div>
                  </details>
                </article>
              )}
            </div>
          )}
        </div>
      )}
      <Drawer
        aria-label="知识库设置"
        className="knowledge-settings-drawer"
        title="知识库设置"
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setRefresh((value) => value + 1);
        }}
        width={1040}
      >
        <Tabs
          activeKey={settingsTab}
          onChange={setSettingsTab}
          items={[
            ...(collection && props.session.permissions.includes('knowledge.grant')
              ? [
                  {
                    key: 'gitlab',
                    label: 'GitLab',
                    children: (
                      <GitLabKnowledgeSettings
                        key={collection.id}
                        collectionId={collection.id}
                        releaseId={collection.activeReleaseId}
                        packages={packages}
                        session={props.session}
                      />
                    ),
                  },
                ]
              : []),
            {
              key: 'packages',
              label: '知识包',
              children: (
                <>
                  {' '}
                  <Table<KnowledgePackage>
                    rowKey="id"
                    dataSource={packages}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                    scroll={{ x: 500 }}
                    columns={[
                      { title: '名称', dataIndex: 'name' },
                      {
                        title: '包版本',
                        dataIndex: 'originReleaseId',
                        ellipsis: true,
                        render: (value: string) =>
                          value ? (
                            <Typography.Text copyable={{ text: value }}>
                              {value.slice(0, 8)}
                            </Typography.Text>
                          ) : (
                            '—'
                          ),
                      },
                      {
                        title: '状态',
                        width: 100,
                        render: (_: unknown, row: KnowledgePackage) => (
                          <Tag color={row.originReleaseId ? 'success' : 'default'}>
                            {row.originReleaseId ? '已发布' : '未发布'}
                          </Tag>
                        ),
                      },
                    ]}
                  />
                </>
              ),
            },
            {
              key: 'history',
              label: '发布历史',
              children: (
                <div className="knowledge-history-panel">
                  <Table<KnowledgeRelease>
                    rowKey="id"
                    dataSource={releases}
                    pagination={{ pageSize: 10, showSizeChanger: false, hideOnSinglePage: true }}
                    tableLayout="fixed"
                    scroll={{ x: 880 }}
                    locale={{ emptyText: '暂无发布版本' }}
                    columns={[
                      {
                        title: '版本',
                        key: 'version',
                        width: 130,
                        render: (_: unknown, row: KnowledgeRelease, index: number) => (
                          <Typography.Text copyable={{ text: row.id }}>
                            发布 {releases.length - index}
                          </Typography.Text>
                        ),
                      },
                      {
                        title: '状态',
                        dataIndex: 'state',
                        width: 210,
                        render: (value: string, row: KnowledgeRelease) => (
                          <Space size={[4, 4]} wrap>
                            <Tag
                              color={
                                value === 'READY'
                                  ? 'success'
                                  : value === 'FAILED'
                                    ? 'error'
                                    : 'processing'
                              }
                            >
                              {value === 'READY'
                                ? '构建完成'
                                : value === 'FAILED'
                                  ? '构建失败'
                                  : '构建中'}
                            </Tag>
                            {row.id === collection?.activeReleaseId && <Tag color="blue">当前</Tag>}
                          </Space>
                        ),
                      },
                      { title: '说明', dataIndex: 'message', ellipsis: true },
                      {
                        title: '创建时间',
                        dataIndex: 'createdAt',
                        width: 185,
                        render: (value: string) => new Date(value).toLocaleString('zh-CN'),
                      },
                      {
                        title: <span className="table-action-heading">操作</span>,
                        className: 'table-action-cell',
                        key: 'actions',
                        width: 210,
                        render: (_: unknown, row: KnowledgeRelease) =>
                          canPublish && row.state === 'READY' ? (
                            <Space wrap size={0}>
                              {row.id !== collection?.activeReleaseId && (
                                <Popconfirm
                                  title="切换到此版本？"
                                  description="后续查询将使用这个完整版本。"
                                  onConfirm={() => activate(row.id)}
                                >
                                  <Button type="link" loading={busy}>
                                    激活
                                  </Button>
                                </Popconfirm>
                              )}
                              {packages.some((pack) => pack.originReleaseId === row.id) &&
                                row.reviewedArtifact === false && (
                                  <Popconfirm
                                    title="升级此包的审核版本？"
                                    description="原审核人须先在审核记录中确认整包并生成审核版本。此操作构建新发布，保留旧快照并重新生成索引。"
                                    onConfirm={() => upgradeReviewed(row)}
                                    okText="构建审核版本"
                                    cancelText="取消"
                                  >
                                    <Button type="link" loading={busy}>
                                      升级审核版本
                                    </Button>
                                  </Popconfirm>
                                )}
                              {row.id === collection?.activeReleaseId &&
                                !(
                                  packages.some((pack) => pack.originReleaseId === row.id) &&
                                  row.reviewedArtifact === false
                                ) &&
                                '—'}
                            </Space>
                          ) : (
                            '—'
                          ),
                      },
                    ]}
                  />
                  {canPublish && collection?.activeReleaseId && (
                    <div className="knowledge-history-actions">
                      <Popconfirm
                        title="停止发布该系统知识库？"
                        description="停止后Web与MCP都不能检索，历史版本保留。"
                        onConfirm={() => activate('')}
                      >
                        <Button danger loading={busy}>
                          停止发布
                        </Button>
                      </Popconfirm>
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'index',
              label: '检索索引',
              children: (
                <>
                  <Table
                    size="small"
                    pagination={false}
                    rowKey="key"
                    scroll={{ x: 580 }}
                    columns={[
                      { title: '索引', dataIndex: 'name', width: 120 },
                      {
                        title: '状态',
                        key: 'state',
                        width: 150,
                        render: (_, row) => (
                          <Tag color={row.ready ? 'success' : row.failed ? 'error' : 'default'}>
                            {row.state}
                          </Tag>
                        ),
                      },
                      { title: '已处理条目', dataIndex: 'progress', width: 130 },
                      { title: '片段数', dataIndex: 'fragments', width: 90 },
                      {
                        title: '操作',
                        className: 'table-action-cell',
                        key: 'action',
                        width: 140,
                        align: 'center',
                        render: (_, row) =>
                          row.key === 'vector' && canPublish ? (
                            <Button
                              type="link"
                              disabled={
                                !collection?.activeReleaseId ||
                                !index?.configured ||
                                index.state === 'QUEUED' ||
                                index.state === 'BUILDING'
                              }
                              loading={busy}
                              onClick={() => void rebuildIndex()}
                            >
                              {index?.state === 'FAILED' ? '重试构建' : '重建向量索引'}
                            </Button>
                          ) : (
                            '—'
                          ),
                      },
                    ]}
                    dataSource={[
                      {
                        key: 'keyword',
                        name: '关键词索引',
                        ready: !!collection?.activeReleaseId,
                        failed: false,
                        state: collection?.activeReleaseId ? '可用' : '尚未发布',
                        progress: '—',
                        fragments: '—',
                      },
                      {
                        key: 'vector',
                        name: '向量索引',
                        ready: !!index?.ready,
                        failed: index?.state === 'FAILED',
                        state:
                          index?.state === 'BUILDING' || index?.state === 'QUEUED'
                            ? index.ready
                              ? '重建中 · 旧索引可用'
                              : '构建中'
                            : index?.state === 'FAILED'
                              ? index.ready
                                ? '构建失败 · 旧索引可用'
                                : '构建失败'
                              : index?.ready
                                ? '可用'
                                : '未就绪',
                        progress: index?.totalEntries
                          ? `${index.processedEntries ?? 0} / ${index.totalEntries}`
                          : '—',
                        fragments: index?.fragmentCount ?? '—',
                      },
                    ]}
                  />
                  {index?.message && (
                    <Typography.Paragraph
                      type={index.state === 'FAILED' ? 'danger' : 'secondary'}
                      style={{ marginTop: 16 }}
                    >
                      {index.message}
                    </Typography.Paragraph>
                  )}
                  {index?.updatedAt && (
                    <Typography.Text type="secondary">
                      更新时间{' '}
                      {new Date(index.updatedAt).toLocaleString('zh-CN', { hour12: false })}
                    </Typography.Text>
                  )}
                </>
              ),
            },
          ]}
        />
      </Drawer>
      {mcp && (
        <McpAccess
          canDelete={props.session.permissions.includes('knowledge.mcp.delete')}
          onClose={() => setMcp(false)}
        />
      )}
      {binding && (
        <KnowledgeSystemBinding
          collection={binding}
          onClose={() => {
            setBinding(null);
            setRefresh((value) => value + 1);
          }}
        />
      )}
    </section>
  );
}
