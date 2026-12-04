/** 知识库列表的Skill导入入口；浏览器只上传知识ZIP，来源显式关联，导入后继续现有审核发布。 */
import OperationNotice from './OperationNotice';
import { useEffect, useRef, useState } from 'react';
import { Button, Form, Modal, Select, Space, Spin, Table, Tag, Typography, Upload } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import type { CandidateReport, Source } from '@c2k/contracts';
import { useNavigate } from 'react-router-dom';
import {
  ApiFailure,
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
      width={760}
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
              disabled={!file || !rows.length || rows.some((row) => !row.selected)}
              onClick={() => void submit()}
            >
              导入候选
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
                <Typography.Text className="knowledge-import-filename">{file.name}</Typography.Text>
              )}
            </Form.Item>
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
    </Modal>
  );
}
