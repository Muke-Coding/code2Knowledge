/** 候选业务审核工作台；呈现当前授权的提交/受派快照；全资源权限可读本企业全部审核，确认整包条目但不代表代码核验或发布。 */
import { useSystemScope } from '../systems/SystemScope';
import OperationNotice from '../../shared/ui/OperationNotice';
import ContextInfo from '../../shared/ui/ContextInfo';
import { useEffect, useRef, useState } from 'react';
import SettingsFilters from '../../shared/ui/SettingsFilters';
import ListToolbar from '../../shared/ui/ListToolbar';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import type { CandidateReport, Review, ReviewPage, Session } from '@c2k/contracts';
import {
  decideReview,
  failureMessage,
  getReview,
  getReviewReport,
  listReviews,
  migrateReviewArtifact,
} from '../../api';
import DetailPage from '../../shared/ui/DetailPage';
import KnowledgeChanges from '../knowledge/KnowledgeChanges';
import CandidateAssets from './CandidateAssets';
/** 审核状态中文文案；不与原包条目状态混用。 */
const states = { PENDING: '待审核', CONFIRMED: '审核确认', REJECTED: '已驳回' };
/** 页面身份输入；仅控制动作展示，后端重新鉴权。 */
interface PageProps {
  /** 当前登录成员，不为空。 */
  session: Session;
}
/** @param props 当前登录身份，用于操作展示，服务端仍重新核查 @returns 分页审核、不可变内容及带版本的确认/驳回表单 */
export default function ReviewsPage(props: PageProps) {
  const { session } = props;
  const { systemId: scopeId } = useSystemScope();
  const [field, setField] = useState('NAME');
  const fields = [
    { value: 'NAME', label: '审核对象' },
    { value: 'SUBMITTER', label: '提交人' },
    { value: 'REVIEWER', label: '审核人' },
    { value: 'DIGEST', label: '版本指纹' },
  ];
  useEffect(() => setPage(1), [scopeId]);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const decisionTarget = useRef<Review | null>(null);
  const decisionButton = useRef<HTMLButtonElement>(null);
  const [params, setParams] = useSearchParams();
  const selected = params.get('review') ?? '';
  const scope = params.get('scope') ?? 'PENDING',
    candidateId = params.get('candidateId') ?? '';
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [versionOpen, setVersionOpen] = useState(false);
  const [data, setData] = useState<ReviewPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<Review | null>(null);
  const [report, setReport] = useState<CandidateReport | null>(null);
  const [detailError, setDetailError] = useState('');
  const [decision, setDecision] = useState<'CONFIRMED' | 'REJECTED' | null>(null);
  const [migration, setMigration] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [decideError, setDecideError] = useState('');
  // 历史导航切换对象即撤销未提交决定；意见不能迁移到另一候选。
  useEffect(() => {
    decisionTarget.current = null;
    setDecision(null);
    setComment('');
    setDecideError('');
  }, [selected]);
  // 列表失败立即清除旧授权数据；分页超出最新范围则回到有效末页。
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    setLoading(true);
    listReviews(page, search, scope, candidateId, candidateId ? '' : scopeId, field)
      .then((value) => {
        if (active) {
          const last = Math.max(1, Math.ceil(value.total / 20));
          if (page > last) setPage(last);
          else setData(value);
        }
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
  }, [page, refresh, search, scope, candidateId, scopeId, field]);
  // 每次打开/刷新重新授权元数据与原包清单；任一失败都不能保留已撤权正文入口。
  useEffect(() => {
    let active = true;
    setDetail(null);
    setReport(null);
    setDetailError('');
    if (selected)
      Promise.all([getReview(selected), getReviewReport(selected)])
        .then(([value, assets]) => {
          if (active) {
            setDetail(value);
            setReport(assets);
          }
        })
        .catch((reason) => {
          if (active) setDetailError(failureMessage(reason));
        });
    return () => {
      active = false;
    };
  }, [selected, refresh]);
  /** @param value 明确确认或驳回 @returns 固定打开时的审核ID、摘要及revision；之后刷新不能悄悄替换对象 */
  function openDecision(value: 'CONFIRMED' | 'REJECTED'): void {
    if (!detail) return;
    decisionTarget.current = detail;
    setMigration(detail.state === 'CONFIRMED');
    setDecision(value);
    setDecideError('');
  }
  /** @returns CAS提交明确决定；错误保留意见，不自动刷新或重放，成功重取服务端快照 */
  async function decide(): Promise<void> {
    const target = decisionTarget.current;
    if (!target || target.id !== selected || !decision || !comment.trim()) return;
    setBusy(true);
    setDecideError('');
    try {
      if (migration) await migrateReviewArtifact(target.id, target.revision, comment.trim());
      else await decideReview(target.id, target.revision, decision, comment.trim());
      setDecision(null);
      setComment('');
      setRefresh((value) => value + 1);
    } catch (reason) {
      setDecideError(failureMessage(reason));
      setReport(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div hidden={!!selected}>
        <header className="page-heading">
          <h1>候选审核</h1>
        </header>
        {candidateId && (
          <Tag
            closable
            onClose={() => {
              const next = new URLSearchParams(params);
              next.delete('candidateId');
              setParams(next);
              setPage(1);
            }}
          >
            当前成果
          </Tag>
        )}
        <SettingsFilters
          variant="workspace"
          loading={loading}
          onSearch={() => {
            setSearch(query.trim());
            setPage(1);
          }}
          onReset={() => {
            setField('NAME');
            const next = new URLSearchParams(params);
            next.set('scope', 'PENDING');
            setParams(next);
            setQuery('');
            setSearch('');
            setPage(1);
          }}
        >
          <Form.Item label="审核分类" className="review-scope-filter">
            <Select<string>
              aria-label="审核分类"
              value={scope}
              onChange={(value) => {
                const next = new URLSearchParams(params);
                next.set('scope', value);
                next.delete('review');
                setParams(next);
                setPage(1);
              }}
              options={[
                { value: 'PENDING', label: '待我审核' },
                { value: 'SUBMITTED', label: '我提交的' },
                { value: 'HISTORY', label: '审核记录' },
                { value: 'ALL', label: '全部可读' },
              ]}
            />
          </Form.Item>
          <Form.Item label="筛选字段">
            <Select
              aria-label="审核筛选字段"
              value={field}
              options={fields}
              onChange={(value) => {
                setField(value);
                setQuery('');
                setSearch('');
                setPage(1);
              }}
            />
          </Form.Item>
          <Form.Item label={fields.find((item) => item.value === field)?.label}>
            <Input
              aria-label="搜索候选审核"
              placeholder={`输入${fields.find((item) => item.value === field)?.label}`}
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
            action={<Button onClick={() => setRefresh((value) => value + 1)}>重新加载</Button>}
          />
        )}
        <div className="data-surface reading-surface">
          <ListToolbar
            title="审核列表"
            loading={loading}
            actions={
              <>
                <Button
                  icon={<ReloadOutlined aria-hidden />}
                  loading={loading}
                  onClick={() => setRefresh((value) => value + 1)}
                >
                  刷新
                </Button>
              </>
            }
          />
          <Table<Review>
            rowKey="id"
            loading={loading}
            dataSource={data?.items ?? []}
            scroll={{ x: 1000 }}
            pagination={{
              current: page,
              pageSize: 20,
              total: data?.total ?? 0,
              showTotal: (total) => `共 ${total} 项审核`,
              hideOnSinglePage: false,
              showSizeChanger: false,
              onChange: setPage,
            }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={error ? '列表加载失败' : search ? '暂无匹配审核' : '暂无可读审核'}
                />
              ),
            }}
            columns={[
              {
                title: '审核对象',
                key: 'name',
                ellipsis: true,
                render: (_: unknown, row: Review) => (
                  <Button
                    type="link"
                    className="system-link"
                    onClick={(event) => {
                      detailTrigger.current = event.currentTarget;
                      const next = new URLSearchParams(params);
                      next.set('review', row.id);
                      setParams(next);
                    }}
                  >
                    {row.name || '导入成果'}
                  </Button>
                ),
              },
              { title: '提交人', dataIndex: 'submitterName', width: 130, ellipsis: true },
              { title: '审核人', dataIndex: 'reviewerName', width: 130, ellipsis: true },
              {
                title: '方式',
                dataIndex: 'method',
                width: 130,
                render: (value: string) => (
                  <Tag>{value === 'SELF' ? '自己审核' : '指定审核人'}</Tag>
                ),
              },
              {
                title: '状态',
                dataIndex: 'state',
                width: 110,
                render: (value: string) => (
                  <Tag
                    color={
                      value === 'CONFIRMED'
                        ? 'success'
                        : value === 'REJECTED'
                          ? 'error'
                          : 'processing'
                    }
                  >
                    {states[value as keyof typeof states] ?? value}
                  </Tag>
                ),
              },
              {
                title: '提交时间',
                dataIndex: 'createdAt',
                width: 180,
                render: (value: string) => new Date(value).toLocaleString('zh-CN'),
              },
              {
                title: <span className="table-action-heading">操作</span>,
                className: 'table-action-cell',
                key: 'actions',
                width: 90,
                fixed: 'right',
                render: (_: unknown, row: Review) => (
                  <Button
                    type="link"
                    onClick={(event) => {
                      detailTrigger.current = event.currentTarget;
                      const next = new URLSearchParams(params);
                      next.set('review', row.id);
                      setParams(next);
                    }}
                  >
                    {row.state === 'PENDING' &&
                    row.reviewerId === session.id &&
                    session.permissions.includes('review.decide')
                      ? '去审核'
                      : '查看'}
                  </Button>
                ),
              },
            ]}
          />
        </div>
      </div>
      {!!selected && (
        <DetailPage
          returnFocus={detailTrigger.current}
          title={detail?.name || '候选审核详情'}
          ariaLabel="候选审核详情"
          actions={
            detail &&
            !detailError &&
            (detail.state === 'PENDING' ||
              (detail.state === 'CONFIRMED' && !detail.artifactReady)) &&
            detail.reviewerId === session.id &&
            session.permissions.includes('review.decide') ? (
              <Space>
                {detail.state === 'PENDING' && (
                  <Button danger onClick={() => openDecision('REJECTED')}>
                    驳回
                  </Button>
                )}
                <Button
                  ref={decisionButton}
                  type="primary"
                  onClick={() => openDecision('CONFIRMED')}
                >
                  {detail.state === 'CONFIRMED' ? '生成审核版本' : '确认审核'}
                </Button>
              </Space>
            ) : null
          }
        >
          {detailError ? (
            <Alert
              role="alert"
              type="error"
              message={detailError}
              action={<Button onClick={() => setRefresh((value) => value + 1)}>重新读取</Button>}
            />
          ) : !detail ? (
            <Spin />
          ) : (
            <>
              <Space wrap className="candidate-tags">
                <Tag
                  color={
                    detail.state === 'CONFIRMED'
                      ? 'success'
                      : detail.state === 'REJECTED'
                        ? 'error'
                        : 'warning'
                  }
                >
                  {states[detail.state]}
                </Tag>
                <Tag>{detail.method === 'SELF' ? '自己审核' : '指定审核人'}</Tag>
              </Space>
              <Button className="review-version-trigger" onClick={() => setVersionOpen(true)}>
                审核详情
              </Button>
              <Drawer
                title="审核详情"
                open={versionOpen}
                onClose={() => setVersionOpen(false)}
                width="min(520px, 100vw)"
              >
                <Descriptions
                  column={1}
                  items={[
                    {
                      key: 'digest',
                      label: '绑定资产指纹',
                      children: (
                        <Typography.Text className="candidate-hash" copyable>
                          {detail.digest}
                        </Typography.Text>
                      ),
                    },
                    { key: 'submitter', label: '提交人', children: detail.submitterName },
                    { key: 'reviewer', label: '审核人', children: detail.reviewerName },
                    {
                      key: 'time',
                      label: '决定时间',
                      children: detail.decidedAt
                        ? new Date(detail.decidedAt).toLocaleString('zh-CN')
                        : '尚未决定',
                    },
                    {
                      key: 'comment',
                      label: '审核意见',
                      children: (
                        <span className="review-comment">{detail.comment || '尚未填写'}</span>
                      ),
                    },
                  ]}
                />
                <ContextInfo label="审核范围说明">
                  确认覆盖本包全部业务条目，生成独立审核版本；原包保留，代码核验状态不变，不自动发布。
                </ContextInfo>
              </Drawer>
              {report &&
                detail.id === selected &&
                (report.mode === 'IMPORTED' ? (
                  <CandidateAssets
                    key={`${selected}:${refresh}`}
                    id={selected}
                    review
                    report={report}
                  />
                ) : (
                  <KnowledgeChanges
                    key={`${selected}:${refresh}`}
                    candidateId={detail.candidateId}
                    reviewId={selected}
                  >
                    <CandidateAssets id={selected} review report={report} />
                  </KnowledgeChanges>
                ))}
            </>
          )}
        </DetailPage>
      )}
      <Modal
        destroyOnHidden
        afterClose={() => decisionButton.current?.focus()}
        title={
          decision === 'CONFIRMED'
            ? migration
              ? '生成历史审核版本'
              : '确认本包全部业务条目'
            : '驳回本候选版本'
        }
        open={decision !== null}
        closable={!busy}
        maskClosable={false}
        keyboard={!busy}
        onCancel={() => {
          setDecision(null);
          setDecideError('');
        }}
        footer={
          <Space>
            <Button disabled={busy} onClick={() => setDecision(null)}>
              取消
            </Button>
            <Button
              type="primary"
              danger={decision === 'REJECTED'}
              disabled={!comment.trim() || !!decideError}
              loading={busy}
              onClick={() => void decide()}
            >
              {decision === 'CONFIRMED'
                ? migration
                  ? '确认并生成审核版本'
                  : '确认整包审核'
                : '确认驳回'}
            </Button>
          </Space>
        }
      >
        {decideError && (
          <Alert
            className="form-alert"
            role="alert"
            type="error"
            message={decideError}
            action={
              <Button
                onClick={() => {
                  setDecision(null);
                  setRefresh((value) => value + 1);
                }}
              >
                刷新审核
              </Button>
            }
          />
        )}
        {decision === 'CONFIRMED' && (
          <Alert
            className="form-alert"
            type="warning"
            showIcon
            message="确认本包全部业务条目，将审核字段设为 confirmed。原始产物保留，代码核验状态不变。"
            description={
              migration
                ? '生成审核版本后，已发布内容保持原样；需要在知识库设置的发布历史中显式升级。'
                : undefined
            }
          />
        )}
        <Form layout="vertical">
          <Form.Item label="审核意见" required>
            <Input.TextArea
              aria-label="审核意见"
              value={comment}
              disabled={busy}
              maxLength={2000}
              showCount
              autoSize={{ minRows: 4, maxRows: 10 }}
              onChange={(event) => setComment(event.target.value)}
            />
          </Form.Item>
        </Form>
        <Typography.Paragraph>
          决定提交后不能覆盖；再次审核须由候选所有者重新送审，历史决定保留。
        </Typography.Paragraph>
      </Modal>
    </>
  );
}
