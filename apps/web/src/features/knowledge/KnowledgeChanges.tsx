/** 增量成果和受派审核共用的变更阅读器；候选、审核授权入口分开，差异文本不作为 HTML 执行。 */
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Empty, Select, Space, Spin, Tabs, Tag } from 'antd';
import { failureMessage, knowledgeDiff, type KnowledgeChange, type KnowledgeDiff } from '../../api';
import '../../knowledge-update.css';

/** 变更类型在文件列表和当前文件上保持一致。 */
const names = { ADD: '新增', UPDATE: '修改', DELETE: '删除' };
/** @param text 文件内容 @returns 排版后的 JSON 或未改动的原文，不执行文件表达式。 */
function readable(text: string) {
  if (/^\s*[[{]/.test(text)) {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      /* 非 JSON 资产保持原文。 */
    }
  }
  return text;
}
/** 单文件内容区。 */
interface ChangeProps {
  /** 当前选择的单个知识文件。 */ change: KnowledgeChange;
}
/** @param props 当前选中文件 @returns 逐行对齐相同首尾内容，突出变化片段，全文仍在完整知识包中。 */
function ChangeBody(props: ChangeProps) {
  const { before, after, action } = props.change;
  const a = readable(before).split('\n'),
    b = readable(after).split('\n');
  let start = 0,
    end = 0;
  if (action === 'UPDATE') {
    while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
    while (
      end < Math.min(a.length, b.length) - start &&
      a[a.length - end - 1] === b[b.length - end - 1]
    )
      end++;
  }
  return (
    <div className="ku-comparison">
      {action !== 'ADD' && (
        <section>
          <strong>原发布版本</strong>
          <pre>
            <span>{a.slice(0, start).join('\n')}</span>
            {start > 0 && '\n'}
            <mark>{a.slice(start, a.length - end).join('\n')}</mark>
            {end > 0 && '\n'}
            <span>{a.slice(a.length - end).join('\n')}</span>
          </pre>
        </section>
      )}
      {action !== 'DELETE' && (
        <section className="ku-new">
          <strong>候选版本</strong>
          <pre>
            <span>{b.slice(0, start).join('\n')}</span>
            {start > 0 && '\n'}
            <mark>{b.slice(start, b.length - end).join('\n')}</mark>
            {end > 0 && '\n'}
            <span>{b.slice(b.length - end).join('\n')}</span>
          </pre>
        </section>
      )}
    </div>
  );
}
/** @param props 待查看候选与其完整文件阅读器 @returns 增量默认展示变化；全量及无法计算差异时保留独立鉴权的完整预览。 */
export default function KnowledgeChanges(props: {
  /** 候选唯一标识。 */ candidateId: string;
  /** 受派审核读取时使用独立审核标识。 */ reviewId?: string;
  /** 原有完整文件预览及目录。 */ children: ReactNode;
}) {
  const { candidateId, reviewId, children } = props;
  const [data, setData] = useState<KnowledgeDiff | null>(null),
    [selected, pick] = useState(0),
    [error, setError] = useState(''),
    [retry, reload] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    pick(0);
    void knowledgeDiff(candidateId, reviewId)
      .then((row) => {
        if (current) setData(row);
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      });
    return () => {
      current = false;
    };
  }, [candidateId, reviewId, retry]);
  if (error)
    return (
      <>
        <Alert
          type="warning"
          message={`未能读取知识差异：${error}`}
          action={<Button onClick={() => reload((x) => x + 1)}>重试</Button>}
        />
        {children}
      </>
    );
  if (!data) return <Spin />;
  if (data.mode === 'FULL') return <>{children}</>;
  const change = data.changes[selected];
  return (
    <Tabs
      className="ku-diff"
      destroyOnHidden
      defaultActiveKey="changes"
      items={[
        {
          key: 'changes',
          label: `知识差异（${data.changes.length}）`,
          children: change ? (
            <>
              <Space wrap>
                {(['ADD', 'UPDATE', 'DELETE'] as const).map((key, i) => (
                  <Tag key={key} color={['success', 'blue', 'error'][i]!}>
                    {names[key]} {data.changes.filter((item) => item.action === key).length}
                  </Tag>
                ))}
              </Space>
              <Select
                className="ku-path"
                showSearch
                optionFilterProp="label"
                aria-label="变更文件"
                value={selected}
                onChange={pick}
                options={data.changes.map((item, index) => ({
                  value: index,
                  label: `${names[item.action]} · ${item.path}`,
                }))}
              />
              <ChangeBody key={selected} change={change} />
            </>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可展示的内容差异" />
          ),
        },
        { key: 'full', label: '完整知识包', children },
      ]}
    />
  );
}
