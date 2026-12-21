/** 私有设备接入与生命周期界面；只管理本人登记，删除不清理历史任务或宿主文件，在线状态不替代代码拉取权限、资料许可或模型连通验证。 */
import DeleteConfirm from '../../shared/ui/DeleteConfirm';
import OperationNotice from '../../shared/ui/OperationNotice';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Select,
  Segmented,
  Popconfirm,
  Space,
  Steps,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  PlusOutlined,
  ReloadOutlined,
  CopyOutlined,
  CheckOutlined,
  InfoCircleOutlined,
  DownloadOutlined,
  CodeOutlined,
  DesktopOutlined,
  CheckCircleOutlined,
} from '@ant-design/icons';
import type { Session, Device, Pairing } from '@c2k/contracts';
import {
  listDevices,
  createPairing,
  pairingStatus,
  revokeDevice,
  deleteDevice,
  failureMessage,
} from '../../api';
import { runtimeInstallAllowed } from '../../runtime-install';
import RuntimeBuild from './RuntimeBuild';
import DeviceAgents from './DeviceAgents';
import ContextInfo from '../../shared/ui/ContextInfo';
import SettingsFilters from '../../shared/ui/SettingsFilters';
import ListToolbar from '../../shared/ui/ListToolbar';
import { useList } from '../../shared/hooks/use-list';
/** 单条运行时维护命令；标签说明操作目的，命令保持单行以便完整复制。 */
interface DeviceCommandProps {
  /** 用户在终端执行的操作名称，不为空。 */
  label: string;
  /** 将原样写入剪贴板的命令，不为空且不包含批量换行。 */
  command: string;
}
/**
 * @param props 命令标签及原始命令，不包含任何凭证
 * @returns 单行省略展示、复制完整命令的维护行
 */
