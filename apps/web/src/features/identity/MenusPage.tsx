/** 受控菜单管理；当前导航与全部注册项共用服务端配置，目录和页面都只能调整显示属性。 */
import '../../settings-detail.css';
import OperationNotice from '../../shared/ui/OperationNotice';
import { DownOutlined, ReloadOutlined, UpOutlined } from '@ant-design/icons';
import type { MenuGroupSetting, MenuSetting, Session } from '@c2k/contracts';
import { Button, Form, Grid, Input, InputNumber, Modal, Select, Switch, Table, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { failureMessage, listMenuGroups, listMenus, saveMenu, saveMenuGroup } from '../../api';
import ListToolbar from '../../shared/ui/ListToolbar';
import SettingsDialog from '../../app/SettingsDialog';
import SettingsFilters from '../../shared/ui/SettingsFilters';

/** 当前公开身份只控制操作展示。 */
interface Props {
  /** 服务端有效会话。 */
  session: Session;
}

/** 表格中的目录或页面；两类配置独立保留乐观版本。 */
interface MenuRow {
  /** 目录键或页面路径，表格唯一键。 */
  key: string;
  /** 当前行类型。 */
  kind: 'directory' | 'menu';
  /** 页面配置；目录为空。 */
  setting: MenuSetting | null;
  /** 目录配置；页面为空。 */
  groupSetting: MenuGroupSetting | null;
  /** 原生树形表的直接子菜单。 */
  children?: MenuRow[];
  /** 目录或页面显示名称。 */
  title: string;
}

/** 目录显示配置表单。 */
interface GroupFields {
  /** 目录显示名称。 */
  title: string;
  /** 目录排序。 */
  sortOrder: number;
  /** 目录是否显示。 */
  visible: boolean;
}

/** @param props 当前身份 @returns 与实际导航同源的受控目录和菜单树 */
export default function MenusPage(props: Props) {
  const { session } = props;
  const wide = Grid.useBreakpoint().md ?? false;
  const [rows, setRows] = useState<MenuSetting[]>([]),
    [groups, setGroups] = useState<MenuGroupSetting[]>([]);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, refresh] = useState(0);
  const [editing, setEditing] = useState<MenuSetting | null>(null),
    [editingGroup, setEditingGroup] = useState<MenuGroupSetting | null>(null);
  const [busy, setBusy] = useState(false),
    [drawerError, setDrawerError] = useState(''),
    [form] = Form.useForm<MenuSetting>(),
    [groupForm] = Form.useForm<GroupFields>();
  const [routeQuery, setRouteQuery] = useState('');
  const [permissionQuery, setPermissionQuery] = useState('');
  const [appliedFields, setAppliedFields] = useState({ route: '', permission: '' });
  const [query, setQuery] = useState(''),
    [keyword, setKeyword] = useState(''),
    [visibility, setVisibility] = useState<string>(),
    [appliedVisibility, setAppliedVisibility] = useState<string>();
  const [scope, setScope] = useState<'effective' | 'all'>('effective'),
    [appliedScope, setAppliedScope] = useState<'effective' | 'all'>('effective');
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const confirming = useRef(false),
    saving = useRef(false),
    [modal, context] = Modal.useModal();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setRows([]);
    setGroups([]);
    setError('');
    Promise.all([listMenus(), listMenuGroups()])
      .then(([items, directories]) => {
        if (active) {
          setRows(items);
          setGroups(directories);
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
  }, [revision]);

  const effectivePaths = new Set(
    session.navigation.filter((item) => item.visible).map((item) => item.path),
  );
  const sourceRows =
    appliedScope === 'effective' ? rows.filter((row) => effectivePaths.has(row.path)) : rows;
  const normalizedKeyword = keyword.toLowerCase();
  const tree: MenuRow[] = groups.flatMap((group) => {
    const groupMatches = group.title.toLowerCase().includes(normalizedKeyword);
    const children = sourceRows
      .filter(
        (row) =>
          row.group === group.group &&
          (groupMatches || row.title.toLowerCase().includes(normalizedKeyword)) &&
          row.path.toLowerCase().includes(appliedFields.route.toLowerCase()) &&
          row.permission.toLowerCase().includes(appliedFields.permission.toLowerCase()) &&
          (!appliedVisibility || String(row.visible) === appliedVisibility),
      )
      .sort(
        (left, right) => left.sortOrder - right.sortOrder || left.path.localeCompare(right.path),
      )
      .map((setting) => ({
        key: setting.path,
        kind: 'menu' as const,
        setting,
        groupSetting: null,
        title: setting.title,
      }));
    if (!children.length) return [];
    return [
      {
        key: `group:${group.group}`,
        kind: 'directory' as const,
        setting: null,
        groupSetting: group,
        title: group.title,
        children,
      },
    ];
  });

  /** @returns 关闭页面菜单配置；有改动时明确确认。 */
  function close(): void {
    if (saving.current || confirming.current) return;
    if (form.isFieldsTouched()) {
      confirming.current = true;
      modal.confirm({
        title: '放弃菜单修改？',
        content: '未保存的显示配置将丢失。',
        okText: '放弃',
        cancelText: '继续编辑',
        onOk: () => setEditing(null),
        afterClose: () => {
          confirming.current = false;
        },
      });
    } else setEditing(null);
  }
  /** @returns 关闭目录配置；有改动时明确确认。 */
  function closeGroup(): void {
    if (saving.current || confirming.current) return;
    if (groupForm.isFieldsTouched()) {
      confirming.current = true;
      modal.confirm({
        title: '放弃目录修改？',
        content: '未保存的目录配置将丢失。',
        okText: '放弃',
        cancelText: '继续编辑',
        onOk: () => setEditingGroup(null),
        afterClose: () => {
          confirming.current = false;
        },
      });
    } else setEditingGroup(null);
  }
  /** @returns 保存后刷新页面配置与当前导航。 */
  function saved(): void {
    setEditing(null);
    setEditingGroup(null);
    refresh((value) => value + 1);
    window.dispatchEvent(new Event('c2k-permissions-changed'));
  }
  /**
   * @param value 页面显示配置
   * @returns 保存成功或保留失败输入
   */
  async function submit(value: MenuSetting): Promise<void> {
    if (!editing || saving.current) return;
    saving.current = true;
    setBusy(true);
    setDrawerError('');
    try {
      await saveMenu({ ...editing, ...value });
      saved();
    } catch (reason) {
      setDrawerError(failureMessage(reason));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  /**
   * @param value 目录显示配置
   * @returns 保存成功或保留失败输入
   */
  async function submitGroup(value: GroupFields): Promise<void> {
    if (!editingGroup || saving.current) return;
    saving.current = true;
    setBusy(true);
    setDrawerError('');
    try {
      await saveMenuGroup({ ...editingGroup, ...value });
      saved();
    } catch (reason) {
      setDrawerError(failureMessage(reason));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="settings-page">
      {context}
      <header className="page-heading">
        <h1>菜单管理</h1>
      </header>
      <SettingsFilters
        loading={loading}
        onSearch={() => {
          setKeyword(query.trim());
          setAppliedFields({ route: routeQuery.trim(), permission: permissionQuery.trim() });
          setAppliedVisibility(visibility);
          setAppliedScope(scope);
          setExpandedKeys(groups.map((group) => `group:${group.group}`));
        }}
        onReset={() => {
          setQuery('');
          setRouteQuery('');
          setPermissionQuery('');
          setAppliedFields({ route: '', permission: '' });
          setKeyword('');
          setVisibility(undefined);
          setAppliedVisibility(undefined);
          setScope('effective');
          setAppliedScope('effective');
          setExpandedKeys([]);
        }}
      >
        <Form.Item label="菜单名称">
          <Input
            aria-label="菜单名称"
            placeholder="输入菜单或目录名称"
            value={query}
            allowClear
            onChange={(event) => setQuery(event.target.value)}
          />
        </Form.Item>
        <Form.Item label="路由地址">
          <Input
            aria-label="路由地址"
            placeholder="输入路由地址"
            allowClear
            value={routeQuery}
            onChange={(event) => setRouteQuery(event.target.value)}
          />
        </Form.Item>
        <Form.Item label="权限标识">
          <Input
            aria-label="权限标识"
            placeholder="输入权限标识"
            allowClear
            value={permissionQuery}
            onChange={(event) => setPermissionQuery(event.target.value)}
          />
        </Form.Item>
        <Form.Item label="可见性">
          <Select
            aria-label="菜单可见性"
            placeholder="全部状态"
            value={visibility}
            allowClear
            onChange={setVisibility}
            options={[
              { value: 'true', label: '显示' },
              { value: 'false', label: '隐藏' },
            ]}
          />
        </Form.Item>
        <Form.Item label="配置范围">
          <Select
            aria-label="菜单配置范围"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'effective', label: '当前导航' },
              { value: 'all', label: '全部注册项' },
            ]}
          />
        </Form.Item>
      </SettingsFilters>

      {error && (
        <OperationNotice
          role="alert"
          type="error"
          message={error}
          action={<Button onClick={() => refresh((value) => value + 1)}>重新加载</Button>}
        />
      )}
      <div className="data-surface">
        <ListToolbar
          title="导航结构"
          loading={loading}
          actions={
            <>
              <Button
                icon={<ReloadOutlined aria-hidden />}
                loading={loading}
                onClick={() => refresh((value) => value + 1)}
              >
                刷新
              </Button>
              <Button
                icon={
                  expandedKeys.length ? <UpOutlined aria-hidden /> : <DownOutlined aria-hidden />
                }
                disabled={loading || !tree.length}
                onClick={() =>
                  setExpandedKeys(
                    expandedKeys.length ? [] : groups.map((group) => `group:${group.group}`),
                  )
                }
              >
                {expandedKeys.length ? '折叠' : '展开'}
              </Button>
            </>
          }
        />
        <Table<MenuRow>
          className="settings-detail-table"
          size="middle"
          rowKey="key"
          loading={loading}
          dataSource={tree}
          expandable={{
            expandedRowKeys: expandedKeys,
            onExpandedRowsChange: (keys) => setExpandedKeys([...keys]),
          }}
          scroll={{ x: 910 }}
          pagination={false}
          locale={{ emptyText: '没有符合条件的导航项' }}
          columns={[
            { title: '菜单名称', dataIndex: 'title', ellipsis: true },
            {
              title: '类型',
              key: 'type',
              width: 90,
              render: (_, row) => (
                <Tag color={row.kind === 'directory' ? 'blue' : 'default'}>
                  {row.kind === 'directory' ? '目录' : '菜单'}
                </Tag>
              ),
            },
            {
              title: '路由地址',
              key: 'path',
              width: 148,
              className: 'settings-code-cell',
              ellipsis: true,
              render: (_, row) => row.setting?.path ?? '—',
            },
            {
              title: '权限标识',
              key: 'permission',
              width: 202,
              className: 'settings-code-cell',
              ellipsis: true,
              render: (_, row) => row.setting?.permission ?? '—',
            },
            {
              title: '排序',
              key: 'order',
              width: 70,
              align: 'center',
              render: (_, row) => row.groupSetting?.sortOrder ?? row.setting?.sortOrder ?? '—',
            },
            {
              title: '可见',
              key: 'visible',
              width: 90,
              render: (_, row) => {
                const value = row.groupSetting?.visible ?? row.setting?.visible ?? false;
                return <Tag color={value ? 'success' : 'default'}>{value ? '显示' : '隐藏'}</Tag>;
              },
            },
            {
              title: <span className="table-action-heading">操作</span>,
              className: 'table-action-cell',
              key: 'action',
              width: 90,
              fixed: wide ? 'right' : false,
              render: (_, row) =>
                session.permissions.includes('menu.update') ? (
                  <Button
                    type="link"
                    onClick={() => {
                      setDrawerError('');
                      if (row.groupSetting) {
                        groupForm.resetFields();
                        groupForm.setFieldsValue(row.groupSetting);
                        setEditingGroup(row.groupSetting);
                      } else if (row.setting) {
                        form.resetFields();
                        form.setFieldsValue(row.setting);
                        setEditing(row.setting);
                      }
                    }}
                  >
                    配置
                  </Button>
                ) : null,
            },
          ]}
        />
      </div>

      <SettingsDialog
        title="配置菜单"
        open={editing !== null}
        width={620}
        busy={busy}
        onSave={() => form.submit()}
        saveText="保存配置"
        onClose={close}
      >
        {drawerError && (
          <OperationNotice role="alert" type="error" message={drawerError} className="form-alert" />
        )}
        <Form form={form} layout="vertical" disabled={busy} requiredMark={false} onFinish={submit}>
          <Form.Item name="group" label="上级目录" rules={[{ required: true }]}>
            <Select
              aria-label="菜单工作区"
              options={groups.map((group) => ({ value: group.group, label: group.title }))}
            />
          </Form.Item>
          <div className="settings-form-grid">
            <Form.Item
              name="title"
              label="菜单名称"
              rules={[{ required: true, whitespace: true, max: 40 }]}
            >
              <Input maxLength={40} autoFocus />
            </Form.Item>
            <Form.Item name="sortOrder" label="组内排序" rules={[{ required: true }]}>
              <InputNumber min={0} max={9999} />
            </Form.Item>
          </div>
          <Form.Item label="路由地址">
            <Input aria-label="路由地址" value={editing?.path} disabled />
          </Form.Item>
          <Form.Item label="权限标识">
            <Input aria-label="权限标识" value={editing?.permission} disabled />
          </Form.Item>
          <Form.Item
            name="visible"
            label="菜单可见"
            tooltip="隐藏只移除该页面导航入口，不撤销角色动作与对象授权。"
            valuePropName="checked"
          >
            <Switch aria-label="菜单可见" />
          </Form.Item>
        </Form>
      </SettingsDialog>

      <SettingsDialog
        title="配置目录"
        open={editingGroup !== null}
        width={520}
        busy={busy}
        onSave={() => groupForm.submit()}
        saveText="保存目录"
        onClose={closeGroup}
      >
        {drawerError && (
          <OperationNotice role="alert" type="error" message={drawerError} className="form-alert" />
        )}
        <Form
          form={groupForm}
          layout="vertical"
          disabled={busy}
          requiredMark={false}
          onFinish={submitGroup}
        >
          <Form.Item
            name="title"
            label="目录名称"
            rules={[{ required: true, whitespace: true, max: 40 }]}
          >
            <Input maxLength={40} autoFocus />
          </Form.Item>
          <Form.Item
            name="sortOrder"
            label="目录排序"
            tooltip="数值越小越靠前；同级相同数值时按固定目录标识排序。"
            rules={[{ required: true }]}
          >
            <InputNumber min={0} max={9999} />
          </Form.Item>
          <Form.Item
            name="visible"
            label="目录可见"
            tooltip="隐藏目录会隐藏其全部页面入口，但不会撤销页面动作、路由资格或资源授权。"
            valuePropName="checked"
          >
            <Switch aria-label="目录可见" />
          </Form.Item>
        </Form>
      </SettingsDialog>
    </section>
  );
}
