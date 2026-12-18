/** MCP接入治理；消费身份明确集合与工具范围，凭证只显示一次驻留内存，不使用浏览器账号或localStorage。 */
import '../../settings-detail.css';
import OperationNotice from '../../shared/ui/OperationNotice';
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { KnowledgeCollection, McpCredential, McpEndpoint } from '@c2k/contracts';
import {
  createMcp,
  deleteMcp,
  failureMessage,
  listKnowledge,
  listMcp,
  revokeMcp,
  rotateMcp,
} from '../../api';
/** 接入工具清单，名称属于固定MCP协议，不提供源码片段读取工具。 */
const tools = [
  { value: 'search_knowledge', label: '搜索知识' },
  { value: 'get_knowledge', label: '读取条目' },
  { value: 'get_business_flow', label: '查询业务流程' },
  { value: 'trace_implementation', label: '追溯代码映射' },
];
/** 抽屉生命周期由知识库入口管理，关闭销毁内存凭证。 */
interface Props {
  /** 关闭并销毁所有一次性凭证状态。 */
  onClose: () => void;
  /** 当前会话独立删除动作；后端仍逐次鉴权。 */
  canDelete: boolean;
}
/** @param props 关闭回调 @returns 接入列表、明确授权与一次性凭证；列表不回显历史token */
export default function McpAccess(props: Props) {
  const [rows, setRows] = useState<McpEndpoint[]>([]),
    [page, setPage] = useState(1),
    [refresh, setRefresh] = useState(0),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [allowed, setAllowed] = useState<string[]>(tools.map((row) => row.value));
  const [collections, setCollections] = useState<KnowledgeCollection[]>([]),
    [query, setQuery] = useState(''),
    [collectionPage, setCollectionPage] = useState(1),
    [more, setMore] = useState(false),
    [credential, setCredential] = useState<McpCredential | null>(null);
  useEffect(() => {
    let active = true;
    setRows([]);
    setLoading(true);
    setError('');
    listMcp(page)
      .then((value) => {
        if (active) setRows(value);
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
  }, [page, refresh]);
  useEffect(() => {
    if (!creating) return;
    let active = true;
    const timer = setTimeout(() => {
      listKnowledge(collectionPage, query)
        .then((value) => {
          if (active) {
            setCollections((old) =>
              collectionPage === 1
                ? value.items
                : [
                    ...old,
                    ...value.items.filter((row) => !old.some((previous) => previous.id === row.id)),
                  ],
            );
            setMore(value.total > collectionPage * 20);
          }
        })
        .catch((reason) => {
          if (active) {
            setCollections([]);
            setError(failureMessage(reason));
          }
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [creating, collectionPage, query]);
  /** @param row 轮换目标；缺省创建 @returns 一次性新令牌，失败保留输入；不自动重试签发 */
  async function issue(row?: McpEndpoint): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setCredential(
        row ? await rotateMcp(row.id, row.revision) : await createMcp(name, selected, allowed),
      );
      setCreating(false);
      setRefresh((old) => old + 1);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  /** @param row 明确撤销的当前接入 @returns 立即废弃所有旧凭证；保留元数据审计 */
  async function revoke(row: McpEndpoint): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await revokeMcp(row.id, row.revision);
      setRefresh((old) => old + 1);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  /** @param row 待删除接入及当前版本 @returns 删除后刷新列表，保留审计；失败显示可恢复错误 */
  async function remove(row: McpEndpoint): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await deleteMcp(row.id, row.revision);
      if (rows.length === 1 && page > 1) setPage((old) => old - 1);
      else setRefresh((old) => old + 1);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Drawer
      open
      title="MCP 接入"
      width={1120}
      onClose={props.onClose}
      maskClosable={!busy}
      closable={!busy}
      extra={
        <Space>
          <Button
            aria-label="刷新MCP接入"
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => setRefresh((old) => old + 1)}
          />
          <Button
            type="primary"
            icon={<PlusOutlined aria-hidden />}
            onClick={() => {
              setCreating(true);
              setError('');
              setName('');
              setSelected([]);
              setQuery('');
              setCollectionPage(1);
            }}
          >
            新建接入
          </Button>
        </Space>
      }
    >
      {error && (
        <OperationNotice role="alert" className="form-alert" type="error" message={error} />
      )}
      <Table<McpEndpoint>
        className="settings-detail-table"
        size="middle"
        rowKey="id"
        loading={loading}
        dataSource={rows}
        pagination={false}
        tableLayout="fixed"
        scroll={{ x: 820 }}
        locale={{
          emptyText: (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未配置知识消费接入" />
          ),
        }}
        columns={[
          { title: '接入名称', dataIndex: 'name', ellipsis: true },
          {
            title: '范围',
            key: 'scope',
            width: 192,
            render: (_: unknown, row: McpEndpoint) =>
              `${row.collectionIds.length} 个知识集合 · ${row.tools.length} 个工具`,
          },
          {
            title: '状态',
            dataIndex: 'enabled',
            width: 100,
            render: (value: boolean) => (
              <Tag color={value ? 'success' : 'default'}>{value ? '启用' : '已撤销'}</Tag>
            ),
          },
          {
            title: '到期时间',
            dataIndex: 'expiresAt',
            width: 180,
            render: (value: string) => new Date(value).toLocaleString('zh-CN'),
          },
          {
            title: <span className="table-action-heading">操作</span>,
            className: 'table-action-cell',
            key: 'actions',
            width: 176,
            fixed: 'right',
            render: (_: unknown, row: McpEndpoint) => (
              <Space size={0}>
                {row.enabled && (
                  <Space size={0}>
                    <Popconfirm
                      title="轮换凭证？"
                      description="现有客户端凭证将立即失效。"
                      onConfirm={() => issue(row)}
                    >
                      <Button type="link" disabled={busy}>
                        轮换
                      </Button>
                    </Popconfirm>
                    <Popconfirm
                      title="永久撤销此接入？"
                      description="所有使用此凭证的客户端将无法继续查询。"
                      onConfirm={() => revoke(row)}
                    >
                      <Button type="link" danger disabled={busy}>
                        撤销
                      </Button>
                    </Popconfirm>
                  </Space>
                )}
                {props.canDelete && (
                  <Popconfirm
                    title="删除此 MCP 接入？"
                    description="接入将从列表移除，所有客户端凭证立即失效。历史审计保留。"
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true, loading: busy }}
                    onConfirm={() => remove(row)}
                  >
                    <Button type="link" danger disabled={busy}>
                      删除
                    </Button>
                  </Popconfirm>
                )}
                {!row.enabled && !props.canDelete && '—'}
              </Space>
            ),
          },
        ]}
      />
      {(page > 1 || rows.length === 20) && (
        <Space className="settings-endpoint-pager">
          <Button disabled={page === 1 || loading} onClick={() => setPage((old) => old - 1)}>
            上一页
          </Button>
          <span>第 {page} 页</span>
          <Button disabled={rows.length < 20 || loading} onClick={() => setPage((old) => old + 1)}>
            下一页
          </Button>
        </Space>
      )}
      <Modal
        title="新建 MCP 接入"
        okText="创建接入"
        cancelText="取消"
        closable={!busy}
        maskClosable={false}
        keyboard={!busy}
        open={creating}
        confirmLoading={busy}
        onOk={() => void issue()}
        onCancel={() => {
          if (!busy) setCreating(false);
        }}
        okButtonProps={{ disabled: !name.trim() || !selected.length || !allowed.length }}
      >
        <Form layout="vertical">
          <Form.Item label="接入名称" required>
            <Input
              aria-label="接入名称"
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
            />
          </Form.Item>
          <Form.Item label="可检索的知识集合" required>
            <Select
              mode="multiple"
              aria-label="MCP知识集合"
              value={selected}
              maxCount={32}
              onChange={setSelected}
              showSearch
              filterOption={false}
              onSearch={(value) => {
                setQuery(value);
                setCollectionPage(1);
              }}
              options={collections.map((row) => ({ value: row.id, label: row.name }))}
            />
            {more && (
              <Button type="link" onClick={() => setCollectionPage((old) => old + 1)}>
                加载更多集合
              </Button>
            )}
          </Form.Item>
          <Form.Item label="允许的工具" required>
            <Checkbox.Group value={allowed} options={tools} onChange={setAllowed} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title="保存接入凭证"
        destroyOnHidden
        width={640}
        open={credential !== null}
        onCancel={() => setCredential(null)}
        footer={<Button onClick={() => setCredential(null)}>我已保存</Button>}
      >
        <Alert
          type="warning"
          message="凭证只显示一次，关闭后无法找回。请仅保存到受信任客户端的私有配置。"
        />
        <div className="mcp-credential-config">
          <div className="mcp-credential-toolbar">
            <span>Streamable HTTP 配置</span>
            <Typography.Text
              copyable={{
                text: credential
                  ? JSON.stringify(
                      {
                        mcpServers: {
                          code2knowledge: {
                            url: `${window.location.origin}/mcp`,
                            headers: { Authorization: `Bearer ${credential.token}` },
                          },
                        },
                      },
                      null,
                      2,
                    )
                  : '',
                tooltips: ['复制完整配置', '已复制'],
              }}
            >
              复制完整配置
            </Typography.Text>
          </div>
          <Input.TextArea
            aria-label="MCP接入配置"
            readOnly
            autoSize={{ minRows: 10, maxRows: 14 }}
            value={
              credential
                ? JSON.stringify(
                    {
                      mcpServers: {
                        code2knowledge: {
                          url: `${window.location.origin}/mcp`,
                          headers: { Authorization: `Bearer ${credential.token}` },
                        },
                      },
                    },
                    null,
                    2,
                  )
                : ''
            }
            spellCheck={false}
          />
        </div>
      </Modal>
    </Drawer>
  );
}