function DeviceCommand(props: DeviceCommandProps) {
  return (
    <div className="device-command">
      <span className="device-command-label">{props.label}</span>
      <Typography.Text
        className="device-command-line"
        copyable={{ text: props.command, tooltips: ['复制命令', '已复制'] }}
      >
        <code title={props.command}>{props.command}</code>
      </Typography.Text>
    </div>
  );
}
/** 设备接入状态中文映射，只显示服务端事实，不用本机计时伪造在线。 */
const stateLabels = { ONLINE: '在线', OFFLINE: '离线', REVOKED: '已失效' };
/** 页面身份参数，客户端仅控制展示。 */
interface PageProps {
  /** 当前登录会话，不为空。 */
  session: Session;
}
/** @param props 当前有效身份 @returns 私有设备列表和配对抽屉，包含加载/空/失败/撤销状态，不为空。 */
export default function DevicesPage(props: PageProps) {
  const { session } = props;
  const { items, loading, error, reload } = useList(listDevices, 5000);
  const [osQuery, setOsQuery] = useState<string>();
  const [osFilter, setOsFilter] = useState<string>();
  const [query, setQuery] = useState(''),
    [keyword, setKeyword] = useState(''),
    [statusQuery, setStatusQuery] = useState<string>(),
    [status, setStatus] = useState<string>(),
    [page, setPage] = useState(1);
  const filtered = items.filter(
    (item) =>
      item.name.toLowerCase().includes(keyword.toLowerCase()) &&
      (!osFilter || item.os === osFilter) &&
      (!status || item.status === status),
  );
  const [open, setOpen] = useState(false);
  const [maintenance, setMaintenance] = useState(false);
  const [maintenanceDevice, setMaintenanceDevice] = useState<Device>();
  const [installSystem, setInstallSystem] = useState<'unix' | 'windows'>(
    /Windows/i.test(navigator.userAgent) ? 'windows' : 'unix',
  );
  const [downloadTarget, setDownloadTarget] = useState<string>();
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState('');
  const [revoking, setRevoking] = useState('');
  const [deleting, setDeleting] = useState('');
  const mutating = useRef(false);
  const refreshAction = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(Date.now());
  const generation = useRef(0);
  const action = useRef<HTMLButtonElement>(null);
  const deviceOrigin = window.location.origin;
  const secureInstallOrigin = runtimeInstallAllowed(deviceOrigin);
  const [connected, setConnected] = useState<Device | null>(null);
  const [agentDevice, setAgentDevice] = useState<Device | null>(null);
  const [pairedDeviceId, setPairedDeviceId] = useState('');
  const [invalidated, setInvalidated] = useState(false);
  const downloadFlags = deviceOrigin.startsWith('https:')
    ? "--proto '=https' --proto-redir '=https'"
    : "--proto '=http' --max-redirs 0";
  const unixInstallCommand = `curl ${downloadFlags} -fsSL '${deviceOrigin}/downloads/install.sh' | sh -s -- '${deviceOrigin}'`;
  const windowsInstallCommand = `$p = Join-Path $env:TEMP ('c2k-install-' + [guid]::NewGuid().ToString('N') + '.ps1'); try { Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 '${deviceOrigin}/downloads/install.ps1' -OutFile $p; & "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $p -Server '${deviceOrigin}' } finally { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue }`;
  const windowsTarget = downloadTarget?.startsWith('win-') ?? installSystem === 'windows';
  const upgradeCommand = windowsTarget
    ? windowsInstallCommand.replace(' } finally', ' -Upgrade } finally')
    : `${unixInstallCommand} --upgrade`;
  const installCommand = secureInstallOrigin
    ? installSystem === 'windows'
      ? windowsInstallCommand
      : unixInstallCommand
    : '';
  const manualLauncher = windowsTarget ? '.\\c2k-runtime.cmd' : './c2k-runtime';
  const serviceLauncher = windowsTarget
    ? '& "$env:LOCALAPPDATA\\Code2Knowledge\\runtime\\c2k-runtime.cmd"'
    : '"$HOME/.local/share/code2knowledge/runtime/c2k-runtime"';
  const pairingId = pairing?.id;
  useEffect(() => {
    if (!open || !pairingId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    /** @returns 仅按当前配对UUID确认兑换；失效码停止轮询，不受其他标签页新设备影响 */
    async function confirm(): Promise<void> {
      try {
        const state = await pairingStatus(pairingId!);
        if (!active) return;
        if (state.state === 'PAIRED') {
          setPairedDeviceId(state.deviceId);
          return;
        }
        if (state.state === 'EXPIRED') {
          setInvalidated(true);
          setMutationError('');
          return;
        }
        timer = setTimeout(() => void confirm(), 2000);
      } catch (reason) {
        if (active) {
          setMutationError(failureMessage(reason));
          timer = setTimeout(() => void confirm(), 5000);
        }
      }
    }
    void confirm();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, pairingId]);
  // 兑换与平台心跳必须同时匹配本次设备；不能以本地计时或其他新设备推断连接成功。
  useEffect(() => {
    if (!open || !pairedDeviceId) return;
    const next = items.find((item) => item.id === pairedDeviceId && item.status === 'ONLINE');
    if (next) {
      setConnected(next);
      setPairing(null);
      setMutationError('');
    }
  }, [items, open, pairedDeviceId]);
  const expired = invalidated || (pairing !== null && Date.parse(pairing.expiresAt) <= now);
  // 有配对资料时本地计时仅用于到期提示；服务端仍独立拒绝过期码。切页后失效未完成响应。
  useEffect(() => {
    const pendingRequests = generation;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(timer);
      pendingRequests.current++;
    };
  }, []);
  /**
   * 创建单次配对资料；新码会使旧待兑换码失效，不在页面URL/缓存/日志保存。
   * @returns 创建处理完成，无业务返回。
   */
  async function generate(): Promise<void> {
    const current = ++generation.current;
    setOpen(true);
    setBusy(true);
    setMutationError('');
    setPairing(null);
    setConnected(null);
    setPairedDeviceId('');
    setInvalidated(false);
    try {
      const result = await createPairing();
      if (generation.current === current) {
        setPairing(result);
        setNow(Date.now());
      }
    } catch (reason) {
      if (generation.current === current) setMutationError(failureMessage(reason));
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }
  /** @returns 关闭并移除页面中的配对原码，恢复接入按钮焦点，无业务返回。 */
  function close(): void {
    generation.current++;
    setOpen(false);
    setPairing(null);
    setConnected(null);
    setPairedDeviceId('');
    setBusy(false);
    setMutationError('');
    requestAnimationFrame(() => action.current?.focus());
  }
  /**
   * 当前所有者不可逆撤销设备，成功后重读真实状态；不会删除本机文件或承诺物理停止宿主。
   * @param device 目标私有设备，不为空。
   * @returns 撤销处理完成，无业务返回。
   */
  async function revoke(device: Device): Promise<void> {
    if (mutating.current) return;
    mutating.current = true;
    setRevoking(device.id);
    setMutationError('');
    try {
      await revokeDevice(device.id);
      await reload();
    } catch (reason) {
      setMutationError(failureMessage(reason));
    } finally {
      setRevoking('');
      mutating.current = false;
    }
  }
  /**
   * 删除当前所有者登记并重读列表；凭证立即失效，历史内容及宿主文件保留。
   * @param device 待删除本人设备，不为空；任意连接状态均可删除。
   * @returns 请求完成；失败保留错误及当前记录，成功后焦点回到刷新按钮。
   */
  async function remove(device: Device): Promise<void> {
    if (mutating.current) return;
    mutating.current = true;
    setDeleting(device.id);
    setMutationError('');
    try {
      await deleteDevice(device.id);
      await reload();
      requestAnimationFrame(() => refreshAction.current?.focus());
    } catch (reason) {
      setMutationError(failureMessage(reason));
    } finally {
      setDeleting('');
      mutating.current = false;
    }
  }
  return (
    <>
      <header className="page-heading">
        <h1>我的设备</h1>
      </header>
      <SettingsFilters
        variant="workspace"
        loading={loading}
        onSearch={() => {
          setKeyword(query.trim());
          setOsFilter(osQuery);
          setStatus(statusQuery);
          setPage(1);
        }}
        onReset={() => {
          setQuery('');
          setOsQuery(undefined);
          setOsFilter(undefined);
          setKeyword('');
          setStatusQuery(undefined);
          setStatus(undefined);
          setPage(1);
        }}
      >
        <Form.Item label="设备名称">
          <Input
            aria-label="设备名称"
            placeholder="输入设备名称"
            value={query}
            allowClear
            maxLength={120}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Form.Item>
        <Form.Item label="操作系统">
          <Select
            aria-label="操作系统"
            placeholder="全部系统"
            allowClear
            value={osQuery}
            onChange={setOsQuery}
            options={[...new Set(items.map((item) => item.os))]
              .sort()
              .map((value) => ({ value, label: value }))}
          />
        </Form.Item>
        <Form.Item label="连接状态">
          <Select
            aria-label="设备连接状态"
            placeholder="全部状态"
            value={statusQuery}
            onChange={setStatusQuery}
            allowClear
            options={Object.entries(stateLabels).map(([value, label]) => ({ value, label }))}
          />
        </Form.Item>
      </SettingsFilters>
      {!open && mutationError && (
        <OperationNotice
          type="error"
          role="alert"
          message={mutationError}
          className="form-alert"
          showIcon
        />
      )}
      {error && (
        <OperationNotice
          type="error"
          showIcon
          message={error}
          action={<Button onClick={() => void reload()}>重试</Button>}
        />
      )}
      <div className="data-surface collection-surface">
        <ListToolbar
          title="设备列表"
          loading={loading}
          info={
            <Tooltip title="仅本人可查看、撤销和删除；在线只代表最近30秒收到心跳，在线不代表仓库 Git 权限、资料目录选择或执行隔离能力。">
              <InfoCircleOutlined aria-label="设备状态说明" tabIndex={0} />
            </Tooltip>
          }
          actions={
            <>
              <Button
                ref={refreshAction}
                aria-label="刷新设备"
                icon={<ReloadOutlined aria-hidden />}
                loading={loading}
                onClick={() => void reload()}
              >
                刷新
              </Button>
              {session.permissions.includes('device.pair') && (
                <Button
                  ref={action}
                  type="primary"
                  icon={<PlusOutlined aria-hidden />}
                  onClick={() => void generate()}
                >
                  接入设备
                </Button>
              )}
            </>
          }
        />
        <Table<Device>
          rowKey="id"
          dataSource={filtered}
          loading={loading}
          scroll={{ x: 1040 }}
          pagination={{
            current: page,
            pageSize: 20,
            total: filtered.length,
            showTotal: (total) => `共 ${total} 台设备`,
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
                    : keyword || status || osFilter
                      ? '暂无匹配设备'
                      : '尚未接入设备'
                }
              />
            ),
          }}
          columns={[
            {
              title: '设备名称',
              key: 'name',
              ellipsis: true,
              render: (_: unknown, device: Device) => (
                <span className="cell-title">
                  <DesktopOutlined aria-hidden /> {device.name}
                </span>
              ),
            },
            {
              title: '系统 / 架构',
              key: 'system',
              width: 160,
              render: (_: unknown, device: Device) => `${device.os} · ${device.arch}`,
            },
            {
              title: '状态',
              key: 'status',
              width: 100,
              render: (_: unknown, device: Device) => (
                <Tag
                  color={
                    device.status === 'ONLINE'
                      ? 'success'
                      : device.status === 'REVOKED'
                        ? 'error'
                        : 'default'
                  }
                >
                  {stateLabels[device.status]}
                </Tag>
              ),
            },
            {
              title: '运行时版本',
              key: 'build',
              width: 210,
              render: (_: unknown, device: Device) => <RuntimeBuild device={device} />,
            },
            {
              title: '最近心跳',
              key: 'heartbeat',
              width: 190,
              render: (_: unknown, device: Device) =>
                device.lastSeen ? new Date(device.lastSeen).toLocaleString('zh-CN') : '尚未收到',
            },
            {
              title: <span className="table-action-heading">操作</span>,
              className: 'table-action-cell',
              key: 'actions',
              width: 300,
              fixed: 'right',
              render: (_: unknown, device: Device) => (
                <Space size={0} wrap>
                  <Button type="link" onClick={() => setAgentDevice(device)}>
                    CLI
                  </Button>
                  <Button
                    type="link"
                    onClick={() => {
                      setMaintenanceDevice(device);
                      setMaintenance(true);
                    }}
                  >
                    维护
                  </Button>
                  {device.status !== 'REVOKED' && session.permissions.includes('device.revoke') && (
                    <Popconfirm
                      title="撤销此设备？"
                      description="凭证将立即失效，恢复接入需要重新配对。不会删除宿主文件。"
                      okText="撤销"
                      cancelText="取消"
                      onConfirm={() => revoke(device)}
                    >
                      <Button
                        type="link"
                        danger
                        disabled={Boolean(deleting || revoking)}
                        loading={revoking === device.id}
                      >
                        撤销
                      </Button>
                    </Popconfirm>
                  )}
                  {session.permissions.includes('device.delete') && (
                    <DeleteConfirm
                      name={device.name}
                      description="设备将移出列表，凭证立即失效，运行中的任务将在认证失败后停止，排队任务需手动取消。历史任务与审计保留，宿主文件不删除；重新接入须重新配对。"
                      onConfirm={() => remove(device)}
                    >
                      <Button
                        type="link"
                        danger
                        disabled={Boolean(deleting || revoking)}
                        loading={deleting === device.id}
                      >
                        删除
                      </Button>
                    </DeleteConfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </div>
      <Drawer
        title="接入私有设备"
        aria-label="接入私有设备"
        width="min(640px, 100vw)"
        open={open}
        onClose={close}
        maskClosable={false}
        destroyOnHidden
        footer={
          <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
            <Button onClick={close}>{connected ? '关闭' : '稍后继续'}</Button>
            <Button onClick={() => void reload()} icon={<ReloadOutlined aria-hidden />}>
              刷新连接状态
            </Button>
          </Space>
        }
      >
        {mutationError && (
          <OperationNotice
            type="error"
            role="alert"
            message={mutationError}
            showIcon
            className="form-alert"
          />
        )}
        {connected ? (
          <div className="device-connected">
            <CheckCircleOutlined className="device-connected-icon" aria-hidden />
            <Typography.Title level={4}>设备已连接</Typography.Title>
            <Typography.Text>{connected.name}</Typography.Text>
            <DeviceAgents id={connected.id} online={connected.status === 'ONLINE'} />
            <Button type="primary" onClick={close}>
              查看设备
            </Button>
          </div>
        ) : (
          <Steps
            className="device-onboarding"
            direction="vertical"
            current={pairing && !expired ? 1 : 0}
            items={[
              {
                title: (
                  <Space>
                    安装并连接
                    <ContextInfo label="安装要求">
                      在执行设备的终端运行。运行时已内置 Node，只需 Git 和任务所选 CLI，支持
                      macOS、Linux、Windows 10/11。Windows
                      使用当前用户计划任务，登录后恢复；不需要管理员权限或本机 Node。
                    </ContextInfo>
                  </Space>
                ),
                icon: <CodeOutlined aria-hidden />,
                description: (
                  <div>
                    <Segmented
                      aria-label="接入系统"
                      value={installSystem}
                      onChange={(value) => setInstallSystem(value as 'unix' | 'windows')}
                      options={[
                        { value: 'unix', label: 'macOS / Linux' },
                        { value: 'windows', label: 'Windows' },
                      ]}
                    />
                    <>
                      {secureInstallOrigin ? (
                        <>
                          <div className="runtime-copy-row">
                            <Typography.Text copyable={{ text: installCommand }}>
                              复制安装命令
                            </Typography.Text>
                          </div>
                          <pre
                            className="runtime-command runtime-install-command"
                            tabIndex={0}
                            aria-label="安装命令"
                          >
                            {installCommand}
                          </pre>
                        </>
                      ) : (
                        <Alert
                          type="warning"
                          showIcon
                          message="请通过 HTTPS 访问平台后安装设备运行时"
                        />
                      )}
                    </>
                    <Button
                      type="link"
                      className="device-manual-link"
                      onClick={() => {
                        setMaintenanceDevice(undefined);
                        setMaintenance(true);
                      }}
                    >
                      手动安装
                    </Button>
                  </div>
                ),
              },
              {
                title: (
                  <Space>
                    输入配对码
                    <ContextInfo label="配对码说明">
                      {installSystem === 'windows'
                        ? '安装提示出现后，复制配对码并回到终端按回车。5 分钟内仅可使用一次。'
                        : '将配对码粘贴到终端，5 分钟内有效，仅可使用一次。连接后自动扫描已安装的 CLI。'}
                    </ContextInfo>
                  </Space>
                ),
                description: (
                  <div>
                    {pairing && !expired ? (
                      <Typography.Text
                        className="pair-code"
                        copyable={{
                          text: pairing.code,
                          tooltips: ['复制配对码', '已复制'],
                          icon: [
                            <CopyOutlined aria-label="复制配对码" />,
                            <CheckOutlined aria-label="已复制" />,
                          ],
                        }}
                      >
                        <code aria-label="配对码">{pairing.code}</code>
                      </Typography.Text>
                    ) : (
                      <Alert
                        type={expired ? 'warning' : 'info'}
                        message={
                          invalidated
                            ? '配对码已失效，请重新生成'
                            : expired
                              ? '配对码已到期，请重新生成'
                              : busy
                                ? '正在生成配对码'
                                : '未生成配对码'
                        }
                      />
                    )}
                    <Button
                      className="pair-regenerate"
                      loading={busy}
                      onClick={() => void generate()}
                    >
                      重新生成
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </Drawer>
      <Drawer
        title="设备 CLI"
        aria-label="设备 CLI"
        open={agentDevice !== null}
        width="min(560px, 100vw)"
        onClose={() => setAgentDevice(null)}
        destroyOnHidden
      >
        {agentDevice && (
          <>
            <Descriptions
              column={1}
              items={[
                { key: 'device', label: '设备', children: agentDevice.name },
                {
                  key: 'system',
                  label: '系统',
                  children: `${agentDevice.os} · ${agentDevice.arch}`,
                },
              ]}
            />
            <DeviceAgents id={agentDevice.id} online={agentDevice.status === 'ONLINE'} />
          </>
        )}
      </Drawer>
      <Drawer
        title="设备维护"
        aria-label="设备维护"
        width="min(760px, 100vw)"
        open={maintenance}
        onClose={() => setMaintenance(false)}
        destroyOnHidden
      >
        <div className="device-maintenance">
          {maintenanceDevice && (
            <Descriptions
              size="small"
              column={1}
              items={[
                { key: 'name', label: '设备', children: maintenanceDevice.name },
                {
                  key: 'build',
                  label: '运行时版本',
                  children: (
                    <RuntimeBuild
                      device={
                        items.find((item) => item.id === maintenanceDevice.id) || maintenanceDevice
                      }
                    />
                  ),
                },
                { key: 'protocol', label: '接入协议版本', children: maintenanceDevice.version },
              ]}
            />
          )}
          <section
            className="device-maintenance-section"
            aria-labelledby="device-manual-install-title"
          >
            <div className="device-maintenance-heading">
              <h3 id="device-manual-install-title">手动安装</h3>
              <ContextInfo label="手动安装要求">
                适用于离线或需要自行解压的场景。安装包已内置 Node；Linux 需要 glibc 和 systemd
                用户服务，Windows 需要 Git for Windows。解压后依次执行下方命令。
              </ContextInfo>
            </div>
            <div className="device-download-controls">
              <Select
                className="device-download-select"
                aria-label="下载平台"
                placeholder="选择设备系统与架构"
                value={downloadTarget}
                onChange={setDownloadTarget}
                options={[
                  { value: 'darwin-arm64', label: 'macOS · Apple 芯片' },
                  { value: 'darwin-x64', label: 'macOS · Intel' },
                  { value: 'linux-arm64', label: 'Linux · ARM64' },
                  { value: 'linux-x64', label: 'Linux · x64' },
                  { value: 'win-x64', label: 'Windows · x64' },
                  { value: 'win-arm64', label: 'Windows · ARM64' },
                ]}
              />
              <Button
                {...(downloadTarget && secureInstallOrigin
                  ? {
                      href: `/downloads/c2k-runtime-${downloadTarget}.${windowsTarget ? 'zip' : 'tar.gz'}`,
                    }
                  : {})}
                disabled={!downloadTarget || !secureInstallOrigin}
                download
                icon={<DownloadOutlined aria-hidden />}
              >
                下载运行时
              </Button>
              {downloadTarget && (
                <Typography.Link href={`/downloads/c2k-runtime-${downloadTarget}.sha256`} download>
                  SHA-256
                </Typography.Link>
              )}
            </div>
            <div className="device-command-list">
              <DeviceCommand
                label="连接平台"
                command={`${manualLauncher} connect --server ${deviceOrigin}`}
              />
              <DeviceCommand label="安装服务" command={`${manualLauncher} service install`} />
            </div>
          </section>
          <section className="device-maintenance-section" aria-labelledby="device-service-title">
            <div className="device-maintenance-heading">
              <h3 id="device-service-title">后台服务</h3>
              <ContextInfo label="后台服务说明">
                Windows 和 macOS 登录后自动恢复；Linux 需要 systemd 用户服务及
                linger。旧设备请在任务结束后升级一次，保留配对，之后空闲时自动更新。
              </ContextInfo>
            </div>
            <div className="device-command-list">
              {secureInstallOrigin && deviceOrigin.startsWith('https://') && (
                <DeviceCommand
                  label={windowsTarget ? '升级 Windows' : '升级 Mac/Linux'}
                  command={upgradeCommand}
                />
              )}
              <DeviceCommand label="检查状态" command={`${serviceLauncher} service status`} />
              <DeviceCommand label="启动服务" command={`${serviceLauncher} service start`} />
              <DeviceCommand label="停止服务" command={`${serviceLauncher} service stop`} />
            </div>
          </section>
        </div>
      </Drawer>
    </>
  );
}
