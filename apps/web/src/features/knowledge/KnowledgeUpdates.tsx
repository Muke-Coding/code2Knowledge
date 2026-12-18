/** 知识库的唯一手动更新入口；仅提交用户指定的包，设备检查与生成均不代表发布成功。 */
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Form,
  Grid,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import { Link } from 'react-router-dom';
import type { KnowledgeCollection } from '@c2k/contracts';
import {
  failureMessage,
  listDevices,
  runUpdate,
  updateStatuses,
  type UpdateRequest,
  type UpdateStatus,
} from '../../api';
import ExecutionAgentSelect from '../workorders/ExecutionAgentSelect';
import OperationNotice from '../../shared/ui/OperationNotice';
import { useList } from '../../shared/hooks/use-list';
import '../../knowledge-update.css';

/** 最新已知状态及其语义色；上次检查无变化不承诺远程分支此刻不变。 */
const labels: Record<UpdateStatus['state'], [string, string]> = {
  UNCHECKED: ['待检查', 'default'],
  CHECKING: ['检查中', 'processing'],
  CHANGED: ['有更新', 'warning'],
  CURRENT: ['已是最新', 'success'],
  CALIBRATE: ['需校准', 'warning'],
  DRAFT: ['待执行', 'default'],
  RUNNING: ['更新中', 'processing'],
  FAILED: ['失败', 'error'],
};
/** @param row 知识包状态 @returns 鼠标与键盘均可查看的诊断信息 */
function statusLabel(row: UpdateStatus) {
  return (
    <Tooltip title={row.message} trigger={['hover', 'focus', 'click']}>
      <Tag tabIndex={row.message ? 0 : undefined} color={labels[row.state][1]}>
        {labels[row.state][0]}
      </Tag>
    </Tooltip>
  );
}
/** @param row 授权知识包 @returns 已有可检查基线、且设备没有在为该包工作的记录 */
function checkable(row: UpdateStatus) {
  return ['UNCHECKED', 'CURRENT', 'CHANGED', 'FAILED'].includes(row.state);
}
/** @param props 本次更新的系统与关闭操作 @returns 按包批量检查、增量执行、单独确认全量校准的抽屉 */
export default function KnowledgeUpdates(props: {
  /** 选择时已发布的知识库。 */ collection: KnowledgeCollection;
  /** 返回外层列表，任务由平台继续管理。 */ onClose: () => void;
}) {
  const compact = !Grid.useBreakpoint().md;
  const { id, name } = props.collection;
  const [rows, setRows] = useState<UpdateStatus[]>([]),
    [revision, reload] = useState(0),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [failures, setFailures] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [deviceId, setDevice] = useState(''),
    [agentId, setAgent] = useState('');
  const devices = useList(listDevices);
  const heading = useRef<HTMLSpanElement>(null);
  const requests = useRef(new Map<string, string>()),
    live = useRef(true);
  const available = devices.items.filter((item) => item.status === 'ONLINE');
  const device = deviceId || available[0]?.id || '';
  const canCheck = !!device && !busy && !loading;
  const ready = canCheck && !!agentId;
  const changed = rows.filter(
    (row) => row.state === 'CHANGED' && (!selected || selected.includes(row.packageId)),
  );
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    /** @returns 只在设备检查或执行中串行重读；关闭、提交或切换目标后不沿用旧响应。 */
    async function load() {
      try {
        const result = await updateStatuses(id);
        if (!active) return;
        setRows(result);
        setError('');
        if (result.some((item) => ['CHECKING', 'RUNNING'].includes(item.state)))
          timer = setTimeout(() => void load(), 3000);
      } catch (reason) {
        if (active) {
          setRows([]);
          setError(failureMessage(reason));
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, busy, revision]);
  /** @param mode 检查、更新或全量校准 @param targets 快照选中的包 @returns 逐包受理，保留未确认请求的幂等键以便网络失败时重试 */
  async function submit(mode: UpdateRequest['mode'], targets: UpdateStatus[]) {
    if (!(mode === 'CHECK' ? canCheck : ready) || !targets.length) return;
    setBusy(true);
    setFailures([]);
    setNotice('');
    const failed: string[] = [];
    for (const row of targets) {
      if (!live.current) return;
      const key = [row.packageId, row.originReleaseId, device, agentId, mode].join(':');
      const requestId = requests.current.get(key) ?? crypto.randomUUID();
      requests.current.set(key, requestId);
      try {
        const result = await runUpdate(id, {
          packageId: row.packageId,
          deviceId: device,
          agentId,
          mode,
          requestId,
        });
        requests.current.delete(key);
        if (live.current)
          setRows((old) =>
            old.map((item) => (item.packageId === result.packageId ? result : item)),
          );
      } catch (reason) {
        failed.push(`${row.name}：${failureMessage(reason)}`);
      }
    }
    if (!live.current) return;
    if (targets.length > failed.length)
      setNotice(
        `已提交 ${targets.length - failed.length} 个知识包${mode === 'CHECK' ? '检查' : '逆向'}任务`,
      );
    setFailures(failed);
    setLoading(true);
    setBusy(false);
    if (document.activeElement === document.body) heading.current?.focus();
  }
  return (
    <Drawer
      title={
        <span ref={heading} tabIndex={-1}>
          更新知识 · {name}
        </span>
      }
      open
      width="min(860px, 100vw)"
      onClose={props.onClose}
      closable={!busy}
      keyboard={!busy}
      maskClosable={!busy}
      footer={
        <Space wrap className="ku-footer">
          <Button
            disabled={!canCheck || !rows.some(checkable)}
            onClick={() => void submit('CHECK', rows.filter(checkable))}
          >
            检查全部更新
          </Button>
          <Button
            type="primary"
            disabled={!ready || !changed.length}
            loading={busy}
            onClick={() => void submit('UPDATE', changed)}
          >
            开始增量逆向{changed.length ? `（${changed.length}）` : ''}
          </Button>
        </Space>
      }
    >
      {notice && <OperationNotice type="success" message={notice} />}
      <Form layout="vertical" className="ku-fields">
        <Form.Item label="执行设备">
          <Select
            aria-label="执行设备"
            value={device || null}
            disabled={busy}
            loading={devices.loading}
            placeholder={devices.loading ? '读取中' : '暂无在线设备'}
            options={available.map((item) => ({ label: item.name, value: item.id }))}
            onChange={(value) => {
              setDevice(value);
              setAgent('');
            }}
          />
        </Form.Item>
        <Form.Item label="执行 CLI">
          <ExecutionAgentSelect
            key={device}
            autoSelect
            deviceId={device}
            disabled={busy}
            value={agentId || undefined}
            onChange={setAgent}
          />
        </Form.Item>
      </Form>
      {devices.error && (
        <Alert
          type="error"
          message={devices.error}
          action={<Button onClick={() => void devices.reload()}>重试</Button>}
        />
      )}
      {failures.length > 0 && (
        <Alert
          type="error"
          message="以下知识包提交未确认"
          description={failures.map((text, i) => (
            <div key={i}>{text}</div>
          ))}
        />
      )}
      {error ? (
        <Alert
          type="error"
          message={error}
          action={
            <Button
              loading={loading}
              onClick={() => {
                setLoading(true);
                reload((x) => x + 1);
              }}
            >
              重试
            </Button>
          }
        />
      ) : (
        <Table<UpdateStatus>
          size="small"
          rowKey="packageId"
          loading={loading}
          pagination={rows.length > 12 ? { pageSize: 12, showSizeChanger: false } : false}
          dataSource={rows}
          scroll={compact ? {} : { x: 665 }}
          locale={{
            emptyText: (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可更新的知识包" />
            ),
          }}
          rowSelection={{
            selectedRowKeys: changed.map((item) => item.packageId),
            getCheckboxProps: (row) => ({
              disabled: busy || row.state !== 'CHANGED',
              'aria-label': `选择${row.name}`,
            }),
            onChange: (keys) => setSelected(keys.map(String)),
          }}
          columns={[
            {
              title: '知识包',
              dataIndex: 'name',
              render: (_, row) => (
                <div style={{ overflowWrap: 'anywhere' }}>
                  {row.name}
                  {compact && (
                    <div>
                      {statusLabel(row)}
                      {row.state === 'CHANGED' && `${row.changedFiles} 个文件`}
                    </div>
                  )}
                  {row.state === 'CHANGED' && !!row.relatedSystems?.length && (
                    <div style={{ fontSize: 12, color: 'var(--ant-color-text-secondary)' }}>
                      建议一并检查：{row.relatedSystems.join('、')}
                    </div>
                  )}
                </div>
              ),
            },
            {
              title: '更新状态',
              hidden: compact,
              width: 98,
              render: (_, row) => statusLabel(row),
            },
            {
              title: '变更文件',
              hidden: compact,
              width: 88,
              align: 'right',
              render: (_, row) =>
                ['CHANGED', 'CURRENT', 'DRAFT', 'RUNNING'].includes(row.state)
                  ? row.changedFiles
                  : '—',
            },
            {
              title: '上次检查',
              hidden: compact,
              width: 154,
              render: (_, row) =>
                row.checkedAt
                  ? new Date(row.checkedAt).toLocaleString('zh-CN', { hour12: false })
                  : '—',
            },
            {
              title: <span className="table-action-heading">操作</span>,
              className: 'table-action-cell',
              width: compact ? 108 : 142,
              fixed: compact ? false : 'right',
              render: (_, row) => (
                <Space size={0}>
                  {checkable(row) && (
                    <Button
                      type="link"
                      disabled={!canCheck}
                      onClick={() => void submit('CHECK', [row])}
                    >
                      检查
                    </Button>
                  )}
                  {row.state === 'CALIBRATE' && row.canCalibrate && (
                    <Popconfirm
                      title={`全量校准「${row.name}」？`}
                      description="将重新分析完整范围并消耗模型用量。审核发布后才会替换当前知识。"
                      okText="开始校准"
                      cancelText="取消"
                      onConfirm={() => submit('CALIBRATE', [row])}
                    >
                      <Button type="link" disabled={!ready}>
                        全量校准
                      </Button>
                    </Popconfirm>
                  )}
                  {row.workorderId && (
                    <Link to={`/workorders?workorder=${encodeURIComponent(row.workorderId)}`}>
                      工单
                    </Link>
                  )}
                </Space>
              ),
            },
          ]}
        />
      )}
    </Drawer>
  );
}
