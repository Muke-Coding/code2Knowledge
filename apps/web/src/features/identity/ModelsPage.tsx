/** 私有化平台检索模型设置；密钥只写，设备Agent模型继续由设备管理。 */
import '../../settings-detail.css';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
} from 'antd';
import {
  failureMessage,
  getEmbeddingSettings,
  getBuiltinEmbeddingModels,
  saveEmbeddingSettings,
  type EmbeddingSettings,
  type EmbeddingSettingsInput,
} from '../../api';
import { InfoCircleOutlined } from '@ant-design/icons';
import type { BuiltinEmbeddingModel } from '@c2k/contracts';
import OperationNotice from '../../shared/ui/OperationNotice';
/** @returns 单一平台模型表单；真实测试后保存，失败保留输入，不回显凭证 */
export default function ModelsPage() {
  const [form] = Form.useForm<EmbeddingSettingsInput>();
  const customDraft = useRef<Partial<EmbeddingSettingsInput>>({});
  const source = Form.useWatch('source', form) ?? 'custom';
  const builtinId = Form.useWatch('builtinModelId', form);
  const [models, setModels] = useState<BuiltinEmbeddingModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const selected = models.find((item) => item.id === builtinId);
  const externalAuthorized = Form.useWatch('externalAuthorized', form);
  const [dirty, setDirty] = useState(false);
  const [tested, setTested] = useState(false);
  const [settings, setSettings] = useState<EmbeddingSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setSettings(null);
    form.resetFields();
    getEmbeddingSettings()
      .then((row) => {
        if (active) {
          customDraft.current =
            row.source === 'builtin'
              ? {
                  provider: 'openai-compatible',
                  model: '',
                  endpoint: '',
                  authenticationRequired: true,
                  externalAuthorized: false,
                  sendDimensions: false,
                }
              : { ...row, secret: '' };
          setSettings(row);
          setDirty(false);
          setTested(row.tested === true);
          form.setFieldsValue({ ...row, source: row.source ?? 'custom' });
        }
      })
      .catch((reason) => {
        if (active) setError(failureMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [form, reload]);
  useEffect(() => {
    let active = true;
    setModelsLoading(true);
    setModelsError('');
    getBuiltinEmbeddingModels()
      .then((rows) => {
        if (active) setModels(rows);
      })
      .catch((reason) => {
        if (active) setModelsError(failureMessage(reason));
      })
      .finally(() => {
        if (active) setModelsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);
  /** @param test true仅发送固定测试句，false测试成功后保存设置 @returns 更新状态，不将输入密钥复制到提示信息 */
  async function submit(test: boolean): Promise<void> {
    if (busy || !settings) return;
    let values: EmbeddingSettingsInput;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    setTested(false);
    // 内置模式只提交模型ID，隐藏的其他模型地址和凭证不会进入请求；服务端再次按部署目录解析。
    if (source === 'builtin')
      values = {
        revision: settings.revision,
        source: 'builtin',
        builtinModelId: values.builtinModelId ?? '',
      };
    else values = { ...values, source: 'custom', builtinModelId: '' };
    values.enabled = true;
    values.externalAuthorized = !!values.externalAuthorized;
    try {
      const row = await saveEmbeddingSettings(
        { ...values, revision: settings.revision, secretConfigured: settings.secretConfigured },
        test,
      );
      if (!test) {
        setSettings(row);
        setDirty(false);
        form.setFieldValue('secret', '');
      }
      setTested(true);
      setNotice(
        test
          ? '模型连接与返回维度验证通过'
          : '模型设置已保存；已有知识请在知识库设置中重建向量索引',
      );
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="model-settings-page">
      {error && <OperationNotice type="error" message={error} />}
      {notice && <OperationNotice type="success" message={notice} />}
      {!settings ? (
        error ? (
          <Button onClick={() => setReload((value) => value + 1)}>重新加载</Button>
        ) : (
          <Spin />
        )
      ) : (
        <div className="data-surface model-settings-surface">
          <Form
            form={form}
            layout="vertical"
            disabled={busy}
            onValuesChange={() => {
              setTested(false);
              setDirty(true);
            }}
          >
            <div className="model-connection-status">
              <Space wrap>
                {dirty ? (
                  <Tag color="warning">更改未保存</Tag>
                ) : (
                  <Tag color={settings.enabled ? 'processing' : 'default'}>
                    {settings.enabled ? '模型已配置' : '模型待配置'}
                  </Tag>
                )}
                <Tag color={tested ? 'success' : 'default'}>
                  {tested ? '连接已验证' : '连接待验证'}
                </Tag>
              </Space>
              <Tooltip
                title={
                  source === 'builtin'
                    ? '内置模型在部署服务器离线运行，无需填写地址或密钥。未安装模型由部署管理员准备权重；切换后需重建知识库向量索引。'
                    : '请求由平台后端发送至配置的接口地址，与设备上的逆向 Agent 无关。验证状态记录最近成功结果，不代表持续在线。模型变更后需重建向量索引。'
                }
              >
                <Button type="text" icon={<InfoCircleOutlined />} aria-label="检索模型说明" />
              </Tooltip>
            </div>
            <Form.Item name="source" label="模型来源" rules={[{ required: true }]}>
              <Radio.Group
                options={[
                  { label: '系统内置', value: 'builtin' },
                  { label: '其他模型', value: 'custom' },
                ]}
                optionType="button"
                buttonStyle="solid"
                onChange={(event) => {
                  if (event.target.value === 'builtin') {
                    customDraft.current = { ...form.getFieldsValue(true), secret: '' };
                  } else {
                    form.setFieldValue('dimensions', undefined);
                    form.setFieldsValue({ ...customDraft.current, source: 'custom' });
                  }
                  form.setFieldValue('secret', '');
                  setTested(false);
                }}
              />
            </Form.Item>
            {source === 'builtin' ? (
              <>
                {modelsError && <Alert type="error" showIcon message={modelsError} />}
                <Form.Item
                  name="builtinModelId"
                  label="向量化模型"
                  rules={[{ required: true, message: '请选择已安装的内置模型' }]}
                >
                  <Select
                    loading={modelsLoading}
                    placeholder="选择内置模型"
                    options={models.map((item) => ({
                      value: item.id,
                      disabled: !item.installed,
                      label: `${item.name} · ${item.dimensions}维 · ${item.status}`,
                    }))}
                  />
                </Form.Item>
              </>
            ) : (
              <>
                <div className="model-settings-grid">
                  <Form.Item label="接口类型" name="provider" rules={[{ required: true }]}>
                    <Select
                      options={[
                        { value: 'openai-compatible', label: 'OpenAI 兼容接口' },
                        { value: 'openai', label: 'OpenAI' },
                        { value: 'dashscope', label: '阿里云百炼' },
                        { value: 'gemini', label: 'Google Gemini' },
                        { value: 'voyage', label: 'Voyage AI' },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item
                    label="模型"
                    name="model"
                    rules={[{ required: true, whitespace: true }]}
                  >
                    <Input maxLength={200} />
                  </Form.Item>
                </div>
                <Form.Item label="嵌入接口地址" name="endpoint" rules={[{ required: true }]}>
                  <Input placeholder="https://服务地址/v1/embeddings" maxLength={2000} />
                </Form.Item>
                <div className="model-settings-grid">
                  <Form.Item label="向量维度" name="dimensions" rules={[{ required: true }]}>
                    <InputNumber min={1} max={4096} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="API 密钥" name="secret">
                    <Input.Password
                      autoComplete="new-password"
                      placeholder={settings.secretConfigured ? '已配置，留空保留' : '输入专用凭证'}
                      maxLength={8192}
                    />
                  </Form.Item>
                </div>
                <Space direction="vertical" size={12}>
                  <Form.Item name="authenticationRequired" valuePropName="checked" noStyle>
                    <Checkbox>接口需要认证</Checkbox>
                  </Form.Item>
                  <Form.Item name="sendDimensions" valuePropName="checked" noStyle>
                    <Checkbox>请求中发送维度参数</Checkbox>
                  </Form.Item>
                  <Form.Item name="externalAuthorized" valuePropName="checked" noStyle>
                    <Checkbox>允许向外部模型服务发送业务知识文本</Checkbox>
                  </Form.Item>
                </Space>
                {externalAuthorized && (
                  <Alert
                    type="warning"
                    showIcon
                    message="启用后，检索问题和发布知识文本将发送至配置的模型服务。"
                    style={{ marginTop: 24 }}
                  />
                )}
              </>
            )}
            <Space wrap className="settings-model-actions">
              <Button onClick={() => setReload((value) => value + 1)}>重新加载</Button>
              <Button
                aria-label="测试连接"
                aria-busy={busy}
                onClick={() => void submit(true)}
                loading={busy}
                disabled={busy || (source === 'builtin' && !selected?.installed)}
              >
                测试连接
              </Button>
              <Button
                aria-label="验证并保存"
                aria-busy={busy}
                type="primary"
                loading={busy}
                disabled={source === 'builtin' && !selected?.installed}
                onClick={() => void submit(false)}
              >
                验证并保存
              </Button>
            </Space>
          </Form>
        </div>
      )}
    </section>
  );
}
