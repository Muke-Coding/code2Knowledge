/** 系统与仓库统一入口；系统列表进入关联仓库管理，系统授权覆盖关联仓库范围，角色继续控制分析动作。 */
import KnowledgeUpdatePolicy from '../knowledge/KnowledgeUpdatePolicy';
import KnowledgeAccess from '../knowledge/KnowledgeAccess';
import OperationNotice from '../../shared/ui/OperationNotice';
import DeleteAction from '../../shared/ui/DeleteAction';
import { useSearchParams } from 'react-router-dom';
import SystemWorkspace from './SystemWorkspace';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  Popconfirm,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tabs,
  Tooltip,
} from 'antd';
import SettingsDialog from '../../app/SettingsDialog';
import SettingsFilters from '../../shared/ui/SettingsFilters';
import ListToolbar from '../../shared/ui/ListToolbar';
import {
  PlusOutlined,
  ReloadOutlined,
  SafetyOutlined,
  InfoCircleOutlined,
} from '@ant-design/icons';
import type { RefSelectProps } from 'antd';
import type { Session, CatalogSystem, Member, Grant } from '@c2k/contracts';
import {
  deleteSystem,
  listSystems,
  getSystem,
  createSystem,
  updateSystem,
  listMembers,
  listGrants,
  setGrant,
  failureMessage,
  systemKnowledge,
} from '../../api';
import { useList } from '../../shared/hooks/use-list';
/** 当前页面身份，仅用于显示管理操作，服务端仍独立授权。 */
interface Props {
  /** 已认证公开会话，不为空。 */
  session: Session;
  /** 资源总览选择系统时使用；省略时沿用旧系统深链接。 */
  onSelectSystem?: (id: string) => void;
}
/** 目录登记表单，不允许客户端指定企业。 */
interface SystemInput {
  /** 系统名称，1到120字符。 */
  name: string;
  /** 描述，最多500字符，可空。 */
  description?: string;
}
/**
 * 展示系统目录及管理员维护入口。
 * @param props 已认证身份，不为空。
 * @returns 目录页面，不为空。
 */
