/** 会话工单统一入口；确认单保留不可变参数，批量启动逐项鉴权并保留失败结果。 */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Drawer, Modal, Space, Table, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { UnorderedListOutlined } from '@ant-design/icons';
import type { MainbotAction, Workorder } from '@c2k/contracts';
import { ApiFailure, executeWorkorder, failureMessage, getWorkorder } from '../../api';
import { mainbotObject, mainbotStateNames } from '../../mainbot-model';
import MainbotPanel from './MainbotPanel';

/** 工单汇总与既有确认卡片共享操作契约。 */
type Props = Omit<React.ComponentProps<typeof MainbotPanel>, 'action'> & {
  /** 当前会话全部工单确认单。 */ actions: MainbotAction[];
};
/** 统一表格行；同一个工单只出现一次。 */
interface Row {
  /** 真实工单或确认单标识。 */ key: string;
  /** 可读名称。 */ name: string;
  /** 工单状态。 */ state: string;
  /** 尚待人工确认的操作。 */ action?: MainbotAction | undefined;
  /** 服务端最新工单快照。 */ order?: Workorder | undefined;
  /** 当前行加载或执行错误。 */ error?: string | undefined;
}
/** @param props 会话确认单和当前权限 @returns 单一汇总卡片与工单抽屉；不从模型正文推断写操作 */
export default function MainbotWorkorders(props: Props) {
  const [open, setOpen] = useState(false);
  const [orders, setOrders] = useState<Record<string, Workorder>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<React.Key[]>([]);
  const [selected, setSelected] = useState<React.Key[]>([]);
  const [confirm, setConfirm] = useState<Row[] | null>(null);
  const [working, setWorking] = useState(false);
  const [loading, setLoading] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const generation = useRef(0);
  const ids = [
    ...new Set(
      props.actions
        .flatMap((action) => {
          if (action.toolName === 'start_workorder')
            return [String(action.arguments.workorderId ?? '')];
          return action.status === 'SUCCEEDED' && Array.isArray(action.result.items)
            ? action.result.items.map((item) => String(mainbotObject(item)?.id ?? ''))
            : [];
        })
        .filter(Boolean),
    ),
  ];
  const signature = ids.join(',');
  useEffect(() => {
    const version = ++generation.current;
    let cancelled = false;
    if (!open) return;
    setLoading(true);
    void Promise.all(
      ids.map(async (id) => {
        try {
          return { id, order: await getWorkorder(id) };
        } catch (reason) {
          return { id, error: failureMessage(reason) };
        }
      }),
    ).then((results) => {
      if (cancelled || generation.current !== version) return;
      setOrders(Object.fromEntries(results.flatMap((r) => (r.order ? [[r.id, r.order]] : []))));
      setErrors(Object.fromEntries(results.flatMap((r) => (r.error ? [[r.id, r.error]] : []))));
      setSelected([]);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
    // 仅在打开或工单集合变化时读取；流式轮询不覆盖用户选择。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, signature, refresh]);
  const rows = new Map<string, Row>();
  for (const id of ids) {
    const order = orders[id];
    rows.set(id, {
      key: id,
      name: order?.definition.name ?? '工单',
      state: order?.state ?? '加载中',
      order,
      error: errors[id],
    });
  }
  for (const action of props.actions) {
    if (action.toolName === 'create_workorders') {
      if (action.status === 'SUCCEEDED') continue;
      const plans = Array.isArray(action.arguments.workorders) ? action.arguments.workorders : [];
      for (const [index, plan] of plans.entries()) {
        rows.set(action.id + ':' + index, {
          key: action.id + ':' + index,
          name: String(mainbotObject(plan)?.name ?? action.title),
          state: action.status,
          action,
        });
      }
    } else {
      const id = String(action.arguments.workorderId ?? action.id);
      const row = rows.get(id);
      if (action.status === 'PENDING' || !row?.action)
        rows.set(id, {
          ...row,
          key: id,
          name: row?.order?.definition.name ?? action.title,
          state: row?.order?.state ?? action.status,
          action,
        });
    }
  }
  const disabled = working || props.busy || props.running || loading;
  const canStart = (row: Row) =>
    props.permissions.includes('analysis.create') &&
    !row.order?.currentTaskId &&
    !row.error &&
    ((row.action?.toolName === 'start_workorder' && row.action.status === 'PENDING') ||
      ((!row.action || ['REJECTED', 'FAILED'].includes(row.action.status)) &&
        Boolean(row.order) &&
        !row.order?.currentTaskId));
  async function start() {
    if (lock.current || !confirm) return;
    lock.current = true;
    setWorking(true);
    const batch = confirm;
    try {
      for (const row of batch) {
        if (!mounted.current) break;
        try {
          if (row.action?.status === 'PENDING') await props.onDecision(row.action, 'confirm');
          else if (row.order)
            await executeWorkorder(row.order.id, row.order.revision, row.order.definition);
          // 写入已受理；刷新故障不能重新启用同一次启动。
          setOrders((old) =>
            row.order
              ? { ...old, [row.key]: { ...row.order, currentTaskId: 'accepted', state: 'QUEUED' } }
              : old,
          );
          try {
            const order = await getWorkorder(row.key);
            setOrders((old) => ({ ...old, [row.key]: order }));
          } catch {
            /* 后续显式刷新读取服务端状态。 */
          }
          setErrors((old) => {
            const next = { ...old };
            delete next[row.key];
            return next;
          });
          setSelected((old) => old.filter((key) => key !== row.key));
        } catch (reason) {
          setErrors((old) => ({ ...old, [row.key]: failureMessage(reason) }));
          if (reason instanceof ApiFailure && [401, 403, 404].includes(reason.status)) break;
        }
      }
      setConfirm(null);
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }
  return (
    <>
      <Button
        className="mainbot-workorders-summary"
        size="large"
        icon={<UnorderedListOutlined />}
        onClick={() => setOpen(true)}
      >
        <strong>逆向工单</strong>
        <span>{rows.size} 项</span>
        <span>查看与处理</span>
      </Button>
      <Drawer
        rootClassName="mainbot-workorders-drawer"
        title="逆向工单"
        open={open}
        width="min(960px, 100vw)"
        onClose={() => {
          if (!working) setOpen(false);
        }}
        closable={!working}
        maskClosable={!working}
        keyboard={!working}
      >
        <div className="mainbot-workorders-toolbar">
          <Space>
            <span>已选 {selected.length} 项</span>
            <Button disabled={disabled} onClick={() => setRefresh((old) => old + 1)}>
              刷新
            </Button>
          </Space>
          <Button
            type="primary"
            disabled={disabled || !selected.length}
            onClick={() =>
              setConfirm(
                [...rows.values()].filter((row) => selected.includes(row.key) && canStart(row)),
              )
            }
          >
            批量开始逆向
          </Button>
        </div>
        <Table<Row>
          size="middle"
          rowKey="key"
          loading={loading}
          dataSource={[...rows.values()]}
          scroll={{ x: 640 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          rowSelection={{
            selectedRowKeys: selected,
            onChange: setSelected,
            getCheckboxProps: (row) => ({ disabled: disabled || !canStart(row) }),
          }}
          columns={[
            {
              title: '工单',
              dataIndex: 'name',
              render: (name: string, row) => (
                <>
                  <strong>{name}</strong>
                  <div className="mainbot-workorder-scope">{row.order?.definition.scope}</div>
                  {row.error && <Alert type="error" showIcon message={row.error} />}
                </>
              ),
            },
            {
              title: '状态',
              width: 120,
              render: (_, row) => (
                <Tag color={row.error ? 'error' : row.state === 'PENDING' ? 'warning' : 'default'}>
                  {row.error ? '处理失败' : (mainbotStateNames[row.state] ?? row.state)}
                </Tag>
              ),
            },
            {
              title: '操作',
              width: 190,
              align: 'center',
              render: (_, row) => (
                <Space>
                  <Button
                    size="small"
                    disabled={
                      disabled || (row.action?.toolName !== 'create_workorders' && !canStart(row))
                    }
                    onClick={() =>
                      row.action?.toolName === 'create_workorders'
                        ? setExpanded(expanded.includes(row.key) ? [] : [row.key])
                        : setConfirm([row])
                    }
                  >
                    {row.action?.toolName === 'create_workorders' ? '查看整组方案' : '开始逆向'}
                  </Button>
                  {row.order && props.routes.includes('/workorders') && (
                    <Link to={'/workorders?workorder=' + encodeURIComponent(row.key)}>查看</Link>
                  )}
                </Space>
              ),
            },
          ]}
          expandable={{
            expandedRowKeys: expanded,
            onExpandedRowsChange: (keys) => setExpanded([...keys]),
            rowExpandable: (row) => Boolean(row.action),
            expandedRowRender: (row) =>
              row.action ? (
                <MainbotPanel {...props} action={row.action} busy={props.busy || working} />
              ) : null,
          }}
        />
      </Drawer>
      <Modal
        title="开始逆向"
        open={confirm !== null}
        okText="开始逆向"
        cancelText="取消"
        confirmLoading={working}
        cancelButtonProps={{ disabled: working }}
        closable={!working}
        maskClosable={!working}
        keyboard={!working}
        onCancel={() => setConfirm(null)}
        onOk={() => void start()}
      >
        <p>将在所选设备上执行以下 {confirm?.length ?? 0} 个工单。</p>
        <ul>
          {confirm?.map((row) => (
            <li key={row.key}>
              <strong>{row.name}</strong>
              <p>{row.order?.definition.scope}</p>
              <span>
                {row.order?.definition.agentId} · 配置版本{' '}
                {row.order?.revision ?? String(row.action?.arguments.revision ?? '')}
              </span>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
