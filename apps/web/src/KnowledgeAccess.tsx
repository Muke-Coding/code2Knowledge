/** 已发布知识资源授权面板；成员/角色/部门与知识/证据能力分别配置，不增加角色动作或来源分析权。 */
import OperationNotice from './OperationNotice';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Checkbox, Form, Modal, Popconfirm, Select, Space, Table, Tag } from 'antd';
import type { KnowledgeCollection, KnowledgeGrant, KnowledgeSubject } from '@c2k/contracts';
import {
  failureMessage,
  getKnowledge,
  grantKnowledge,
  knowledgeGrants,
  knowledgeSubjects,
} from './api';
/** 外层控制打开，关闭销毁本组件以清理主体选择和旧授权快照。 */
interface Props {
  /** 同企业知识集合。 */
  collection: KnowledgeCollection;
  /** 在知识库设置内直接展示，不再套弹窗。 */
  embedded?: boolean;
  /** 提交期间由外层阻止关闭和切换目标。 */
  onBusyChange?: (busy: boolean) => void;
  /** 管理窗口关闭，调用方重查控制版本。 */
  onClose: () => void;
}
/** @param props 已核可见的集合元数据 @returns 可分页搜索主体、精确授权及撤销，不自动选择下级 */
export default function KnowledgeAccess(props: Props) {
  const [collection, setCollection] = useState(props.collection),
    [kind, setKind] = useState('MEMBER'),
    [subject, setSubject] = useState<string>(),
    [capability, setCapability] = useState('KNOWLEDGE'),
    [includeChildren, setIncludeChildren] = useState(false);
  const [keyword, setKeyword] = useState(''),
    [subjectPage, setSubjectPage] = useState(1),
    [grantPage, setGrantPage] = useState(1),
    [refresh, setRefresh] = useState(0);
  const [subjects, setSubjects] = useState<KnowledgeSubject[]>([]),
    [grants, setGrants] = useState<KnowledgeGrant[]>([]),
    [more, setMore] = useState(false),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { onBusyChange } = props;
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  useEffect(() => {
    let current = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      Promise.all([
        knowledgeSubjects(kind, keyword, subjectPage),
        knowledgeGrants(collection.id, grantPage),
        getKnowledge(collection.id),
      ])
        .then(([people, rows, latest]) => {
          if (current) {
            setSubjects((old) =>
              subjectPage === 1
                ? people
                : [...old, ...people.filter((row) => !old.some((item) => item.id === row.id))],
            );
            setMore(people.length === 20);
            setGrants(rows);
            setCollection(latest);
          }
        })
        .catch((reason) => {
          if (current) {
            setSubjects([]);
            setGrants([]);
            setError(failureMessage(reason));
          }
        })
        .finally(() => {
          if (current) setLoading(false);
        });
    }, 200);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [collection.id, kind, keyword, subjectPage, grantPage, refresh]);
  /** @param row 授予或撤销的完整主体能力 @param allow 是否授予 @returns 使用当前集合版本写入，冲突不覆盖并保留错误 */
  async function change(
    row: Pick<KnowledgeGrant, 'subjectKind' | 'subjectId' | 'capability' | 'includeChildren'>,
    allow: boolean,
  ): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await grantKnowledge(
        collection.id,
        row.subjectKind,
        row.subjectId,
        row.capability,
        row.includeChildren,
        allow,
        collection.revision,
      );
      setRefresh((old) => old + 1);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AccessContainer
      embedded={props.embedded ?? false}
      title="知识阅读授权"
      open
      onCancel={() => {
        if (!busy) props.onClose();
      }}
      footer={
        <Button disabled={busy} onClick={props.onClose}>
          完成
        </Button>
      }
      width={840}
      maskClosable={false}
      keyboard={!busy}
    >
      {error && (
        <OperationNotice
          className="form-alert"
          role="alert"
          type="error"
          message={error}
          action={<Button onClick={() => setRefresh((old) => old + 1)}>重新加载</Button>}
        />
      )}
      <Form layout="vertical">
        <div className="analysis-identity">
          <Form.Item label="主体类型">
            <Select
              aria-label="知识授权主体类型"
              value={kind}
              disabled={busy}
              onChange={(value) => {
                setKind(value);
                setSubject(undefined);
                setSubjects([]);
                setSubjectPage(1);
                setKeyword('');
                setIncludeChildren(false);
              }}
              options={[
                { value: 'MEMBER', label: '成员' },
                { value: 'ROLE', label: '角色' },
                { value: 'DEPARTMENT', label: '部门' },
              ]}
            />
          </Form.Item>
          <Form.Item label="授权能力">
            <Select
              aria-label="知识授权能力"
              value={capability}
              disabled={busy}
              onChange={setCapability}
              options={[
                { value: 'KNOWLEDGE', label: '阅读业务知识' },
                { value: 'EVIDENCE', label: '阅读必要证据片段' },
              ]}
            />
          </Form.Item>
        </div>
        <Form.Item label="授权对象">
          <Select
            aria-label="知识授权对象"
            showSearch
            filterOption={false}
            loading={loading}
            disabled={busy}
            value={subject}
            onChange={setSubject}
            onSearch={(value) => {
              setKeyword(value);
              setSubjectPage(1);
            }}
            options={subjects.map((row) => ({ value: row.id, label: row.name }))}
          />
          {more && (
            <Button type="link" loading={loading} onClick={() => setSubjectPage((old) => old + 1)}>
              加载更多
            </Button>
          )}
        </Form.Item>
        {kind === 'DEPARTMENT' && (
          <Form.Item>
            <Checkbox
              checked={includeChildren}
              disabled={busy}
              onChange={(event) => setIncludeChildren(event.target.checked)}
            >
              包含下级部门
            </Checkbox>
          </Form.Item>
        )}
        <Button
          type="primary"
          loading={busy}
          disabled={!subject || loading}
          onClick={() =>
            subject &&
            void change(
              { subjectKind: kind, subjectId: subject, capability, includeChildren },
              true,
            )
          }
        >
          添加授权
        </Button>
      </Form>
      <Table<KnowledgeGrant>
        className="permission-section"
        rowKey={(row) => `${row.subjectKind}:${row.subjectId}:${row.capability}`}
        size="small"
        loading={loading}
        dataSource={grants}
        pagination={false}
        scroll={{ x: 520 }}
        columns={[
          { title: '授权对象', dataIndex: 'subjectName', ellipsis: true },
          {
            title: '类型',
            dataIndex: 'subjectKind',
            width: 80,
            render: (value: string) =>
              ({ MEMBER: '成员', ROLE: '角色', DEPARTMENT: '部门' })[value] ?? value,
          },
          {
            title: '能力',
            dataIndex: 'capability',
            width: 120,
            render: (value: string) => (
              <Tag color={value === 'EVIDENCE' ? 'orange' : 'blue'}>
                {value === 'EVIDENCE' ? '必要证据' : '业务知识'}
              </Tag>
            ),
          },
          {
            title: '下级',
            dataIndex: 'includeChildren',
            width: 90,
            render: (value: boolean) => (value ? '包含' : '不包含'),
          },
          {
            title: <span className="table-action-heading">操作</span>,
            className: 'table-action-cell',
            key: 'remove',
            width: 90,
            render: (_: unknown, row: KnowledgeGrant) => (
              <Popconfirm
                title="撤销此项阅读授权？"
                description="后续请求立即按当前授权拒绝访问。"
                onConfirm={() => change(row, false)}
              >
                <Button type="link" danger disabled={busy}>
                  撤销
                </Button>
              </Popconfirm>
            ),
          },
        ]}
      />
      <Space className="permission-section">
        <Button
          disabled={grantPage === 1 || loading}
          onClick={() => setGrantPage((old) => old - 1)}
        >
          上一页
        </Button>
        <span>第 {grantPage} 页</span>
        <Button
          disabled={grants.length < 20 || loading}
          onClick={() => setGrantPage((old) => old + 1)}
        >
          下一页
        </Button>
      </Space>
    </AccessContainer>
  );
}

/** 授权容器属性；原生弹窗字段沿用 Ant Design 契约。 */
interface AccessContainerProps extends React.ComponentProps<typeof Modal> {
  /** true在设置页内展示，空值使用原生弹窗。 */
  embedded?: boolean;
  /** 当前授权交互内容，不另建重复浮层。 */
  children: ReactNode;
}
/** @param props 内嵌或独立授权表单容器及原生弹窗属性 @returns 单一授权交互容器；内嵌时不产生第二个浮层 */
function AccessContainer(props: AccessContainerProps) {
  const { embedded, children, ...modal } = props;
  return embedded ? (
    <div className="knowledge-access-panel">{children}</div>
  ) : (
    <Modal {...modal}>{children}</Modal>
  );
}