export default function SystemDirectory(props: Props) {
  const [params, setParams] = useSearchParams();
  const activeSystem = params.get('system');
  const [knowledge, setKnowledge] = useState<import('@c2k/contracts').KnowledgeCollection | null>(
    null,
  );
  const canGrantKnowledge = props.session.permissions.includes('knowledge.grant');
  const admin = props.session.permissions.includes('catalog.grant');
  const { items, loading, error, reload } = useList(listSystems);
  const [query, setQuery] = useState(''),
    [keyword, setKeyword] = useState(''),
    [page, setPage] = useState(1);
  const filtered = items.filter((item) => item.name.toLowerCase().includes(keyword.toLowerCase()));
  const [saved, setSaved] = useState('');
  const [policy, setPolicy] = useState<CatalogSystem | null>(null);
  const canConfigure =
    props.session.permissions.includes('catalog.update') &&
    props.session.permissions.includes('catalog.read');
  const [editing, setEditing] = useState<CatalogSystem | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CatalogSystem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [grantBusy, setGrantBusy] = useState(false);
  const [knowledgeBusy, setKnowledgeBusy] = useState(false);
  const [grantNotice, setGrantNotice] = useState('');
  const detailGeneration = useRef(0);
  const grantControl = useRef<RefSelectProps>(null);
  const [form] = Form.useForm<SystemInput>();
  /**
   * 读取最新系统详情及授权，不复用列表缓存；关闭或更换系统后旧响应失效。
   * @returns 详情处理完成，无业务返回。
   */
  const loadDetail = useCallback(async (): Promise<void> => {
    if (!selected) return;
    const generation = ++detailGeneration.current;
    setDetailLoading(true);
    setDetailError('');
    setDetail(null);
    setGrants([]);
    setMembers([]);
    try {
      const [system, users, permissions] = await Promise.all([
        getSystem(selected),
        admin ? listMembers() : Promise.resolve([]),
        admin ? listGrants(selected) : Promise.resolve([]),
      ]);
      if (generation === detailGeneration.current) {
        setDetail(system);
        setMembers(users);
        setGrants(permissions);
      }
    } catch (reason) {
      if (generation === detailGeneration.current) setDetailError(failureMessage(reason));
    } finally {
      if (generation === detailGeneration.current) setDetailLoading(false);
    }
  }, [selected, admin]);
  useEffect(() => {
    let active = true;
    setKnowledge(null);
    if (selected && canGrantKnowledge)
      systemKnowledge(selected)
        .then((value) => {
          if (active) setKnowledge(value);
        })
        .catch((reason) => {
          if (active) setDetailError(failureMessage(reason));
        });
    return () => {
      active = false;
    };
  }, [selected, canGrantKnowledge]);
  // 选中对象或身份变化时清空详情；禁止前一系统授权响应污染后一系统。
  useEffect(() => {
    const pendingRequests = detailGeneration;
    setMemberIds([]);
    void loadDetail();
    return () => {
      pendingRequests.current++;
    };
  }, [loadDetail]);
  /**
   * 登记目录，不授予成员任何默认读取权。
   * @param values 校验后的名称及描述，不为空。
   * @returns 提交完成，无业务返回。
   */
  async function submit(values: SystemInput): Promise<void> {
    setBusy(true);
    setCreateError('');
    try {
      if (editing) await updateSystem(editing.id, values.name, values.description ?? '');
      else await createSystem(values.name, values.description ?? '');
      form.resetFields();
      setCreating(false);
      setSaved(editing ? '系统已更新' : '系统已登记');
      await reload();
    } catch (reason) {
      setCreateError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  /**
   * 幂等授予或撤销当前系统的系统资源权，成功后重读服务端授权列表。
   * @param target 同企业启用账号UUID列表，不为空。
   * @param granted 是否授予，不代表知识或代码证据读取权。
   * @returns 操作完成，无业务返回。
   */
  async function permission(target: string[], granted: boolean): Promise<void> {
    if (!selected || grantBusy || knowledgeBusy) return;
    setGrantBusy(true);
    setGrantNotice('');
    setDetailError('');
    let completed = 0;
    try {
      for (const member of target) {
        await setGrant(selected, member, granted);
        completed++;
      }
      setGrantNotice(granted ? '成员系统授权已保存' : '成员系统授权已撤销');
      setMemberIds([]);
      await loadDetail();
    } catch (reason) {
      setMemberIds([]);
      await loadDetail();
      setDetailError(
        completed
          ? `已授权 ${completed}/${target.length} 位成员，后续授权已停止：${failureMessage(reason)}`
          : failureMessage(reason),
      );
    } finally {
      setGrantBusy(false);
      // 撤销会移除当前焦点所在列表项；渲染完成后回到授权选择器，保持抽屉键盘/Escape链路。
      requestAnimationFrame(() => grantControl.current?.focus());
    }
  }
  return (
    <>
      {grantNotice && (
        <OperationNotice type="success" message={grantNotice} onClose={() => setGrantNotice('')} />
      )}
      <div hidden={!!activeSystem && !props.onSelectSystem}>
        {createError && !creating && (
          <OperationNotice className="form-alert" role="alert" type="error" message={createError} />
        )}
        {policy && canConfigure && (
          <KnowledgeUpdatePolicy
            key={policy.id}
            system={policy}
            canRun={[
              'device.read',
              'analysis.read',
              'source.analyze',
              'analysis.create',
              'knowledge.read',
              'knowledge.evidence.read',
            ].every((permission) => props.session.permissions.includes(permission))}
            onClose={(updated) => {
              setPolicy(null);
              if (updated) setSaved('知识更新策略已保存');
            }}
          />
        )}
        {saved && (
          <OperationNotice
            className="form-alert"
            type="success"
            message={saved}
            closable
            onClose={() => setSaved('')}
          />
        )}
        <header className="page-heading">
          <h1>系统目录</h1>
        </header>
        <SettingsFilters
          variant="workspace"
          loading={loading}
          onSearch={() => {
            setKeyword(query.trim());
            setPage(1);
          }}
          onReset={() => {
            setQuery('');
            setKeyword('');
            setPage(1);
          }}
        >
          <Form.Item label="系统名称">
            <Input
              aria-label="搜索系统"
              placeholder="输入系统名称"
              value={query}
              allowClear
              maxLength={120}
              onChange={(event) => setQuery(event.target.value)}
            />
          </Form.Item>
        </SettingsFilters>
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            action={<Button onClick={() => void reload()}>重试</Button>}
          />
        )}
        <div className="data-surface collection-surface">
          <ListToolbar
            title="系统列表"
            loading={loading}
            actions={
              <>
                <Button
                  aria-label="刷新系统"
                  loading={loading}
                  icon={<ReloadOutlined aria-hidden />}
                  onClick={() => void reload()}
                >
                  刷新
                </Button>
                {props.session.permissions.includes('catalog.create') && (
                  <Button
                    type="primary"
                    icon={<PlusOutlined aria-hidden />}
                    onClick={() => {
                      setCreateError('');
                      setEditing(null);
                      setCreating(true);
                    }}
                  >
                    登记系统
                  </Button>
                )}
              </>
            }
          />
          <Table<CatalogSystem>
            rowKey="id"
            dataSource={filtered}
            loading={loading}
            scroll={{ x: canConfigure ? 940 : 820 }}
            pagination={{
              current: page,
              pageSize: 20,
              total: filtered.length,
              showTotal: (total) => `共 ${total} 个系统`,
              hideOnSinglePage: false,
              showSizeChanger: false,
              onChange: setPage,
            }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    error
                      ? '列表加载失败'
                      : keyword
                        ? '暂无匹配系统'
                        : admin
                          ? '尚未登记系统'
                          : '暂无可访问的系统'
                  }
                />
              ),
            }}
            columns={[
              {
                title: '系统名称',
                dataIndex: 'name',
                width: '32%',
                ellipsis: true,
                render: (value: string, system: CatalogSystem) => (
                  <Button
                    className="system-link"
                    type="link"
                    onClick={() => {
                      if (props.onSelectSystem) {
                        props.onSelectSystem(system.id);
                        return;
                      }
                      const next = new URLSearchParams(params);
                      next.set('system', system.id);
                      setParams(next);
                    }}
                  >
                    {value}
                  </Button>
                ),
              },
              {
                title: '说明',
                dataIndex: 'description',
                ellipsis: true,
                render: (value: string) => value || '—',
              },
              {
                title: '状态',
                key: 'state',
                width: 100,
                render: () => <Tag color="success">已登记</Tag>,
              },
              {
                title: <span className="table-action-heading">操作</span>,
                className: 'table-action-cell',
                key: 'actions',
                width: canConfigure ? 410 : 332,
                fixed: 'right',
                render: (_: unknown, system: CatalogSystem) => (
                  <Space size={0}>
                    {props.session.permissions.includes('source.read') && (
                      <Button
                        type="link"
                        onClick={() => {
                          if (props.onSelectSystem) {
                            props.onSelectSystem(system.id);
                            return;
                          }
                          const next = new URLSearchParams(params);
                          next.set('system', system.id);
                          next.set('section', 'sources');
                          setParams(next);
                        }}
                      >
                        管理仓库
                      </Button>
                    )}
                    {props.session.permissions.includes('catalog.update') && (
                      <Button
                        type="link"
                        onClick={() => {
                          setCreateError('');
                          setEditing(system);
                          setCreating(true);
                        }}
                      >
                        编辑
                      </Button>
                    )}
                    {canConfigure && (
                      <Button type="link" onClick={() => setPolicy(system)}>
                        更新策略
                      </Button>
                    )}
                    {(admin || canGrantKnowledge) && (
                      <Button
                        type="link"
                        aria-label={`${system.name}系统授权`}
                        icon={<SafetyOutlined aria-hidden />}
                        onClick={() => setSelected(system.id)}
                      >
                        授权
                      </Button>
                    )}
                    <DeleteAction
                      allowed={props.session.permissions.includes('catalog.delete')}
                      name={system.name}
                      description="删除后移出目录，不能恢复；存在关联仓库时会拒绝。历史快照和审计保留。"
                      onDelete={() => deleteSystem(system.id)}
                      onDeleted={reload}
                      onError={setCreateError}
                    />
                  </Space>
                ),
              },
            ]}
          />
        </div>
      </div>
      {activeSystem && !props.onSelectSystem && (
        <SystemWorkspace key={activeSystem} session={props.session} systemId={activeSystem} />
      )}
      <SettingsDialog
        title={editing ? '编辑系统' : '登记系统'}
        open={creating}
        width={520}
        busy={busy}
        isDirty={() => form.isFieldsTouched()}
        onSave={() => form.submit()}
        saveText={editing ? '保存' : '创建系统'}
        onClose={() => {
          if (!busy) {
            form.resetFields();
            setCreating(false);
          }
        }}
      >
        {createError && (
          <OperationNotice
            type="error"
            role="alert"
            message={createError}
            showIcon
            className="form-alert"
          />
        )}
        <Form
          key={editing?.id ?? 'new'}
          initialValues={{ name: editing?.name ?? '', description: editing?.description ?? '' }}
          preserve={false}
          form={form}
          layout="vertical"
          onFinish={submit}
          disabled={busy}
          requiredMark={false}
        >
          <Form.Item
            name="name"
            label="系统名称"
            rules={[
              { required: true, whitespace: true, max: 120, message: '请输入1到120字符的系统名称' },
            ]}
          >
            <Input maxLength={120} autoFocus />
          </Form.Item>
          <Form.Item name="description" label="描述" rules={[{ max: 500 }]}>
            <Input.TextArea rows={4} maxLength={500} />
          </Form.Item>
        </Form>
      </SettingsDialog>
      <Drawer
        rootClassName="system-authorization"
        title={detail ? `${detail.name} · 系统授权` : '系统授权'}
        aria-label={detail?.name ?? '系统详情'}
        open={selected !== null}
        width={720}
        closable={!grantBusy && !knowledgeBusy}
        maskClosable={!grantBusy && !knowledgeBusy}
        keyboard={!grantBusy && !knowledgeBusy}
        onClose={() => {
          if (!grantBusy && !knowledgeBusy) setSelected(null);
        }}
        destroyOnHidden
      >
        {detailError &&
          (detail ? (
            <OperationNotice
              type="error"
              message={detailError}
              onClose={() => setDetailError('')}
            />
          ) : (
            <Alert
              role="alert"
              type="error"
              message={detailError}
              showIcon
              action={<Button onClick={() => void loadDetail()}>重试</Button>}
            />
          ))}
        {detailLoading ? (
          <div className="drawer-loading">
            <Spin />
          </div>
        ) : (
          detail && (
            <>
              {(admin || canGrantKnowledge) && (
                <Tabs
                  items={[
                    ...(admin
                      ? [
                          {
                            key: 'members',
                            disabled: grantBusy || knowledgeBusy,
                            label: '成员授权',
                            children: (
                              <section className="permission-section">
                                <Form
                                  layout="vertical"
                                  onFinish={() =>
                                    memberIds.length > 0 && permission(memberIds, true)
                                  }
                                >
                                  <Form.Item label="添加成员">
                                    <div className="grant-form">
                                      <Select
                                        ref={grantControl}
                                        aria-label="选择授权成员"
                                        placeholder="选择成员"
                                        showSearch
                                        optionFilterProp="label"
                                        mode="multiple"
                                        maxTagCount="responsive"
                                        value={memberIds}
                                        onChange={setMemberIds}
                                        disabled={grantBusy}
                                        options={members
                                          .filter(
                                            (member) =>
                                              member.enabled &&
                                              !grants.some((grant) => grant.memberId === member.id),
                                          )
                                          .map((member) => ({
                                            value: member.id,
                                            label: `${member.displayName} (${member.username})`,
                                          }))}
                                      />
                                      <Button
                                        htmlType="submit"
                                        type="primary"
                                        loading={grantBusy}
                                        disabled={!memberIds.length}
                                      >
                                        授权
                                      </Button>
                                    </div>
                                  </Form.Item>
                                </Form>
                                <Table<Grant>
                                  rowKey="memberId"
                                  size="small"
                                  dataSource={grants}
                                  pagination={{
                                    pageSize: 10,
                                    hideOnSinglePage: false,
                                    showSizeChanger: false,
                                  }}
                                  locale={{ emptyText: '尚未授权成员' }}
                                  columns={[
                                    { title: '成员', dataIndex: 'displayName', ellipsis: true },
                                    {
                                      title: '动作',
                                      dataIndex: 'action',
                                      width: 120,
                                      render: () => <Tag color="blue">系统资源</Tag>,
                                    },
                                    {
                                      title: <span className="table-action-heading">操作</span>,
                                      className: 'table-action-cell',
                                      key: 'actions',
                                      width: 90,
                                      render: (_: unknown, grant: Grant) => (
                                        <Popconfirm
                                          title="撤销系统资源权限？"
                                          description="该成员通过此项获得的系统及关联仓库权限将失效；其他独立授权仍有效。"
                                          okText="撤销"
                                          cancelText="取消"
                                          onConfirm={() => permission([grant.memberId], false)}
                                        >
                                          <Button type="link" danger disabled={grantBusy}>
                                            撤销
                                          </Button>
                                        </Popconfirm>
                                      ),
                                    },
                                  ]}
                                />
                              </section>
                            ),
                          },
                        ]
                      : []),
                    ...(canGrantKnowledge && knowledge
                      ? [
                          {
                            key: 'knowledge',
                            disabled: grantBusy || knowledgeBusy,
                            label: '知识与证据授权',
                            children: (
                              <KnowledgeAccess
                                key={knowledge.id}
                                collection={knowledge}
                                onBusyChange={setKnowledgeBusy}
                                embedded
                                onClose={() => {
                                  void systemKnowledge(detail.id)
                                    .then(setKnowledge)
                                    .catch((reason) => setDetailError(failureMessage(reason)));
                                }}
                              />
                            ),
                          },
                        ]
                      : []),
                  ]}
                  tabBarExtraContent={
                    <Tooltip title="授权覆盖系统及关联仓库；分析仍需角色动作权限。知识与证据在此分别授权。">
                      <Button type="text" icon={<InfoCircleOutlined />} aria-label="系统授权范围" />
                    </Tooltip>
                  }
                />
              )}
            </>
          )
        )}
      </Drawer>
    </>
  );
}
