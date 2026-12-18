/** 企业用户管理；参考OpenDevFlow的部门树与列表布局，保留当前创建、启停和角色分配能力，管理动作不自动获得资源内容。 */
import OperationNotice from './OperationNotice';
import DeleteAction from './DeleteAction';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Grid,
  Empty,
  Form,
  Input,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  TreeSelect,
  Tooltip,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import type { Department, Member, MemberDirectory, Session, Role } from '@c2k/contracts';
import {
  deleteMember,
  listMembers,
  listRoles,
  listDepartments,
  listMemberDirectory,
  createMember,
  bindEmployee,
  setMemberStatus,
  failureMessage,
} from './api';
import { useList } from './use-list';
import { departmentTree } from './DepartmentsPage';
import MemberRolesDrawer from './MemberRolesDrawer';
import SettingsDialog from './SettingsDialog';
import SettingsFilters from './SettingsFilters';
import ListToolbar from './ListToolbar';
/** 公开身份只控制界面展示，Java逐次校验动作资格。 */
interface Props {
  /** 当前服务端会话，不为空。 */
  session: Session;
}
/** 新成员输入；初始密码只存在于本次表单及请求中。 */
interface MemberInput {
  /** 本次必选主部门UUID，不能空。 */
  departmentId: string;
  /** 本次初始角色，至少一项。 */
  roleIds: string[];
  /** 3到64位小写登录名，不允许空。 */
  username: string;
  /** 1到80字符的显示名称，不允许空。 */
  displayName: string;
  /** 16到72个非空格ASCII字符。 */
  password?: string;
}
/** @param props 当前公开身份 @returns 部门筛选、成员列表及受权限控制的操作，部门读取失败不冒充未分配 */
export default function MembersPage(props: Props) {
  const { session } = props;
  const wide = Grid.useBreakpoint().md ?? false;
  const [enterprise, setEnterprise] = useState(false);
  const [binding, setBinding] = useState<Member | null>(null);
  const [uid, setUid] = useState('');
  const [confirmedUid, setConfirmedUid] = useState('');
  const [bindError, setBindError] = useState('');
  const manage = session.permissions.includes('member.create');
  const assign = session.permissions.includes('role.assign');
  const readDepartments = session.permissions.includes('department.read');
  const canCreate =
    manage && assign && readDepartments && session.permissions.includes('department.assign');
  const [choiceDepartments, setChoiceDepartments] = useState<Department[]>([]);
  const [roles, setRoles] = useState<Role[]>([]),
    [choicesLoading, setChoicesLoading] = useState(false),
    [choicesError, setChoicesError] = useState(''),
    [choiceAttempt, setChoiceAttempt] = useState(0);
  const [roleMember, setRoleMember] = useState<Member | null>(null);
  const roleTrigger = useRef<HTMLElement | null>(null);
  const { items, loading, error, reload } = useList(listMembers);
  const [departments, setDepartments] = useState<Department[]>([]),
    [directory, setDirectory] = useState<MemberDirectory[]>([]);
  const [orgLoading, setOrgLoading] = useState(readDepartments),
    [orgError, setOrgError] = useState(''),
    [attempt, setAttempt] = useState(0);
  const [department, setDepartment] = useState('all');
  const [nameQuery, setNameQuery] = useState('');
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState<string>(),
    [filter, setFilter] = useState({ query: '', name: '', status: '' });
  const [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(10);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [mutationError, setMutationError] = useState(''),
    [rowBusy, setRowBusy] = useState('');
  const [form] = Form.useForm<MemberInput>();
  const saving = useRef(false);
  // 批量读取避免每成员一个请求；失败清除旧关联，不将网络或撤权错误解释成“未分配”。
  useEffect(() => {
    let active = true;
    setDepartments([]);
    setDirectory([]);
    setOrgError('');
    setDepartment('all');
    if (!readDepartments) {
      setOrgLoading(false);
      return;
    }
    setOrgLoading(true);
    Promise.all([listDepartments(), listMemberDirectory()])
      .then(([rows, links]) => {
        if (active) {
          setDepartments(rows);
          setDirectory(links);
        }
      })
      .catch((reason) => {
        if (active) setOrgError(failureMessage(reason));
      })
      .finally(() => {
        if (active) setOrgLoading(false);
      });
    return () => {
      active = false;
    };
  }, [readDepartments, attempt]);
  // 每次打开重新读取可选角色；失败不复用旧选项，后端在企业锁内最终核验归属与授权。
  useEffect(() => {
    let active = true;
    setRoles([]);
    setChoiceDepartments([]);
    setChoicesError('');
    if (!open || !canCreate) return;
    setChoicesLoading(true);
    Promise.all([listRoles(), listDepartments()])
      .then(([rows, options]) => {
        if (active) {
          setRoles(rows);
          setChoiceDepartments(options);
        }
      })
      .catch((reason) => {
        if (active) setChoicesError(failureMessage(reason));
      })
      .finally(() => {
        if (active) setChoicesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, canCreate, choiceAttempt]);
  /** @returns 重新读取成员及部门关联，不保留可能失效的部门结果 */
  function refresh(): void {
    void reload();
    setAttempt((value) => value + 1);
  }
  /** @returns 原子应用当前筛选草稿并回到第一页，部门选择保持独立 */
  function search(): void {
    setFilter({ query: query.trim(), name: nameQuery.trim(), status: status ?? '' });
    setPage(1);
  }
  /** @returns 清空名称、状态和部门选择，恢复全部成员 */
  function reset(): void {
    setQuery('');
    setNameQuery('');
    setStatus(undefined);
    setFilter({ query: '', name: '', status: '' });
    setDepartment('all');
    setPage(1);
  }
  /** @param values 校验后的成员表单 @returns 创建成功后清空密码并刷新；失败清空密码且保留其他输入 */
  async function submit(values: MemberInput): Promise<void> {
    if (
      saving.current ||
      !canCreate ||
      choicesLoading ||
      choicesError ||
      !availableDepartments.length ||
      !roles.length
    )
      return;
    saving.current = true;
    setBusy(true);
    setMutationError('');
    try {
      await createMember(
        enterprise
          ? {
              username: values.username,
              departmentId: values.departmentId,
              roleIds: values.roleIds,
              displayName: values.displayName,
              ldapUid: values.username,
            }
          : values,
      );
      form.resetFields();
      setOpen(false);
      refresh();
    } catch (reason) {
      setMutationError(failureMessage(reason));
      form.setFieldValue('password', '');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  /** @param member 当前企业普通成员 @returns 修改启停并重读列表；管理员基础身份不能由此入口停用 */
  async function toggle(member: Member): Promise<void> {
    if (saving.current) return;
    saving.current = true;
    setRowBusy(member.id);
    setMutationError('');
    try {
      await setMemberStatus(member.id, !member.enabled);
      await reload();
    } catch (reason) {
      setMutationError(failureMessage(reason));
    } finally {
      saving.current = false;
      setRowBusy('');
    }
  }
  const visible = items.filter((member) => {
    const departmentId = directory.find((link) => link.memberId === member.id)?.departmentId;
    return (
      (member.ldapUid || member.username).toLowerCase().includes(filter.query.toLowerCase()) &&
      member.displayName.toLowerCase().includes(filter.name.toLowerCase()) &&
      (!filter.status || String(member.enabled) === filter.status) &&
      (department === 'all' || departmentId === department)
    );
  });
  const availableDepartments = choiceDepartments.filter((row) => {
    let current: Department | undefined = row;
    while (current) {
      if (!current.enabled) return false;
      current = choiceDepartments.find((parent) => parent.id === current?.parentId);
    }
    return true;
  });
  const tableLoading = loading || orgLoading;
  return (
    <section className="settings-page">
      <header className="page-heading">
        <h1>成员管理</h1>
      </header>
      <SettingsFilters onSearch={search} onReset={reset} loading={tableLoading}>
        <Form.Item label="登录名">
          <Input
            aria-label="登录名"
            prefix={<SearchOutlined aria-hidden />}
            placeholder="输入登录名"
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Form.Item>
        <Form.Item label="姓名">
          <Input
            aria-label="姓名"
            placeholder="输入姓名"
            allowClear
            value={nameQuery}
            onChange={(event) => setNameQuery(event.target.value)}
          />
        </Form.Item>
        <Form.Item label="状态">
          <Select
            aria-label="成员状态"
            placeholder="全部状态"
            allowClear
            value={status}
            onChange={setStatus}
            options={[
              { value: 'true', label: '启用' },
              { value: 'false', label: '停用' },
            ]}
          />
        </Form.Item>
        {readDepartments && (
          <Form.Item label="所属部门">
            <TreeSelect
              aria-label="成员部门"
              showSearch
              treeDefaultExpandAll
              treeNodeFilterProp="title"
              value={department}
              onChange={(value: string) => {
                setDepartment(value);
                setPage(1);
              }}
              disabled={orgLoading || !!orgError}
              treeData={[
                { value: 'all', title: '全部成员' },
                { value: '', title: '未分配部门' },
                ...departmentTree(departments),
              ]}
            />
          </Form.Item>
        )}
      </SettingsFilters>

      {!open && mutationError && (
        <OperationNotice
          type="error"
          role="alert"
          showIcon
          message={mutationError}
          className="form-alert"
        />
      )}
      {error && (
        <OperationNotice
          type="error"
          role="alert"
          message={error}
          action={<Button onClick={refresh}>重试</Button>}
          className="form-alert"
        />
      )}
      {orgError && (
        <Alert
          type="error"
          role="alert"
          message={`部门信息加载失败：${orgError}`}
          action={<Button onClick={refresh}>重新加载</Button>}
          className="form-alert"
        />
      )}
      <div className="data-surface">
        <ListToolbar
          title="成员列表"
          loading={tableLoading}
          actions={
            <>
              <Button
                aria-label="刷新成员"
                icon={<ReloadOutlined aria-hidden />}
                loading={tableLoading}
                onClick={refresh}
              >
                刷新
              </Button>
              {manage && (
                <Tooltip title={canCreate ? undefined : '需要角色分配、部门读取与部门分配权限'}>
                  <span>
                    <Button
                      disabled={!canCreate}
                      type="primary"
                      icon={<PlusOutlined aria-hidden />}
                      onClick={() => {
                        setMutationError('');
                        form.resetFields();
                        setEnterprise(session.role === 'ADMIN');
                        setOpen(true);
                      }}
                    >
                      添加成员
                    </Button>
                  </span>
                </Tooltip>
              )}
            </>
          }
        />
        <Table<Member>
          rowKey="id"
          dataSource={error || orgError || tableLoading ? [] : visible}
          loading={tableLoading}
          pagination={{
            current: Math.min(page, Math.max(1, Math.ceil(visible.length / pageSize))),
            pageSize,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (total) => `共 ${total} 位成员`,
            onChange: (next, size) => {
              setPage(size !== pageSize ? 1 : next);
              setPageSize(size);
            },
          }}
          scroll={{ x: 910 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={error || orgError ? '列表加载失败' : '暂无匹配成员'}
              />
            ),
          }}
          columns={[
            {
              title: '登录名',
              width: 180,
              ellipsis: true,
              render: (_, row) =>
                row.ldapUid ? (
                  <Space>
                    <Tag color="blue">LDAP</Tag>
                    {row.ldapUid}
                  </Space>
                ) : (
                  row.username
                ),
            },
            { title: '姓名', dataIndex: 'displayName', width: 160, ellipsis: true },
            ...(readDepartments
              ? [
                  {
                    title: '所属部门',
                    key: 'department',
                    width: 160,
                    ellipsis: true,
                    render: (_: unknown, member: Member) =>
                      departments.find(
                        (row) =>
                          row.id ===
                          directory.find((link) => link.memberId === member.id)?.departmentId,
                      )?.name ?? '未分配',
                  },
                ]
              : []),
            {
              title: '基础身份',
              dataIndex: 'role',
              width: 110,
              render: (role: string) => <Tag>{role === 'ADMIN' ? '管理员' : '成员'}</Tag>,
            },
            {
              title: '状态',
              dataIndex: 'enabled',
              width: 100,
              render: (enabled: boolean) => (
                <Tag color={enabled ? 'success' : 'default'}>{enabled ? '已启用' : '已停用'}</Tag>
              ),
            },
            {
              title: <span className="table-action-heading">操作</span>,
              className: 'table-action-cell',
              key: 'actions',
              width: session.role === 'ADMIN' ? 310 : 220,
              fixed: wide ? 'right' : false,
              render: (_, member) =>
                member.role === 'ADMIN' ? (
                  <span className="cell-secondary">受保护</span>
                ) : (
                  <Space size={0}>
                    {session.role === 'ADMIN' &&
                      session.permissions.includes('member.status') &&
                      member.enabled &&
                      !member.ldapUid && (
                        <Button
                          type="link"
                          disabled={!!rowBusy}
                          onClick={() => {
                            setUid('');
                            setConfirmedUid('');
                            setBindError('');
                            setBinding(member);
                          }}
                        >
                          绑定工号
                        </Button>
                      )}
                    {assign && (
                      <Button
                        type="link"
                        disabled={!!rowBusy}
                        onClick={(event) => {
                          roleTrigger.current = event.currentTarget;
                          setRoleMember(member);
                        }}
                      >
                        分配角色
                      </Button>
                    )}
                    {session.permissions.includes('member.status') && (
                      <Popconfirm
                        title={member.enabled ? '停用此成员？' : '启用此成员？'}
                        description={
                          member.enabled ? '停用后，该成员的现有会话也无法继续访问。' : undefined
                        }
                        onConfirm={() => toggle(member)}
                        okText="确认"
                        cancelText="取消"
                      >
                        <Button
                          type="link"
                          disabled={!!rowBusy}
                          danger={member.enabled}
                          loading={rowBusy === member.id}
                        >
                          {member.enabled ? '停用' : '启用'}
                        </Button>
                      </Popconfirm>
                    )}
                    <DeleteAction
                      allowed={
                        session.permissions.includes('member.delete') && member.id !== session.id
                      }
                      name={member.displayName}
                      disabled={!!rowBusy}
                      description="删除后不能恢复，登录和设备身份立即失效；在途任务、待审核须先处理，历史记录保留。"
                      onDelete={() => deleteMember(member.id)}
                      onDeleted={refresh}
                      onError={setMutationError}
                    />
                  </Space>
                ),
            },
          ]}
        />
      </div>
      <MemberRolesDrawer
        member={roleMember}
        onClose={() => {
          setRoleMember(null);
          requestAnimationFrame(() => roleTrigger.current?.focus());
        }}
      />
      <SettingsDialog
        title="绑定企业工号"
        open={!!binding}
        busy={busy}
        saveDisabled={!/^[0-9]{3,32}$/.test(uid) || uid !== confirmedUid}
        saveText="确认绑定"
        onClose={() => setBinding(null)}
        onSave={async () => {
          if (!binding || busy || uid !== confirmedUid) return;
          setBindError('');
          setBusy(true);
          try {
            await bindEmployee(binding.id, uid);
            setBinding(null);
            refresh();
          } catch (reason) {
            setBindError(failureMessage(reason));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Form layout="vertical">
          <Form.Item label="企业工号" htmlFor="enterprise-uid" required>
            <Input
              id="enterprise-uid"
              inputMode="numeric"
              maxLength={32}
              value={uid}
              onChange={(e) => {
                setUid(e.target.value);
                setConfirmedUid('');
                setBindError('');
              }}
            />
          </Form.Item>
          <Form.Item
            label="再次输入工号"
            htmlFor="confirm-uid"
            required
            validateStatus={confirmedUid && confirmedUid !== uid ? 'error' : ''}
            help={confirmedUid && confirmedUid !== uid ? '两次工号不一致' : null}
          >
            <Input
              id="confirm-uid"
              inputMode="numeric"
              maxLength={32}
              value={confirmedUid}
              onChange={(e) => setConfirmedUid(e.target.value)}
            />
          </Form.Item>
          {bindError && <Alert type="error" message={bindError} showIcon />}
        </Form>
        <Alert
          type="warning"
          showIcon
          message={`请核对 ${binding?.displayName}（${binding?.username}）的工号。绑定后原密码和浏览器会话失效，仅可使用该工号登录，不能自行换绑。`}
        />
      </SettingsDialog>
      <SettingsDialog
        title="添加成员"
        open={open}
        busy={busy}
        saveDisabled={
          !canCreate ||
          choicesLoading ||
          !!choicesError ||
          !availableDepartments.length ||
          !roles.length
        }
        isDirty={() => form.isFieldsTouched()}
        onSave={() => form.submit()}
        saveText="创建成员"
        onClose={() => {
          form.resetFields();
          setOpen(false);
        }}
      >
        {mutationError && (
          <OperationNotice
            role="alert"
            type="error"
            showIcon
            message={mutationError}
            className="form-alert"
          />
        )}
        {choicesError && (
          <Alert
            type="error"
            showIcon
            message={choicesError}
            action={
              <Button onClick={() => setChoiceAttempt((value) => value + 1)}>重新加载选项</Button>
            }
          />
        )}
        {!choicesLoading && !choicesError && !availableDepartments.length && (
          <Alert type="warning" showIcon message="暂无可用部门，请先在部门管理中创建或启用部门" />
        )}
        {!choicesLoading && !choicesError && !roles.length && (
          <Alert type="warning" showIcon message="暂无可用角色，请先在角色管理中创建角色" />
        )}
        <Form form={form} layout="vertical" onFinish={submit} disabled={busy}>
          {session.role === 'ADMIN' && (
            <Form.Item label="登录方式">
              <Select
                aria-label="登录方式"
                value={enterprise ? 'ldap' : 'local'}
                options={[
                  { value: 'ldap', label: '企业 LDAP' },
                  { value: 'local', label: '本地账号' },
                ]}
                onChange={(v) => {
                  setEnterprise(v === 'ldap');
                  form.resetFields(['username', 'password']);
                }}
              />
            </Form.Item>
          )}
          <div className="settings-form-grid">
            <Form.Item
              name="username"
              label={enterprise ? '企业工号' : '登录名'}
              rules={[
                {
                  required: true,
                  pattern: enterprise ? /^[0-9]{3,32}$/ : /^[a-z0-9][a-z0-9._-]{2,63}$/,
                  message: enterprise
                    ? '请输入3到32位数字工号'
                    : '使用3到64位小写字母、数字、点、下划线或横线',
                },
              ]}
            >
              <Input maxLength={64} autoComplete="off" autoFocus />
            </Form.Item>
            <Form.Item
              name="displayName"
              label="显示名称"
              rules={[
                { required: true, whitespace: true, max: 80, message: '请输入1到80字符的名称' },
              ]}
            >
              <Input maxLength={80} />
            </Form.Item>
          </div>
          <Form.Item
            name="departmentId"
            label="所属部门"
            rules={[{ required: true, message: '请选择所属部门' }]}
          >
            <TreeSelect
              aria-label="所属部门"
              showSearch
              treeDefaultExpandAll
              treeNodeFilterProp="title"
              placeholder="请选择部门"
              loading={choicesLoading}
              treeData={departmentTree(availableDepartments)}
            />
          </Form.Item>
          <Form.Item
            name="roleIds"
            label="角色"
            rules={[{ required: true, type: 'array', min: 1, message: '请选择至少一个角色' }]}
          >
            <Select
              aria-label="初始角色"
              showSearch
              mode="multiple"
              optionFilterProp="label"
              placeholder="请选择角色"
              loading={choicesLoading}
              options={roles.map((role) => ({ value: role.id, label: role.name }))}
            />
          </Form.Item>
          {!enterprise && (
            <Form.Item
              preserve={false}
              name="password"
              label="初始密码"
              rules={[
                {
                  required: true,
                  pattern: /^[\x21-\x7e]{16,72}$/,
                  message: '使用16到72个非空格ASCII字符',
                },
              ]}
            >
              <Input.Password maxLength={72} autoComplete="new-password" />
            </Form.Item>
          )}
        </Form>
      </SettingsDialog>
    </section>
  );
}
