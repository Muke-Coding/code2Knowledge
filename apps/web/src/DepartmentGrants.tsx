/** 部门资源授权面板；系统授权与成员授权并列，显式选择是否包含下级。 */
import { useEffect, useState } from 'react';
import OperationNotice from './OperationNotice';
import { departmentTree } from './DepartmentsPage';
import { Alert, Button, Checkbox, Form, Popconfirm, TreeSelect, Space, Table, Tag } from 'antd';
import type { Department, DepartmentGrant } from '@c2k/contracts';
import {
  listDepartments,
  listDepartmentGrants,
  changeDepartmentGrant,
  failureMessage,
} from './api';
/** 已由父页面取得元数据授权的当前资源；后端仍独立校验。 */
interface Props {
  /** 固定系统资源类型，覆盖关联系统来源范围。 */
  kind: 'SYSTEM';
  /** 当前资源UUID。 */
  id: string;
  /** 当前来源版本，系统目录为0。 */
  sourceRevision: number;
  /** 停用来源禁止新增授权，仍可撤销。 */
  disabled?: boolean;
  /** 授权写入期间阻止父抽屉关闭和切换页签；undefined表示由调用方管理。 */
  onBusyChange?: (busy: boolean) => void;
}
/** @param props 当前资源 @returns 部门授权选择与当前版本列表，失败清空旧授权 */
export default function DepartmentGrants(props: Props) {
  const [departments, setDepartments] = useState<Department[]>([]),
    [rows, setRows] = useState<DepartmentGrant[]>([]),
    [error, setError] = useState(''),
    [mutationError, setMutationError] = useState(''),
    [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<string>(),
    [includeChildren, setIncludeChildren] = useState(false),
    [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setRows([]);
    setDepartments([]);
    setLoading(true);
    setError('');
    setSelected(undefined);
    Promise.all([listDepartments(), listDepartmentGrants(props.kind, props.id)])
      .then(([tree, grants]) => {
        if (active) {
          setDepartments(tree);
          setRows(grants);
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
  }, [props.id, props.kind, props.sourceRevision, revision]);
  /** @param row 明确授权版本 @param allow true授予false撤销 @returns 原子写入，冲突保留错误，不自动覆盖 */
  async function change(row: DepartmentGrant, allow: boolean): Promise<void> {
    if (busy) return;
    setBusy(true);
    props.onBusyChange?.(true);
    setMutationError('');
    setNotice('');
    try {
      await changeDepartmentGrant(row, allow);
      setNotice(allow ? '部门系统授权已保存' : '部门系统授权已撤销');
      refresh((value) => value + 1);
    } catch (reason) {
      setMutationError(failureMessage(reason));
    } finally {
      setBusy(false);
      props.onBusyChange?.(false);
    }
  }
  /** @returns 以当前已选部门保存显式下级范围，初次版本0 */
  async function grant(): Promise<void> {
    if (!selected) return;
    const old = rows.find((row) => row.departmentId === selected);
    await change(
      {
        departmentId: selected,
        resourceKind: props.kind,
        resourceId: props.id,
        sourceRevision: props.sourceRevision,
        includeChildren,
        active: true,
        revision: old?.revision ?? 0,
      },
      true,
    );
  }
  return (
    <section className="permission-section">
      {notice && <OperationNotice type="success" message={notice} onClose={() => setNotice('')} />}
      {mutationError && (
        <OperationNotice
          type="error"
          message={mutationError}
          onClose={() => setMutationError('')}
        />
      )}

      {error && (
        <Alert
          role="alert"
          type="error"
          message={error}
          className="form-alert"
          action={<Button onClick={() => refresh((value) => value + 1)}>重新加载</Button>}
        />
      )}
      <Form layout="vertical" onFinish={grant}>
        <Form.Item label="授权部门">
          <TreeSelect
            aria-label="选择授权部门"
            showSearch
            treeNodeFilterProp="title"
            value={selected}
            onChange={(value) => {
              setSelected(value);
              setIncludeChildren(
                rows.find((row) => row.departmentId === value)?.includeChildren ?? false,
              );
            }}
            disabled={busy || loading || props.disabled === true}
            treeData={departmentTree(departments.filter((row) => row.enabled))}
          />
        </Form.Item>
        <Space wrap>
          <Checkbox
            checked={includeChildren}
            disabled={busy || props.disabled === true}
            onChange={(event) => setIncludeChildren(event.target.checked)}
          >
            包含下级部门
          </Checkbox>
          <Button
            htmlType="submit"
            type="primary"
            loading={busy}
            disabled={!selected || loading || props.disabled === true}
          >
            保存部门授权
          </Button>
        </Space>
      </Form>
      <Table<DepartmentGrant>
        className="analysis-selected"
        rowKey="departmentId"
        size="small"
        loading={loading}
        dataSource={rows}
        scroll={{ x: 420 }}
        pagination={{ pageSize: 10, hideOnSinglePage: false, showSizeChanger: false }}
        columns={[
          {
            title: '部门',
            key: 'name',
            width: 160,
            render: (_: unknown, row: DepartmentGrant) =>
              departments.find((value) => value.id === row.departmentId)?.name ?? row.departmentId,
          },
          {
            title: '范围',
            key: 'scope',
            width: 120,
            render: (_: unknown, row: DepartmentGrant) => (
              <>
                {!row.active && <Tag>已撤销</Tag>}
                {row.includeChildren ? '部门及下级' : '仅本部门'}
              </>
            ),
          },
          {
            title: <span className="table-action-heading">操作</span>,
            className: 'table-action-cell',
            key: 'action',
            width: 80,
            render: (_: unknown, row: DepartmentGrant) =>
              row.active ? (
                <Popconfirm
                  title="撤销部门资源授权？"
                  description="通过该部门获得的访问将失效；其他独立授权仍有效。"
                  okText="撤销"
                  cancelText="取消"
                  onConfirm={() => change({ ...row, sourceRevision: props.sourceRevision }, false)}
                >
                  <Button type="link" danger disabled={busy}>
                    撤销
                  </Button>
                </Popconfirm>
              ) : null,
          },
        ]}
      />
    </section>
  );
}
