/** 知识库列表的ZIP与GitLab多目录导入入口；固定版本、显式关联来源，逐根进入候选审核，不自动发布。 */
import OperationNotice from './OperationNotice';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import type {
  CandidateReport,
  Source,
  KnowledgeCollection,
  GitLabInspection,
  GitLabScan,
} from '@c2k/contracts';
import { useNavigate } from 'react-router-dom';
import {
  ApiFailure,
  listKnowledge,
  inspectGitLab,
  scanGitLab,
  importGitLab,
  failureMessage,
  importKnowledge,
  inspectKnowledgeImport,
  listSources,
  type KnowledgeImportBinding,
} from './api';
/** 单个包内来源声明及用户选择；平台来源不从别名自动推定。 */
interface ImportSource {
  /** 稳定去重键，类别与包内标识。 */
  key: string;
  /** 代码仓库或资料标识。 */
  name: string;
  /** 包内代码commit或资料SHA256。 */
  commit: string;
  /** 资料相对路径；代码为空。 */
  path: string;
  /** 来源类别。 */
  kind: 'code' | 'document';
  /** 用户选择的当前平台来源；尚未选择为null。 */
  selected: Source | null;
}
/** 批量导入单根状态；每根独立固定版本、失败提示和私有候选回执。 */
interface BatchRoot {
  /** GitLab仓库内知识根，空串表示根目录。 */
  directory: string;
  /** 当前检查或导入结果，不代表审核或发布。 */
  status: 'DISCOVERED' | 'CHECKING' | 'READY' | 'IMPORTING' | 'FAILED' | 'IMPORTED';
  /** 完整契约通过后保留的固定版本报告。 */
  inspection?: GitLabInspection | undefined;
  /** 成功导入候选UUID；其他状态为空。 */
  candidateId?: string;
  /** 服务端受控失败说明，不展示代理原文。 */
  error?: string | undefined;
}
/** @param source 包内单来源声明 @returns 区分类别、名称、版本及路径的映射键，不据此自动授权 */
function sourceKey(source: ImportSource): string {
  return JSON.stringify([source.kind, source.name, source.commit, source.path]);
}
/** @param rows 当前选择根和完整报告 @param previous 已显式选择的来源 @returns 跨根去重但不合并不同版本的来源表；不自动猜测平台仓库 */
function batchSources(rows: BatchRoot[], previous: ImportSource[]): ImportSource[] {
  const result = new Map<string, ImportSource>();
  for (const root of rows) {
    if (!root.inspection || root.status === 'IMPORTED') continue;
    for (const source of sourceDeclarations(root.inspection.report)) {
      const key = sourceKey(source);
      result.set(key, {
        ...source,
        key,
        selected: previous.find((row) => row.key === key)?.selected ?? null,
      });
    }
  }
  return [...result.values()];
}
/** 模态导入生命周期；卸载即清除文件与声明，不持久保存浏览器正文。 */
interface Props {
  /** 关闭入口并清理本次文件。 */
  onClose: () => void;
}
/** @param report 固定契约校验报告 @returns 去重的来源声明 @throws {Error} 不完整、冲突或不支持的声明拒绝导入 */
function sourceDeclarations(report: CandidateReport): ImportSource[] {
  const values = new Map<string, ImportSource>();
  for (const asset of report.assets) {
    if (!Array.isArray(asset.meta.sources)) continue;
    for (const item of asset.meta.sources as unknown[]) {
      if (!item || typeof item !== 'object') throw new Error('知识包来源声明不完整');
      const source = item as Record<string, unknown>;
      const kind = source.kind;
      const name = kind === 'code' ? source.repository : source.document_id;
      const commit = kind === 'code' ? source.commit : source.sha256;
      const path = kind === 'code' ? '' : source.path;
      if (
        (kind !== 'code' && kind !== 'document') ||
        typeof name !== 'string' ||
        typeof commit !== 'string' ||
        typeof path !== 'string'
      )
        throw new Error('知识包来源声明不完整');
      const key = `${kind}:${name}`;
      const old = values.get(key);
      if (old && (old.commit !== commit || old.path !== path))
        throw new Error('同一来源存在不同版本，请分别导入');
      values.set(key, { key, name, commit, path, kind, selected: null });
    }
  }
  if (!values.size) throw new Error('知识包没有可关联的来源');
  return [...values.values()];
}
/** @param props 导入关闭事件 @returns 上传、校验、逐项来源关联与幂等提交；不会直接发布 */
export default function KnowledgeImport(props: Props) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'zip' | 'gitlab'>('zip');
  const [collection, setCollection] = useState('');
  const [collections, setCollections] = useState<KnowledgeCollection[]>([]);
  const [collectionPage, setCollectionPage] = useState(1);
  const [collectionQuery, setCollectionQuery] = useState('');
  const [collectionMore, setCollectionMore] = useState(false);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [scan, setScan] = useState<GitLabScan | null>(null);
  const [roots, setRoots] = useState<BatchRoot[]>([]);
  const [selectedRoots, setSelectedRoots] = useState<string[]>([]);
  const [files, setFiles] = useState<BatchRoot | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<ImportSource[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [candidate, setCandidate] = useState('');
  const [options, setOptions] = useState<Source[]>([]);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const pending = useRef(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (mode !== 'gitlab') return;
    let current = true;
    setCollectionLoading(true);
    void listKnowledge(collectionPage, collectionQuery)
      .then((value) => {
        if (!current) return;
        setCollections((old) =>
          collectionPage === 1
            ? value.items
            : [...old, ...value.items.filter((item) => !old.some((entry) => entry.id === item.id))],
        );
        setCollectionMore(collectionPage * 20 < value.total);
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      })
      .finally(() => {
        if (current) setCollectionLoading(false);
      });
    return () => {
      current = false;
    };
  }, [mode, collectionPage, collectionQuery]);
  /** @param restart true重新固定分支，false使用当前扫描下一页 @returns 读取一页目录，不持有正文、不自动导入；失败保留已有页 */
  async function discover(restart: boolean): Promise<void> {
    if (!collection || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    if (restart) {
      setRoots([]);
      setSelectedRoots([]);
      setRows([]);
      setScan(null);
    }
    try {
      const value = await scanGitLab(
        collection,
        !restart && scan
          ? { commit: scan.commit, revision: scan.revision, page: scan.nextPage }
          : undefined,
      );
      setScan(value);
      setRoots((old) => [
        ...(restart ? [] : old),
        ...value.directories
          .filter((directory) => restart || !old.some((root) => root.directory === directory))
          .map((directory): BatchRoot => ({ directory, status: 'DISCOVERED' })),
      ]);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  /**
   * @param importing false只检查；true仅导入已通过检查且完成来源关联的根
   * @returns 逐根结果；单根失败继续，权限或配置变化停止，成功候选保留且不重复提交
   */
  async function runBatch(importing: boolean): Promise<void> {
    if (!scan || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const next = [...roots];
    try {
      for (let index = 0; index < next.length; index++) {
        const root = next[index]!;
        if (
          !selectedRoots.includes(root.directory) ||
          root.status === 'IMPORTED' ||
          (importing && !root.inspection)
        )
          continue;
        next[index] = { ...root, status: importing ? 'IMPORTING' : 'CHECKING', error: undefined };
        setRoots([...next]);
        try {
          const selection = {
            directory: root.directory,
            commit: scan.commit,
            revision: scan.revision,
          };
          if (importing) {
            const bindings = sourceDeclarations(root.inspection!.report).map(
              (source): KnowledgeImportBinding => {
                const selected = rows.find((row) => row.key === sourceKey(source))?.selected;
                if (!selected) throw new Error('请先完成来源关联');
                return {
                  sourceId: selected.id,
                  revision: selected.revision,
                  repository: source.name,
                  commit: source.commit,
                  kind: source.kind,
                  path: source.path,
                };
              },
            );
            const value = await importGitLab(
              collection,
              scan.commit,
              scan.revision,
              bindings,
              root.directory,
            );
            next[index] = { ...root, status: 'IMPORTED', candidateId: value.id, error: undefined };
          } else {
            const inspection = await inspectGitLab(collection, selection);
            sourceDeclarations(inspection.report);
            next[index] = { ...root, status: 'READY', inspection, error: undefined };
          }
        } catch (reason) {
          next[index] = {
            ...root,
            status: 'FAILED',
            inspection: importing ? root.inspection : undefined,
            error: failureMessage(reason),
          };
          if (reason instanceof ApiFailure && [401, 403, 409].includes(reason.status)) {
            setError(failureMessage(reason));
            break;
          }
        }
        setRoots([...next]);
      }
    } finally {
      setRoots([...next]);
      setRows((old) =>
        batchSources(
          next.filter((root) => selectedRoots.includes(root.directory)),
          old,
        ),
      );
      pending.current = false;
      setBusy(false);
    }
  }
  // 搜索与分页均由服务端过滤授权；关闭时忽略迟到响应，避免恢复已卸载表单。
  useEffect(() => {
    let current = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      listSources(page, query.trim())
        .then((value) => {
          if (!current) return;
          setOptions((old) =>
            page === 1
              ? value.items
              : [
                  ...old,
                  ...value.items.filter((item) => !old.some((source) => source.id === item.id)),
                ],
          );
          setMore(page * 20 < value.total);
        })
        .catch((reason) => {
          if (current) setError(failureMessage(reason));
        })
        .finally(() => {
          if (current) setLoading(false);
        });
    }, 200);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [page, query, reload]);
  /** @param next 用户明确选择ZIP @returns 校验结束；换包清空原映射及幂等键 @throws 无外抛，错误留在弹窗 */
  async function inspect(next: File): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setRows([]);
    setFile(null);
    requestId.current = crypto.randomUUID();
    try {
      if (!next.name.toLowerCase().endsWith('.zip') || next.size > 8388608 || next.size === 0)
        throw new ApiFailure(400, '请选择不超过 8 MiB 的知识库 ZIP');
      const report = await inspectKnowledgeImport(next);
      try {
        setRows(sourceDeclarations(report));
      } catch {
        throw new ApiFailure(422, '知识包来源声明不完整或存在冲突，请检查包内版本');
      }
      setFile(next);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  /** @returns 沿用本次幂等键提交；结果不确定时允许重试，成功后只保留候选回执 */
  async function submit(): Promise<void> {
    if (mode === 'gitlab') return runBatch(true);
    if (!file || pending.current || rows.some((row) => !row.selected)) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const bindings: KnowledgeImportBinding[] = rows.map((row) => ({
        sourceId: row.selected!.id,
        revision: row.selected!.revision,
        repository: row.name,
        commit: row.commit,
        kind: row.kind,
        path: row.path,
      }));
      const result = await importKnowledge(file, bindings, requestId.current);
      setCandidate(result.id);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      title="导入知识库"
      open
      width={mode === 'gitlab' ? 1040 : 760}
      onCancel={() => {
        if (!busy) props.onClose();
      }}
      closable={!busy}
      maskClosable={!busy}
      keyboard={!busy}
      footer={
        candidate ? (
          <Button
            type="primary"
            onClick={() => {
              props.onClose();
              void navigate(`/candidates?candidate=${encodeURIComponent(candidate)}`);
            }}
          >
            查看导入成果
          </Button>
        ) : (
          <Space>
            <Button disabled={busy} onClick={props.onClose}>
              取消
            </Button>
            <Button
              type="primary"
              aria-label="导入候选"
              loading={busy}
              disabled={
                mode === 'gitlab'
                  ? !roots.some(
                      (root) =>
                        selectedRoots.includes(root.directory) &&
                        root.inspection &&
                        root.status !== 'IMPORTED',
                    ) ||
                    !rows.length ||
                    rows.some((row) => !row.selected)
                  : !file || !rows.length || rows.some((row) => !row.selected)
              }
              onClick={() => void submit()}
            >
              {mode === 'gitlab' ? '导入选中目录' : '导入候选'}
            </Button>
          </Space>
        )
      }
    >
      {error && (
        <OperationNotice
          type="error"
          role="alert"
          message={error}
          action={
            <Button
              size="small"
              onClick={() => {
                setError('');
                setReload((old) => old + 1);
              }}
            >
              重试加载来源
            </Button>
          }
        />
      )}
      {candidate ? (
        <OperationNotice
          type="success"
          message="导入成功，待提交审核"
          description="审核通过后发布到知识集合，即可检索或通过 MCP 访问。"
        />
      ) : (
        <>
          <Form layout="vertical">
            <Form.Item label="导入方式">
              <Select
                aria-label="导入方式"
                value={mode}
                disabled={busy}
                options={[
                  { value: 'zip', label: '上传 ZIP' },
                  { value: 'gitlab', label: 'GitLab 知识仓库' },
                ]}
                onChange={(value: 'zip' | 'gitlab') => {
                  setMode(value);
                  setRows([]);
                  setFile(null);
                  setScan(null);
                  setRoots([]);
                  setSelectedRoots([]);
                  setError('');
                }}
              />
            </Form.Item>
            {mode === 'gitlab' ? (
              <>
                <Form.Item label="已关联知识库" required>
                  <Select
                    aria-label="已关联知识库"
                    loading={collectionLoading}
                    value={collection || null}
                    disabled={busy}
                    showSearch
                    filterOption={false}
                    onSearch={(value) => {
                      setCollectionQuery(value);
                      setCollectionPage(1);
                    }}
                    onPopupScroll={(event) => {
                      const t = event.currentTarget;
                      if (
                        collectionMore &&
                        !collectionLoading &&
                        t.scrollTop + t.clientHeight >= t.scrollHeight - 24
                      )
                        setCollectionPage((old) => old + 1);
                    }}
                    options={collections.map((item) => ({ value: item.id, label: item.name }))}
                    onChange={(id: string) => {
                      setCollection(id);
                      setScan(null);
                      setRoots([]);
                      setSelectedRoots([]);
                      setRows([]);
                    }}
                  />
                </Form.Item>
                <Form.Item>
                  <Space wrap>
                    <Button
                      disabled={!collection || busy}
                      loading={busy}
                      onClick={() => void discover(true)}
                    >
                      扫描知识目录
                    </Button>
                    {scan && scan.nextPage > 0 && (
                      <Button disabled={busy} onClick={() => void discover(false)}>
                        加载更多目录
                      </Button>
                    )}
                    {!!selectedRoots.length && (
                      <Button disabled={busy} onClick={() => void runBatch(false)}>
                        检查选中目录
                      </Button>
                    )}
                  </Space>
                </Form.Item>
                {scan && (
                  <Form.Item label="固定提交">
                    <Input aria-label="固定提交" readOnly value={scan.commit} />
                  </Form.Item>
                )}
                {scan && (
                  <Table<BatchRoot>
                    size="small"
                    rowKey="directory"
                    dataSource={roots}
                    tableLayout="fixed"
                    scroll={{ x: 760 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                    rowSelection={{
                      selectedRowKeys: selectedRoots,
                      onChange: (keys) => {
                        const chosen = keys.map(String);
                        setSelectedRoots(chosen);
                        setRows((old) =>
                          batchSources(
                            roots.filter((root) => chosen.includes(root.directory)),
                            old,
                          ),
                        );
                      },
                      getCheckboxProps: (root) => ({
                        disabled: busy || root.status === 'IMPORTED',
                      }),
                    }}
                    columns={[
                      {
                        title: '知识目录',
                        dataIndex: 'directory',
                        width: 360,
                        ellipsis: true,
                        render: (directory: string) => directory || '/',
                      },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        width: 100,
                        render: (status: BatchRoot['status']) => {
                          const [color, label] = (
                            {
                              DISCOVERED: ['default', '待检查'],
                              CHECKING: ['processing', '检查中'],
                              READY: ['success', '可导入'],
                              IMPORTING: ['processing', '导入中'],
                              FAILED: ['error', '失败'],
                              IMPORTED: ['success', '已导入'],
                            } as const
                          )[status];
                          return <Tag color={color}>{label}</Tag>;
                        },
                      },
                      {
                        title: '结果',
                        key: 'result',
                        ellipsis: true,
                        render: (_: unknown, root) =>
                          root.error ||
                          (root.inspection
                            ? `${root.inspection.report.assets.length} 个文件`
                            : '—'),
                      },
                      {
                        title: '操作',
                        key: 'actions',
                        width: 140,
                        align: 'center',
                        render: (_: unknown, root) => (
                          <Space>
                            {root.inspection && (
                              <Button
                                type="link"
                                size="small"
                                disabled={busy}
                                onClick={() => setFiles(root)}
                              >
                                文件
                              </Button>
                            )}
                            {root.candidateId && (
                              <Button
                                type="link"
                                size="small"
                                disabled={busy}
                                onClick={() => {
                                  props.onClose();
                                  void navigate(
                                    `/candidates?candidate=${encodeURIComponent(root.candidateId!)}`,
                                  );
                                }}
                              >
                                查看成果
                              </Button>
                            )}
                          </Space>
                        ),
                      },
                    ]}
                  />
                )}
              </>
            ) : (
              <Form.Item
                label="知识包"
                required
                extra="ZIP 根目录包含 ontology、domains、graph、mappings、rules；支持 Skill 2.0 产物契约。"
              >
                <Upload
                  accept=".zip"
                  maxCount={1}
                  showUploadList={false}
                  disabled={busy}
                  beforeUpload={(next) => {
                    void inspect(next);
                    return false;
                  }}
                >
                  <Button icon={<UploadOutlined />} loading={busy}>
                    选择 ZIP
                  </Button>
                </Upload>
                {file && (
                  <Typography.Text className="knowledge-import-filename">
                    {file.name}
                  </Typography.Text>
                )}
              </Form.Item>
            )}
          </Form>
          {!!rows.length && (
            <Table<ImportSource>
              size="small"
              rowKey="key"
              pagination={false}
              dataSource={rows}
              scroll={{ x: 540 }}
              tableLayout="fixed"
              columns={[
                {
                  title: '包内来源',
                  dataIndex: 'name',
                  width: '42%',
                  render: (_: unknown, row) => (
                    <Space direction="vertical" size={2}>
                      <Space>
                        <Tag>{row.kind === 'code' ? '代码' : '资料'}</Tag>
                        <Typography.Text ellipsis style={{ maxWidth: '100%' }} title={row.name}>
                          {row.name}
                        </Typography.Text>
                      </Space>
                      <Typography.Text type="secondary" title={row.commit}>
                        {row.commit.slice(0, 12)}
                      </Typography.Text>
                    </Space>
                  ),
                },
                {
                  title: '关联平台来源',
                  key: 'source',
                  render: (_: unknown, row) => (
                    <Select
                      disabled={busy}
                      aria-label={`关联来源 ${row.name}`}
                      showSearch
                      onInputKeyDown={(event) => {
                        if (event.key === 'Enter') event.stopPropagation();
                      }}
                      filterOption={false}
                      style={{ width: '100%' }}
                      placeholder="选择已授权来源"
                      value={row.selected?.id}
                      loading={loading}
                      onSearch={(value) => {
                        setQuery(value);
                        setPage(1);
                        setOptions([]);
                      }}
                      onPopupScroll={(event) => {
                        const target = event.currentTarget;
                        if (
                          more &&
                          !loading &&
                          target.scrollTop + target.clientHeight >= target.scrollHeight - 24
                        )
                          setPage((old) => old + 1);
                      }}
                      options={[
                        ...(row.selected ? [row.selected] : []),
                        ...options.filter((item) => item.id !== row.selected?.id),
                      ]
                        .filter(
                          (item) =>
                            item.enabled &&
                            item.canAnalyze &&
                            item.kind === (row.kind === 'code' ? 'REPOSITORY' : 'DOCUMENT'),
                        )
                        .map((item) => ({ value: item.id, label: item.name }))}
                      onChange={(id) => {
                        const source = options.find((item) => item.id === id) ?? row.selected;
                        setRows((old) =>
                          old.map((item) =>
                            item.key === row.key ? { ...item, selected: source } : item,
                          ),
                        );
                        requestId.current = crypto.randomUUID();
                      }}
                      popupRender={(menu) => (
                        <>
                          {menu}
                          {more && (
                            <Button
                              block
                              type="text"
                              loading={loading}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => setPage((old) => old + 1)}
                            >
                              加载更多来源
                            </Button>
                          )}
                        </>
                      )}
                      notFoundContent={loading ? <Spin size="small" /> : '没有匹配的已授权来源'}
                    />
                  ),
                },
              ]}
            />
          )}
          <Typography.Paragraph type="secondary">
            导入只校验知识包结构和来源声明，不核验真实代码；导入后仍需审核与发布。
          </Typography.Paragraph>
        </>
      )}
      <Drawer
        title={files?.directory || '知识文件'}
        open={!!files}
        onClose={() => setFiles(null)}
        width={640}
      >
        <Table
          size="small"
          rowKey="path"
          dataSource={files?.inspection?.report.assets ?? []}
          scroll={{ x: 460 }}
          pagination={{ pageSize: 10 }}
          columns={[
            { title: '文件', dataIndex: 'path', ellipsis: true },
            { title: '字节', dataIndex: 'bytes', width: 120 },
          ]}
        />
      </Drawer>
    </Modal>
  );
}
