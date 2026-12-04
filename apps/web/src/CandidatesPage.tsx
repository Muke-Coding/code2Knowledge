/** 私有候选知识入口；只读取服务端当前授权结果，导入不代表平台执行逆向、审核或发布。 */
import OperationNotice from './OperationNotice';
import { DownloadOutlined, InfoCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import type { CandidatePage, CandidateReport, CandidateSummary, Session } from '@c2k/contracts';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  deleteCandidate,
  downloadCandidate,
  failureMessage,
  getCandidate,
  getCandidateSummary,
  listCandidates,
} from './api';
import CandidateAssets from './CandidateAssets';
import DeleteAction from './DeleteAction';
import DetailPage from './DetailPage';
import ListToolbar from './ListToolbar';
import SettingsFilters from './SettingsFilters';
import SubmitReview from './SubmitReview';
/** @param bytes 非负字节数 @returns 面向用户的KiB大小，原始字节在详情保留 */
function size(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}
/** 页面身份输入；仅控制动作展示，后端重新鉴权。 */
interface PageProps {
  /** 当前登录成员，不为空。 */
  session: Session;
  /** 可选可读系统UUID；只用于服务端关联筛选，不替代来源授权。 */
  systemId?: string;
}
/** @param props 当前会话用于审核动作展示，服务端独立鉴权 @returns 当前授权候选、内容阅读和显式送审，不提供发布 */
export default function CandidatesPage(props: PageProps) {
  const { session } = props;
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('candidate') ?? '';
  const detailTrigger = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [versionOpen, setVersionOpen] = useState(false);
  const [data, setData] = useState<CandidatePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<CandidateSummary | null>(null);
  const [report, setReport] = useState<CandidateReport | null>(null);
  const [detailError, setDetailError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [guide, setGuide] = useState(false);
  const downloadController = useRef<AbortController | null>(null);
  const guideDone = useRef<HTMLButtonElement>(null);
  const retryDetail = useRef<HTMLButtonElement>(null);
  // 页码切换、身份树卸载和刷新使旧响应失效；失败清空旧数据，不能继续展示已撤权内容。
  useEffect(() => {
    let current = true;
    setData(null);
    setLoading(true);
    setError('');
    listCandidates(page, search, props.systemId ?? '')
      .then((value) => {
        if (!current) return;
        const last = Math.max(1, Math.ceil(value.total / 20));
        if (page > last) setPage(last);
        else setData(value);
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page, revision, search, props.systemId]);
  // 每次打开和重试都重新鉴权；关闭后清除报告，不在浏览器持久化任何候选元数据。
  useEffect(() => {
    let current = true;
    setSelected(null);
    setReport(null);
    setDetailError('');
    if (selectedId)
      Promise.all([getCandidateSummary(selectedId), getCandidate(selectedId)])
        .then(([summary, value]) => {
          if (current) {
            setSelected(summary);
            setReport(value);
          }
        })
        .catch((reason) => {
          if (current) setDetailError(failureMessage(reason));
        });
    return () => {
      current = false;
    };
  }, [selectedId, revision]);
  // 关闭候选、导航和身份树卸载均取消在途读取；失效页面不得继续触发原身份下载。
  useEffect(
    () => () => {
      downloadController.current?.abort();
      downloadController.current = null;
    },
    [selected],
  );
  // 下载失败会禁用原按钮，将焦点交给可恢复动作，保持失败后的键盘恢复入口。
  useEffect(() => {
    if (detailError) retryDetail.current?.focus();
  }, [detailError]);
  /** @returns 下载当前候选原ZIP；下载前服务端重新验证所有来源，失败保留安全错误，不打开未知链接 */
  async function download(): Promise<void> {
    if (!selected || downloading) return;
    const controller = new AbortController();
    downloadController.current = controller;
    setDownloading(true);
    setDetailError('');
    try {
      await downloadCandidate(selected.id, controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setReport(null);
        setDetailError(failureMessage(reason));
      }
    } finally {
      if (downloadController.current === controller) {
        downloadController.current = null;
        setDownloading(false);
      }
    }
  }
  return (
    <>
      <div hidden={!!selectedId}>
        <header className="page-heading">
          <h1>候选知识</h1>
        </header>
        <SettingsFilters
          variant="workspace"
          loading={loading}
          onSearch={() => {
            setSearch(query.trim());
            setPage(1);
          }}
          onReset={() => {
            setQuery('');
            setSearch('');
            setPage(1);
          }}
        >
          <Form.Item label="候选版本">
            <Input
              aria-label="搜索候选知识"
              placeholder="业务名称、业务域、版本指纹"
              value={query}
              maxLength={120}
              allowClear
              onChange={(event) => setQuery(event.target.value)}
            />
          </Form.Item>
        </SettingsFilters>
        {error && (
          <OperationNotice
            className="form-alert"
            role="alert"
            type="error"
            message={error}
            action={<Button onClick={() => refresh((value) => value + 1)}>重新加载</Button>}
          />
        )}
        <div className="data-surface reading-surface">
          <ListToolbar
            title="知识成果列表"
            loading={loading}
            info={
              <Tooltip title="本人候选须全部来源当前分析授权；全资源权限可读本企业全部候选。未审核、未发布。">
                <InfoCircleOutlined
                  aria-label="候选访问范围"
                  className="heading-info"
                  tabIndex={0}
                />
              </Tooltip>
            }
            actions={
              <>
                <Button
                  aria-label="刷新候选"
                  loading={loading}
                  icon={<ReloadOutlined aria-hidden />}
                  onClick={() => refresh((value) => value + 1)}
                >
                  刷新
                </Button>
                {session.permissions.includes('candidate.import') && (
                  <Button type="primary" onClick={() => setGuide(true)}>
                    导入指引
                  </Button>
                )}
              </>
            }
          />
          <Table<CandidateSummary>
            rowKey="id"
            loading={loading}
            dataSource={data?.items ?? []}
            scroll={{ x: 980 }}
            pagination={{
              current: page,
              pageSize: 20,
              total: data?.total ?? 0,
              showTotal: (total) => `共 ${total} 项成果`,
              hideOnSinglePage: false,
              showSizeChanger: false,
              onChange: setPage,
            }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    error ? '列表加载失败' : search ? '暂无匹配候选知识' : '暂无可读候选知识'
                  }
                />
              ),
            }}
            columns={[
              {
                title: '知识成果',
                key: 'name',
                ellipsis: true,
                render: (_: unknown, value: CandidateSummary) => (
                  <Button
                    type="link"
                    className="system-link"
                    onClick={(event) => {
                      detailTrigger.current = event.currentTarget;
                      const next = new URLSearchParams(params);
                      next.set('candidate', value.id);
                      setParams(next);
                    }}
                  >
                    {value.name}
                  </Button>
                ),
              },
              {
                title: '业务范围',
                key: 'scope',
                ellipsis: true,
                render: (_: unknown, value: CandidateSummary) =>
                  value.scope || [value.product, value.domain].filter(Boolean).join(' / ') || '—',
              },
              {
                title: '来源方式',
                dataIndex: 'mode',
                width: 110,
                render: (value: string) => (
                  <Tag>{value === 'EXECUTED' ? '平台执行' : '产物导入'}</Tag>
                ),
              },
              {
                title: '审核状态',
                dataIndex: 'reviewState',
                width: 110,
                render: (value: string) => (
                  <Tag
                    color={
                      value === 'CONFIRMED'
                        ? 'success'
                        : value === 'REJECTED'
                          ? 'error'
                          : value === 'PENDING'
                            ? 'processing'
                            : 'default'
                    }
                  >
                    {(
                      {
                        UNSUBMITTED: '未提交',
                        PENDING: '待审核',
                        CONFIRMED: '审核通过',
                        REJECTED: '已驳回',
                      } as Record<string, string>
                    )[value] ?? value}
                  </Tag>
                ),
              },
              {
                title: '原包大小',
                dataIndex: 'archiveBytes',
                width: 110,
                render: (value: number) => size(value),
              },
              {
                title: '更新时间',
                dataIndex: 'createdAt',
                width: 180,
                render: (value: string) => new Date(value).toLocaleString('zh-CN'),
              },
              {
                title: <span className="table-action-heading">操作</span>,
                className: 'table-action-cell',
                key: 'actions',
                width: 160,
                fixed: 'right',
                render: (_: unknown, value: CandidateSummary) => (
                  <Space size={0}>
                    <Button
                      type="link"
                      onClick={(event) => {
                        detailTrigger.current = event.currentTarget;
                        const next = new URLSearchParams(params);
                        next.set('candidate', value.id);
                        setParams(next);
                      }}
                    >
                      查看
                    </Button>
                    <DeleteAction
                      allowed={session.permissions.includes('candidate.delete')}
                      name={value.name}
                      description="删除后候选不可读取且不能恢复；待审核或发布引用会阻止删除，历史审核保留。"
                      onDelete={() => deleteCandidate(value.id)}
                      onDeleted={() => {
                        setPage(1);
                        refresh((old) => old + 1);
                      }}
                      onError={setError}
                    />
                  </Space>
                ),
              },
            ]}
          />
        </div>
      </div>
      {!!selectedId && (
        <DetailPage
          ariaLabel="候选版本"
          returnFocus={detailTrigger.current}
          title={selected?.name ?? '知识成果'}
          actions={
            <Button
              icon={<DownloadOutlined aria-hidden />}
              loading={downloading}
              disabled={
                !report || !!detailError || !session.permissions.includes('candidate.download')
              }
              onClick={() => void download()}
            >
              下载原包
            </Button>
          }
        >
          {detailError ? (
            <OperationNotice
              role="alert"
              type="error"
              message={detailError}
              action={
                <Button ref={retryDetail} onClick={() => refresh((value) => value + 1)}>
                  重试
                </Button>
              }
            />
          ) : !report || !selected ? (
            <div className="drawer-loading">
              <Spin />
            </div>
          ) : (
            <>
              <div className="knowledge-result-actions">
                <Tag
                  color={
                    selected.reviewState === 'CONFIRMED'
                      ? 'success'
                      : selected.reviewState === 'REJECTED'
                        ? 'error'
                        : selected.reviewState === 'PENDING'
                          ? 'processing'
                          : 'default'
                  }
                >
                  {
                    (
                      {
                        UNSUBMITTED: '未提交审核',
                        PENDING: '待审核',
                        CONFIRMED: '审核通过',
                        REJECTED: '已驳回',
                      } as Record<string, string>
                    )[selected.reviewState]
                  }
                </Tag>
                <Button onClick={() => setVersionOpen(true)}>版本详情</Button>
                {session.permissions.includes('review.submit') &&
                  !['PENDING', 'CONFIRMED'].includes(selected.reviewState) && (
                    <SubmitReview
                      candidateId={selected.id}
                      session={session}
                      onSubmitted={() => refresh((value) => value + 1)}
                    />
                  )}
              </div>
              <Drawer
                title="版本详情"
                open={versionOpen}
                onClose={() => setVersionOpen(false)}
                width="min(520px, 100vw)"
              >
                <Descriptions
                  column={1}
                  items={[
                    {
                      key: 'scope',
                      label: '业务范围',
                      children: selected.scope || '原包未提供任务范围',
                    },
                    {
                      key: 'review',
                      label: '审核状态',
                      children: (
                        {
                          UNSUBMITTED: '未提交',
                          PENDING: '待审核',
                          CONFIRMED: '审核通过',
                          REJECTED: '已驳回',
                        } as Record<string, string>
                      )[selected.reviewState],
                    },
                  ]}
                />
                <Space wrap className="candidate-related-actions">
                  {selected.taskId && session.permissions.includes('analysis.read') && (
                    <Link to={`/analyses?task=${encodeURIComponent(selected.taskId)}`}>
                      <Button>查看生成任务</Button>
                    </Link>
                  )}
                  {session.permissions.includes('review.read') && (
                    <Link to={`/reviews?scope=ALL&candidateId=${encodeURIComponent(selected.id)}`}>
                      <Button>审核记录</Button>
                    </Link>
                  )}
                </Space>
                <Space wrap className="candidate-tags">
                  <Tooltip title="仅结构和来源版本校验，业务仍待审核；平台执行由受控设备生成，导入仅校验包内声明。">
                    <Tag tabIndex={0}>
                      {selected?.mode === 'EXECUTED' ? '平台执行' : '产物导入'}
                    </Tag>
                  </Tooltip>
                  <Tooltip title="此处是原包校验状态；审核决定请在候选审核中查看，原包不改写。">
                    <Tag color="warning">原包业务待核验</Tag>
                  </Tooltip>
                </Space>
                <Descriptions
                  column={1}
                  items={[
                    {
                      key: 'id',
                      label: '候选 ID',
                      children: (
                        <Typography.Text copyable className="candidate-hash">
                          {selected.id}
                        </Typography.Text>
                      ),
                    },
                    {
                      key: 'digest',
                      label: '版本指纹',
                      children: (
                        <Typography.Text copyable className="candidate-hash">
                          {report.digest}
                        </Typography.Text>
                      ),
                    },
                    {
                      key: 'versions',
                      label: 'Skill / 契约',
                      children: `${report.skillVersion} / ${report.contractVersion}`,
                    },
                    { key: 'bytes', label: '原包字节', children: selected.archiveBytes },
                  ]}
                />
              </Drawer>
              {selected.id === selectedId && (
                <CandidateAssets key={selected.id} id={selected.id} report={report} />
              )}
            </>
          )}
        </DetailPage>
      )}
      <Modal
        afterOpenChange={(open) => {
          if (open) guideDone.current?.focus();
        }}
        title="从设备导入产物"
        open={guide}
        onCancel={() => setGuide(false)}
        footer={
          <Button ref={guideDone} type="primary" onClick={() => setGuide(false)}>
            知道了
          </Button>
        }
      >
        <ol className="candidate-guide">
          <li>
            在“设备管理”接入设备；代码仓库由设备自动使用本机 Git
            权限拉取，资料目录在新建工单时由设备选择。
          </li>
          <li>
            将 Skill 1.0.2 导出的 ontology、domains、graph、mappings、rules 五个目录直接放在 ZIP
            根目录。
          </li>
          <li>
            建立来源映射文件，每项包含 sourceId、revision、repository、commit；代码提交完整
            commit；资料还需 kind=document、path，repository 为 document_id、commit 为原文 SHA-256。
          </li>
        </ol>
        <Typography.Paragraph
          copyable={{
            text: 'node apps/runtime/dist/cli.js import-candidate --archive /path/knowledge.zip --bindings /path/bindings.json',
          }}
        >
          <pre className="runtime-command">
            {
              'node apps/runtime/dist/cli.js import-candidate\n  --archive /path/knowledge.zip\n  --bindings /path/bindings.json'
            }
          </pre>
        </Typography.Paragraph>
        <Alert
          type="info"
          message="支持代码与资料来源包；单包≤8 MiB。导入不会调用 Agent，也不会核验来源声明对应的真实代码。"
        />
      </Modal>
    </>
  );
}
