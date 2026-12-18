/** 企业仓库登记与系统继承范围展示；仅处理定位元数据，不读取仓库、资料或启动逆向。 */
import OperationNotice from '../../shared/ui/OperationNotice';
import { InfoCircleOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { CatalogSystem, Session, Source, SourcePage } from '@c2k/contracts';
import {
  Alert,
  Button,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ApiFailure,
  checkSource,
  deleteSource,
  failureMessage,
  getSource,
  listSources,
  saveSource,
  setSourceStatus,
  sourceSystems,
  type SourceInput,
} from '../../api';
import DeleteAction from '../../shared/ui/DeleteAction';
import ListToolbar from '../../shared/ui/ListToolbar';
import SettingsDialog from '../../app/SettingsDialog';
import SettingsFilters from '../../shared/ui/SettingsFilters';
import SourceImport from './SourceImport';
/** 已认证身份用于操作可见性；服务端对每次请求重新鉴权。 */
interface Props {
  /** 当前企业公开会话，不包含任何凭证。 */
  session: Session;
  /** 可选可读系统UUID；只用于服务端关联筛选，不替代仓库授权。 */
  systemId?: string | undefined;
  /** 系统上下文的仓库表格标题；省略时使用仓库列表。 */
  listTitle?: string;
  /** 资源总览注入的系统筛选；不决定仓库权限。 */
  filterFields?: ReactNode;
  /** 资源总览的目录维护入口；省略时为兼容仓库页。 */
  toolbarActions?: ReactNode;
}
/** @param props 当前身份 @returns 仓库列表、配置表单与独立范围授权界面 */
export default function SourcesPage(props: Props) {
  const { session } = props;
  const manager = session.permissions.includes('source.read.all');
  const analyzer = session.permissions.includes('source.analyze');
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [keyword, setKeyword] = useState('');
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<SourcePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<Source | 'new' | null>(null);
  const [systems, setSystems] = useState<CatalogSystem[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const generation = useRef(0);
  const writeLock = useRef(false);
  const [form] = Form.useForm<SourceInput>();
  const [modal, modalContext] = Modal.useModal();
  const kind = Form.useWatch('kind', form);
  // 查询变化立即移除旧数据；卸载或切换后丢弃旧响应，授权失败不能留下可操作的旧行。
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setData(null);
    listSources(page, keyword, props.systemId ?? '')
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
  }, [page, keyword, version, props.systemId]);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  /** @returns 刷新服务端分页，不复用旧授权结果。 */
  function reload(): void {
    setVersion((value) => value + 1);
  }
  /** @returns 关闭无在途写入的弹窗并废弃在途读取。 */
  function close(): void {
    if (writeLock.current) return;
    if (editor && form.isFieldsTouched()) {
      modal.confirm({
        title: '放弃未保存的仓库修改？',
        content: '未保存的输入将丢失，已保存配置不受影响。',
        okText: '放弃修改',
        cancelText: '继续编辑',
        onOk: finishClose,
      });
      return;
    }
    finishClose();
  }
  /** @returns 已确认退出后清理表单与在途响应；不写入后端。 */
  function finishClose(): void {
    generation.current++;
    setEditor(null);
    form.resetFields();
  }
  /** @param value 新建标识或列表仓库 @returns 重新读取当前配置和系统绑定后打开编辑，不用旧列表覆盖新版本。 */
  async function edit(value: Source | 'new'): Promise<void> {
    const current = ++generation.current;
    setEditor(value);
    setDrawerError('');
    setDrawerLoading(true);
    setSystems([]);
    form.resetFields();
    try {
      const options = await sourceSystems();
      // 绑定读取前后检查单调递增版本，防止新revision与旧绑定拼接；保存仍由服务端校验版本。
      const latest = value === 'new' ? null : await getSource(value.id);
      const bindings = value === 'new' ? [] : await sourceSystems(value.id);
      if (latest && value !== 'new' && (await getSource(value.id)).revision !== latest.revision)
        throw new ApiFailure(409, '仓库读取期间已变化，请重新加载');
      if (current !== generation.current) return;
      setSystems(options);
      setEditor(latest ?? 'new');
      form.setFieldsValue(
        latest
          ? { ...latest, systemIds: bindings.map((item) => item.id) }
          : {
              name: '',
              kind: 'REPOSITORY',
              locator: '',
              branch: 'master',
              enabled: true,
              systemIds: props.systemId ? [props.systemId] : [],
            },
      );
      form.setFields(
        (['name', 'kind', 'locator', 'branch', 'enabled', 'systemIds'] as const).map((name) => ({
          name,
          touched: false,
        })),
      );
    } catch (reason) {
      if (current === generation.current) setDrawerError(failureMessage(reason));
    } finally {
      if (current === generation.current) setDrawerLoading(false);
    }
  }
  /** @param values 完整表单配置 @returns 保存完成；冲突保留输入，必须重新加载版本后再修改，不自动覆盖。 */
  async function submit(values: SourceInput): Promise<void> {
    if (!editor || writeLock.current) return;
    writeLock.current = true;
    setBusy(true);
    setDrawerError('');
    try {
      await saveSource(
        {
          ...values,
          branch: values.kind === 'DOCUMENT' ? '' : values.branch,
          ...(editor === 'new' ? {} : { revision: editor.revision }),
        },
        editor === 'new' ? undefined : editor.id,
      );
      writeLock.current = false;
      finishClose();
      setNotice('仓库配置已保存');
      reload();
    } catch (reason) {
      setDrawerError(failureMessage(reason));
    } finally {
      writeLock.current = false;
      setBusy(false);
    }
  }
  /** @param source 当前行 @returns 实时资格检查；不生成任务、不访问Git、不代表后续执行授权。 */
  async function check(source: Source): Promise<void> {
    if (checking) return;
    setChecking(source.id);
    setNotice('');
    setError('');
    try {
      await checkSource(source.id, source.revision);
      setNotice('你有权分析此仓库');
    } catch (reason) {
      setNotice(failureMessage(reason));
      reload();
    } finally {
      setChecking(null);
    }
  }
  /** @param source 当前列表仓库 @returns 仅启停接口，不以编辑权限替代；失败提示并等待人工刷新版本 */
  async function toggleStatus(source: Source): Promise<void> {
    if (writeLock.current) return;
    writeLock.current = true;
    try {
      await setSourceStatus(source.id, source.revision, !source.enabled);
      reload();
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      writeLock.current = false;
    }
  }
  return (
    <>
      {modalContext}
      <header className="page-heading">
        <h1>仓库管理</h1>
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
        {props.filterFields}
        <Form.Item label="仓库名称">
          <Input
            aria-label="搜索仓库"
            placeholder="请输入仓库名称"
            value={query}
            allowClear
            maxLength={80}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Form.Item>
      </SettingsFilters>
      {notice && (
        <OperationNotice
          className="form-alert"
          message={notice}
          type="info"
          closable
          onClose={() => setNotice('')}
        />
      )}
      {error && (
        <OperationNotice
          role="alert"
          type="error"
          message={error}
          action={<Button onClick={reload}>重试</Button>}
        />
      )}
      <div className="data-surface">
        <ListToolbar
          title={props.listTitle ?? '仓库列表'}
          loading={loading}
          actions={
            <>
              {props.toolbarActions}
              <Button
                aria-label="刷新仓库"
                icon={<ReloadOutlined aria-hidden />}
                loading={loading}
                onClick={reload}
              >
                刷新
              </Button>
              {session.permissions.includes('source.create') && (
                <SourceImport systemId={props.systemId} onImported={reload} />
              )}
              {session.permissions.includes('source.create') && (
                <Button
                  type="primary"
                  icon={<PlusOutlined aria-hidden />}
                  onClick={() => void edit('new')}
                >
                  新增仓库
                </Button>
              )}
            </>
          }
        />
        <Table<Source>
          rowKey="id"
          loading={loading}
          dataSource={data?.items ?? []}
          scroll={{ x: 820 }}
          pagination={{
            current: page,
            total: data?.total ?? 0,
            pageSize: 20,
            showTotal: (total) => `共 ${total} 个仓库`,
            showSizeChanger: false,
            hideOnSinglePage: false,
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
                      ? '暂无匹配仓库'
                      : manager
                        ? '尚未新增仓库'
                        : '暂无可分析的仓库'
                }
              />
            ),
          }}
          columns={[
            {
              title: '仓库',
              key: 'name',
              width: 300,
              ellipsis: true,
              render: (_: unknown, value: Source) => (
                <>
                  <div className="cell-title">{value.name}</div>
                  <Typography.Paragraph
                    className="cell-secondary source-locator"
                    tabIndex={0}
                    ellipsis={{
                      rows: 1,
                      tooltip: { title: value.locator, trigger: ['hover', 'focus'] },
                    }}
                  >
                    {value.locator}
                  </Typography.Paragraph>
                </>
              ),
            },
            {
              title: '类型 / 分支',
              key: 'kind',
              width: 150,
              render: (_: unknown, value: Source) => (
                <>
                  {value.kind === 'REPOSITORY' ? '代码仓库' : '运行时资料'}
                  <div className="cell-secondary">{value.branch || '—'}</div>
                </>
              ),
            },
            {
              title: '状态',
              key: 'status',
              width: 90,
              render: (_: unknown, value: Source) => (
                <Tag color={value.enabled ? 'success' : 'default'}>
                  {value.enabled ? '启用' : '停用'}
                </Tag>
              ),
            },
            {
              title: <span className="table-action-heading">操作</span>,
              className: 'table-action-cell',
              key: 'actions',
              width: 280,
              render: (_: unknown, value: Source) => (
                <Space size={0} wrap>
                  {session.permissions.includes('source.update') && (
                    <Button type="link" onClick={() => void edit(value)}>
                      编辑
                    </Button>
                  )}
                  {session.permissions.includes('source.status') && (
                    <Popconfirm
                      title={value.enabled ? '停用仓库？' : '启用仓库？'}
                      description="变更会使旧执行快照失效，后续任务使用最新仓库配置及系统授权。"
                      onConfirm={() => toggleStatus(value)}
                    >
                      <Button type="link" danger={value.enabled}>
                        {value.enabled ? '停用' : '启用'}
                      </Button>
                    </Popconfirm>
                  )}
                  {analyzer && value.canAnalyze && (
                    <Button
                      type="link"
                      loading={checking === value.id}
                      disabled={checking !== null}
                      onClick={() => void check(value)}
                    >
                      检查分析权限
                    </Button>
                  )}
                  <DeleteAction
                    allowed={session.permissions.includes('source.delete')}
                    name={value.name}
                    description="删除后仓库不可再选择或分析，不能恢复；在途任务会阻止删除。历史产物保留，不删除设备文件。"
                    onDelete={() => deleteSource(value.id, value.revision)}
                    onDeleted={reload}
                    onError={setError}
                  />
                </Space>
              ),
            },
          ]}
        />
      </div>
      <SettingsDialog
        busy={busy}
        onSave={() => form.submit()}
        saveText={editor === 'new' ? '新增仓库' : '保存仓库'}
        saveDisabled={drawerLoading || systems.length === 0}
        open={editor !== null}
        ariaLabel={editor === 'new' ? '新增仓库' : '编辑仓库'}
        title={editor === 'new' ? '新增仓库' : '编辑仓库'}
        width={640}
        onClose={close}
      >
        {drawerError && (
          <OperationNotice
            role="alert"
            type="error"
            message={drawerError}
            className="form-alert"
            action={
              <Button disabled={busy} onClick={() => editor && void edit(editor)}>
                重新加载
              </Button>
            }
          />
        )}
        {drawerLoading ? (
          <div className="drawer-loading">
            <Spin />
          </div>
        ) : (
          <Form
            form={form}
            layout="vertical"
            onFinish={submit}
            disabled={busy || systems.length === 0}
            requiredMark={false}
          >
            {systems.length === 0 && !drawerError && (
              <Alert type="warning" message="请先在系统目录登记所属系统" className="form-alert" />
            )}
            {editor !== 'new' && (
              <Alert
                type="warning"
                message="修改配置会使旧执行快照失效，后续分析按当前关联系统授权判断。"
                className="form-alert"
              />
            )}
            <Form.Item
              name="name"
              label="仓库名称"
              rules={[
                {
                  required: true,
                  whitespace: true,
                  max: 120,
                  message: '请输入1至120字符的仓库名称',
                },
              ]}
            >
              <Input maxLength={120} autoFocus />
            </Form.Item>
            <Form.Item name="kind" label="仓库类型" rules={[{ required: true }]}>
              <Radio.Group
                aria-label="仓库类型"
                disabled={busy || editor !== 'new'}
                options={[
                  { value: 'REPOSITORY', label: '代码仓库' },
                  { value: 'DOCUMENT', label: '运行时资料' },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="locator"
              label={kind === 'DOCUMENT' ? '资料相对路径' : '仓库地址'}
              tooltip={
                kind === 'DOCUMENT'
                  ? '运行时资料根目录下的相对路径；本次不上传正文，也不检查文件是否存在。'
                  : 'HTTPS 或 SSH Git 地址，不允许内嵌密码或令牌；凭证仅在运行时配置。'
              }
              rules={[
                {
                  required: true,
                  whitespace: true,
                  max: 1000,
                  message: '请输入不含凭证的仓库定位',
                },
              ]}
            >
              <Input.TextArea rows={3} maxLength={1000} />
            </Form.Item>
            {kind !== 'DOCUMENT' && (
              <Form.Item
                name="branch"
                label="默认分支"
                tooltip="默认建议 master；可选择 main 或输入其他分支，不会强制切换仓库。"
                rules={[{ required: true, whitespace: true, max: 200, message: '请明确填写分支' }]}
              >
                <Input maxLength={200} list="source-branches" />
              </Form.Item>
            )}
            <datalist id="source-branches">
              <option value="master" />
              <option value="main" />
            </datalist>
            <Form.Item
              name="systemIds"
              label="关联系统"
              tooltip="可关联多个系统；拥有任一关联系统授权即可获得仓库范围，分析仍需角色动作。"
              rules={[{ required: true, type: 'array', min: 1, message: '至少选择一个系统' }]}
            >
              <Select
                aria-label="关联系统"
                disabled={
                  busy ||
                  (!!editor && editor !== 'new' && !session.permissions.includes('catalog.grant'))
                }
                mode="multiple"
                showSearch
                optionFilterProp="label"
                options={systems.map((item) => ({ value: item.id, label: item.name }))}
              />
            </Form.Item>
            <Form.Item
              name="enabled"
              label={
                <>
                  启用仓库{' '}
                  <Tooltip title="停用后拒绝新的分析资格检查；重新启用后按当前系统授权计算资格。">
                    <InfoCircleOutlined tabIndex={0} aria-label="仓库停用后果" />
                  </Tooltip>
                </>
              }
              valuePropName="checked"
            >
              <Switch
                disabled={editor !== 'new' && !session.permissions.includes('source.status')}
                aria-label="启用仓库"
              />
            </Form.Item>
          </Form>
        )}
      </SettingsDialog>
    </>
  );
}
