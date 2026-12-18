/** 系统管理员维护更新策略。自动任务必须明确选择设备，密钥不回填、不持久化在浏览器。 */
import { useEffect, useState } from 'react';
import type { CatalogSystem, Device } from '@c2k/contracts';
import { Alert, Button, Form, Input, Radio, Select, Spin, Typography } from 'antd';
import {
  failureMessage,
  knowledgeUpdatePolicy,
  listDevices,
  type UpdatePolicy,
  type UpdatePolicyInput,
} from '../../api';
import ExecutionAgentSelect from '../workorders/ExecutionAgentSelect';
import SettingsDialog from '../../app/SettingsDialog';
import '../../knowledge-update.css';

/** @param props 作用系统和关闭通知 @returns 按系统配置触发方式及执行动作；手动模式不保留执行授权。 */
export default function KnowledgeUpdatePolicy(props: {
  /** 系统管理当前选中记录。 */ system: CatalogSystem;
  /** 本人是否可选择设备执行逆向。 */ canRun: boolean;
  /** 保存成功时通知系统列表。 */ onClose: (saved?: boolean) => void;
}) {
  const [form] = Form.useForm<UpdatePolicyInput>();
  const [policy, setPolicy] = useState<UpdatePolicy | null>(null),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0),
    [busy, setBusy] = useState(false);
  const [devices, setDevices] = useState<Device[]>([]),
    [deviceError, setDeviceError] = useState('');
  const trigger = Form.useWatch('trigger', form),
    deviceId = Form.useWatch('deviceId', form),
    action = Form.useWatch('action', form);
  const { system, canRun } = props;
  const automatic = trigger && trigger !== 'MANUAL';
  useEffect(() => {
    let live = true;
    setError('');
    void knowledgeUpdatePolicy(system.id)
      .then((row) => {
        if (live) setPolicy(row);
      })
      .catch((reason) => {
        if (live) setError(failureMessage(reason));
      });
    return () => {
      live = false;
    };
  }, [system.id, retry]);
  useEffect(() => {
    if (!automatic || !canRun) return;
    let live = true;
    setDeviceError('');
    void listDevices()
      .then((rows) => {
        if (live) setDevices(rows.filter((item) => item.status !== 'REVOKED'));
      })
      .catch((reason) => {
        if (live) setDeviceError(failureMessage(reason));
      });
    return () => {
      live = false;
    };
  }, [automatic, canRun]);
  /** @param values 已通过表单校验的策略 @returns 仅提交当前触发方式所需字段，保留服务器并发检查与鉴权。 */
  async function save(values: UpdatePolicyInput) {
    if (!policy || busy) return;
    setBusy(true);
    setError('');
    try {
      await knowledgeUpdatePolicy(system.id, {
        trigger: values.trigger,
        action: automatic ? values.action : 'NOTIFY',
        time: values.trigger === 'DAILY' ? values.time : '02:00',
        deviceId: automatic ? values.deviceId : '',
        agentId: automatic ? values.agentId : '',
        revision: policy.revision,
        ...(values.trigger === 'WEBHOOK' && values.secret ? { secret: values.secret } : {}),
      });
      props.onClose(true);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsDialog
      open
      title={`知识更新策略 · ${system.name}`}
      busy={busy}
      width={560}
      onSave={() => form.submit()}
      saveDisabled={!policy || (!!automatic && (!canRun || !!deviceError))}
      isDirty={() => !!policy && form.isFieldsTouched()}
      onClose={() => props.onClose()}
    >
      {error && (
        <Alert
          type="error"
          message={error}
          action={!policy && <Button onClick={() => setRetry((i) => i + 1)}>重试</Button>}
        />
      )}
      {!policy ? (
        !error && <Spin />
      ) : (
        <Form
          layout="vertical"
          form={form}
          initialValues={{
            ...policy,
            deviceId: policy.deviceId || undefined,
            agentId: policy.agentId || undefined,
          }}
          disabled={busy}
          onFinish={(values) => void save(values)}
        >
          <Form.Item name="trigger" label="更新方式">
            <Radio.Group
              options={[
                { value: 'MANUAL', label: '手动更新' },
                { value: 'DAILY', label: '定时检查', disabled: !canRun },
                { value: 'WEBHOOK', label: 'GitLab 推送', disabled: !canRun },
              ]}
            />
          </Form.Item>
          {trigger === 'DAILY' && (
            <Form.Item
              name="time"
              label="每日检查时间（北京时间）"
              rules={[
                { required: true, pattern: /^(?:[01]\d|2[0-3]):[0-5]\d$/, message: '请选择时间' },
              ]}
            >
              <Input aria-label="每日检查时间" type="time" />
            </Form.Item>
          )}
          {trigger === 'WEBHOOK' && (
            <>
              <Form.Item label="GitLab Webhook · Push events">
                <Typography.Paragraph
                  className="ku-url"
                  copyable
                >{`${location.origin}/api/v1/hooks/gitlab/${encodeURIComponent(system.id)}`}</Typography.Paragraph>
              </Form.Item>
              <Form.Item
                name="secret"
                label="Secret Token"
                preserve={false}
                rules={[
                  {
                    required: !policy.configured,
                    pattern: /^[!-~]{24,256}$/,
                    message: '请输入 24 到 256 个非空格的可见 ASCII 字符',
                  },
                ]}
              >
                <Input.Password
                  autoComplete="new-password"
                  aria-label="Secret Token"
                  placeholder={policy.configured ? '已配置，留空保留原值' : '至少 24 个字符'}
                />
              </Form.Item>
            </>
          )}
          {automatic && (
            <>
              <Form.Item
                name="action"
                label="发现变更后"
                rules={[{ required: true, message: '请选择动作' }]}
              >
                <Select
                  aria-label="发现变更后"
                  options={[
                    { value: 'NOTIFY', label: '仅标记有更新' },
                    { value: 'DRAFT', label: '自动创建增量工单草稿' },
                    { value: 'RUN', label: '自动创建并执行增量工单' },
                  ]}
                />
              </Form.Item>
              <div className="ku-fields">
                <Form.Item
                  name="deviceId"
                  label="执行设备"
                  rules={[{ required: true, message: '请选择执行设备' }]}
                >
                  <Select
                    aria-label="执行设备"
                    placeholder="选择本人设备"
                    onChange={() => form.setFieldValue('agentId', undefined)}
                    options={devices.map((device) => ({
                      label: `${device.name} · ${device.status === 'ONLINE' ? '在线' : '离线'}`,
                      value: device.id,
                    }))}
                  />
                </Form.Item>
                <Form.Item
                  name="agentId"
                  label="执行 CLI"
                  rules={[{ required: true, message: '请选择 CLI' }]}
                >
                  <ExecutionAgentSelect deviceId={deviceId} disabled={busy} />
                </Form.Item>
              </div>
              {!canRun && <Alert type="warning" message="当前权限仅允许关闭自动更新" />}
              {deviceError && <Alert type="error" message={deviceError} />}
              {action === 'RUN' && (
                <Alert
                  type="warning"
                  message="将使用所选设备与 CLI 自动执行并消耗模型用量，发布前仍需人工审核。"
                />
              )}
            </>
          )}
          {policy.state && <Typography.Text type="secondary">{policy.state}</Typography.Text>}
        </Form>
      )}
    </SettingsDialog>
  );
}
