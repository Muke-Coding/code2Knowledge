/** 知识库设置中的GitLab关联及交付；只处理已部署连接，凭证不进入浏览器，不改变审核和发布状态。 */
import '../../settings-detail.css';
import { useEffect, useRef, useState } from 'react';
import { Button, Form, Input, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import type { GitLabSettings, GitLabTransfer, Session } from '@c2k/contracts';
import OperationNotice from '../../shared/ui/OperationNotice';
import DeleteAction from '../../shared/ui/DeleteAction';
import { ReloadOutlined } from '@ant-design/icons';
import {
  exportGitLab,
  checkGitLab,
  failureMessage,
  getGitLabSettings,
  gitLabHistory,
  removeGitLabSettings,
  saveGitLabSettings,
  type KnowledgePackage,
} from '../../api';
/** 当前集合与已发布包上下文；服务端逐次重新验证发布版本和权限。 */
interface Props {
  /** 集合UUID，不允许切换企业。 */
  collectionId: string;
  /** 当前激活发布UUID；未发布为空。 */
  releaseId: string;
  /** 当前集合包，只有已发布包可回写。 */
  packages: KnowledgePackage[];
  /** 当前会话，仅控制操作可见性。 */
  session: Session;
}
/** @param props 集合及权限上下文 @returns 关联表单、显式回写和成功历史；失败保留输入 */
export default function GitLabKnowledgeSettings(props: Props) {
  const [settings, setSettings] = useState<GitLabSettings | null>(null);
  const [history, setHistory] = useState<GitLabTransfer[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pack, setPack] = useState<string>();
  const [reload, setReload] = useState(0);
  const [form] = Form.useForm<Omit<GitLabSettings, 'profiles'>>();
  const locked = useRef(false);
  useEffect(() => {
    let current = true;
    void Promise.all([getGitLabSettings(props.collectionId), gitLabHistory(props.collectionId)])
      .then(([value, rows]) => {
        if (!current) return;
        setSettings(value);
        setHistory(rows);
        form.setFieldsValue(value);
        setDirty(false);
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      });
    return () => {
      current = false;
    };
  }, [props.collectionId, reload, form]);
  /** @param action 当前明确写操作 @returns 单飞完成，失败保留表单与当前选择，不自动重试 */
  async function run(action: () => Promise<void>): Promise<void> {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const writeAllowed =
    props.session.permissions.includes('knowledge.publish') &&
    props.session.permissions.includes('knowledge.evidence.read');
  return (
    <Space direction="vertical" size="large" className="settings-gitlab-detail">
      {error && <OperationNotice type="error" message={error} />}
      {notice && <OperationNotice type="success" message={notice} />}
      <Form
        form={form}
        onValuesChange={(_, values) =>
          setDirty(
            (['profileId', 'projectId', 'branch', 'directory'] as const).some(
              (key) => (values[key] ?? '') !== (settings?.[key] ?? ''),
            ),
          )
        }
        layout="vertical"
        disabled={busy || !settings}
        onFinish={(values) =>
          void run(async () => {
            if (!settings) return;
            const value = await saveGitLabSettings(props.collectionId, {
              ...values,
              directory: values.directory ?? '',
              revision: settings.revision,
            });
            setSettings(value);
            form.setFieldsValue(value);
            setDirty(false);
            setNotice('GitLab关联已保存');
          })
        }
      >
        <div className="settings-gitlab-fields">
          <Form.Item
            name="profileId"
            label="GitLab连接"
            rules={[{ required: true, message: '选择部署连接' }]}
          >
            <Select
              aria-label="GitLab连接"
              options={(settings?.profiles ?? []).map((p) => ({ value: p.id, label: p.name }))}
              notFoundContent="部署端尚未配置GitLab连接"
            />
          </Form.Item>
          <Form.Item
            name="projectId"
            label="项目ID"
            rules={[{ required: true, pattern: /^[1-9][0-9]*$/, message: '填写GitLab数字项目ID' }]}
          >
            <Input aria-label="项目ID" inputMode="numeric" />
          </Form.Item>
          <Form.Item
            name="branch"
            label="基线分支"
            rules={[{ required: true, message: '填写基线分支' }]}
          >
            <Input aria-label="基线分支" />
          </Form.Item>
          <Form.Item name="directory" label="知识目录">
            <Input aria-label="知识目录" placeholder="留空使用仓库根目录" />
          </Form.Item>
        </div>
        <Space wrap className="settings-gitlab-actions">
          {settings && (
            <Tag color={dirty ? 'warning' : settings.profileId ? 'success' : 'default'}>
              {dirty ? '更改未保存' : settings.profileId ? '已关联' : '未关联'}
            </Tag>
          )}
          <Button
            icon={<ReloadOutlined />}
            disabled={busy}
            onClick={() => {
              setError('');
              setReload((old) => old + 1);
            }}
          >
            刷新配置
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            loading={busy}
            disabled={!settings?.profiles.length}
          >
            保存关联
          </Button>
          <Button
            disabled={busy || dirty || !settings?.profileId}
            onClick={() =>
              void run(async () => {
                const value = await checkGitLab(props.collectionId);
                setNotice(`API连接成功 · ${value.commit.slice(0, 12)}`);
              })
            }
          >
            测试连接
          </Button>
          <DeleteAction
            allowed={!!settings?.profileId}
            name="GitLab关联"
            description="停止后续导入和回写，保留已导入候选、已发布知识及交付历史；不会删除GitLab仓库。"
            disabled={busy}
            onDelete={async () => {
              if (settings) await removeGitLabSettings(props.collectionId, settings.revision);
            }}
            onDeleted={() => setReload((old) => old + 1)}
            onError={setError}
          />
        </Space>
      </Form>
      {writeAllowed && (
        <Form layout="vertical">
          <Form.Item
            label="回写已发布知识包"
            extra={
              pack && settings
                ? `目标目录：${settings.directory ? settings.directory + '/' : ''}packages/${pack}`
                : undefined
            }
          >
            <Space.Compact style={{ width: '100%' }}>
              <Select
                aria-label="回写知识包"
                style={{ flex: 1, minWidth: 0 }}
                value={pack}
                disabled={busy}
                onChange={setPack}
                options={props.packages
                  .filter((p) => p.originReleaseId)
                  .map((p) => ({ value: p.id, label: p.name }))}
              />
              <Popconfirm
                title="回写已发布知识包？"
                description="完整知识包及必要证据将写入GitLab独立分支。写入知识目录下 packages/包ID，保留其他包及基线分支。"
                okText="回写 GitLab"
                cancelText="取消"
                onConfirm={() =>
                  run(async () => {
                    if (!settings || !pack) return;
                    const result = await exportGitLab(
                      props.collectionId,
                      props.releaseId,
                      pack,
                      settings.revision,
                    );
                    setNotice(`已回写分支 ${result.branch} · ${result.commit.slice(0, 12)}`);
                    setHistory(await gitLabHistory(props.collectionId));
                  })
                }
              >
                <Button
                  loading={busy}
                  disabled={
                    busy ||
                    !pack ||
                    !props.releaseId ||
                    dirty ||
                    !settings?.profileId ||
                    !settings.profiles.find((p) => p.id === settings.profileId)?.writeEnabled
                  }
                >
                  回写 GitLab
                </Button>
              </Popconfirm>
            </Space.Compact>
          </Form.Item>
        </Form>
      )}
      <Table<GitLabTransfer>
        className="settings-detail-table"
        size="small"
        rowKey="id"
        dataSource={history}
        scroll={{ x: 530 }}
        tableLayout="fixed"
        pagination={{ pageSize: 5, showSizeChanger: false }}
        columns={[
          {
            title: '方向',
            dataIndex: 'direction',
            width: 80,
            render: (v: string) => <Tag>{v === 'IMPORT' ? '导入' : '回写'}</Tag>,
          },
          { title: '分支', dataIndex: 'branch', ellipsis: true },
          {
            title: '提交',
            dataIndex: 'commit',
            width: 148,
            className: 'settings-code-cell',
            render: (v: string) => (
              <Typography.Text copyable={{ text: v }}>{v.slice(0, 12)}</Typography.Text>
            ),
          },
          { title: '版本', dataIndex: 'version', ellipsis: true },
        ]}
      />
    </Space>
  );
}
