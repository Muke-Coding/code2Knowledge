/** 执行日志阅读视图；按真实输出分组，折叠长正文，不承担任务状态判断或权限授予。 */
import { memo, useEffect, useState } from 'react';
import { Button, Collapse } from 'antd';
import {
  BulbOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  LoadingOutlined,
  FileTextOutlined,
  CodeOutlined,
} from '@ant-design/icons';
import type { ExecutionLogItem } from './execution-log-reader';

/** 单条输出的展示输入；内容已经过协议投影，但仍作为不可信纯文本渲染。 */
interface ItemProps {
  /** 稳定ID与完整正文；没有正文时为空字符串。 */
  item: ExecutionLogItem;
}

/** @param props 语义条目 @returns 紧凑标题、短预览及可键盘展开的完整正文，不渲染HTML */
const LogItem = memo(function LogItem({ item }: ItemProps) {
  const [manualExpanded, setExpanded] = useState<boolean | null>(null);
  const expanded =
    manualExpanded ??
    (item.kind === 'tool' && (item.state === 'running' || item.state === 'error'));
  if (item.kind === 'runtime' || item.kind === 'notice')
    return <div className={`execution-log-note execution-log-${item.kind}`}>{item.title}</div>;
  const icon =
    item.state === 'error' ? (
      <CloseCircleFilled />
    ) : item.state === 'running' ? (
      <LoadingOutlined />
    ) : item.kind === 'thinking' ? (
      <BulbOutlined />
    ) : item.kind === 'tool' && item.state === 'done' ? (
      <CheckCircleFilled />
    ) : item.kind === 'message' ? (
      <FileTextOutlined />
    ) : (
      <CodeOutlined />
    );
  const lines = item.body.split('\n');
  const long = lines.length > 4 || item.body.length > 800;
  const structured = /^[{[]/.test(item.body.trimStart());
  const foldable =
    long || structured || item.kind === 'thinking' || item.kind === 'plain' || item.kind === 'tool';
  const title = (
    <span className="execution-log-heading">
      <span className={`execution-log-icon execution-log-state-${item.state}`} aria-hidden="true">
        {icon}
      </span>
      <strong>{item.title}</strong>
      {item.state !== 'none' && (
        <span className="execution-log-status">
          {item.state === 'running' ? '进行中' : item.state === 'done' ? '已完成' : '失败'}
        </span>
      )}
      {item.input && <span className="execution-log-input">{item.input}</span>}
    </span>
  );
  return (
    <article className={`execution-log-item execution-log-${item.kind}`}>
      {foldable ? (
        <>
          <Collapse
            ghost
            expandIconPosition="end"
            size="small"
            activeKey={expanded ? ['body'] : []}
            onChange={(keys) => setExpanded(keys.length > 0)}
            items={[
              {
                key: 'body',
                label: title,
                children: (
                  <>
                    {item.body && <pre className="execution-log-code">{item.body}</pre>}
                    {!item.body && (
                      <span className="execution-log-muted">
                        {item.state === 'running' ? '执行中' : '暂无结果正文'}
                      </span>
                    )}
                  </>
                ),
              },
            ]}
          />
          {!expanded &&
            item.body &&
            item.kind !== 'thinking' &&
            item.kind !== 'tool' &&
            !structured && (
              <pre className="execution-log-code execution-log-preview">
                {lines.slice(0, 3).join('\n').slice(0, 800)}
                {long && (
                  <span className="execution-log-muted">
                    {'\n'}…{lines.length > 3 ? ` 还有 ${lines.length - 3} 行` : ''}
                  </span>
                )}
              </pre>
            )}
        </>
      ) : (
        <>
          {title}
          {item.body && <pre className="execution-log-code">{item.body}</pre>}
        </>
      )}
    </article>
  );
});

/** @param items 当前200条显示窗口 @returns 相邻完成工具与其间思考的分组；失败、运行中和结论正文始终独立展示 */
function groupCompletedTools(items: ExecutionLogItem[]): ExecutionLogItem[][] {
  const groups: ExecutionLogItem[][] = [];
  for (const item of items) {
    const previous = groups.at(-1);
    if (
      ((item.kind === 'tool' && item.state === 'done') || item.kind === 'thinking') &&
      previous?.every(
        (entry) => entry.kind === 'thinking' || (entry.kind === 'tool' && entry.state === 'done'),
      )
    )
      previous.push(item);
    else groups.push([item]);
  }
  return groups;
}

/** 阅读视图数据；空数组表示当前尚无已解析正文。 */
interface Props {
  /** 当前尝试按接收顺序排列的条目；不跨尝试缓存。 */
  items: ExecutionLogItem[];
  /** 任务是否仍在执行；仅用于空态，不推断模型调用状态。 */
  running: boolean;
  /** 是否跟随最新输出；查看历史分页时关闭，避免新数据改变当前阅读位置。 */
  follow: boolean;
  /** 切换历史或最新时同步工具栏滚动开关；参数为是否跟随最新。 */
  onFollowChange: (enabled: boolean) => void;
}

/** @param props 当前日志快照 @returns 可扫描的Agent输出列表；无日志时展示真实等待状态 */
export default function ReadableExecutionLog(props: Props) {
  const { items, running, follow, onFollowChange } = props;
  const [pageEnd, setPageEnd] = useState<number | null>(null);
  // 每页最多200条，仅限制挂载DOM；完整数据与原始日志不截断，历史可前后翻阅。
  useEffect(() => {
    setPageEnd((previous) => (follow ? null : (previous ?? items.length)));
  }, [follow, items.length]);
  const end = pageEnd === null ? items.length : Math.min(pageEnd, items.length);
  const start = Math.max(0, end - 200);
  // 分组键锚定整个连续调用段，而非当前200条窗口首项，流式推进不丢展开状态或焦点。
  let firstGroupId = items[start]?.id;
  if (
    (items[start]?.kind === 'tool' && items[start]?.state === 'done') ||
    items[start]?.kind === 'thinking'
  ) {
    for (let index = start - 1; index >= 0; index--) {
      if (items[index]?.kind === 'thinking') continue;
      if (items[index]?.kind !== 'tool' || items[index]?.state !== 'done') break;
      firstGroupId = items[index]!.id;
    }
  }
  return (
    <>
      {start > 0 && (
        <Button
          className="execution-log-page"
          type="link"
          size="small"
          onClick={() => {
            onFollowChange(false);
            setPageEnd(start);
          }}
        >
          查看更早日志
        </Button>
      )}
      {items.length ? (
        groupCompletedTools(items.slice(start, end)).map((group, index) =>
          group.length > 1 ? (
            <Collapse
              key={`tools-${index === 0 ? firstGroupId : group[0]!.id}`}
              ghost
              size="small"
              className="execution-log-tool-group"
              items={[
                {
                  key: 'tools',
                  label: `已完成 ${group.filter((item) => item.kind === 'tool').length} 次工具调用`,
                  children: group.map((item) => <LogItem key={item.id} item={item} />),
                },
              ]}
            />
          ) : (
            <LogItem key={group[0]!.id} item={group[0]!} />
          ),
        )
      ) : (
        <div className="execution-log-note">{running ? '等待设备执行日志' : '暂无执行日志'}</div>
      )}
      {end < items.length && (
        <div className="execution-log-pagination">
          <Button
            className="execution-log-page"
            type="link"
            size="small"
            onClick={() => setPageEnd(Math.min(end + 200, items.length))}
          >
            查看后续日志
          </Button>
          <Button
            className="execution-log-page"
            type="link"
            size="small"
            onClick={() => {
              setPageEnd(null);
              onFollowChange(true);
            }}
          >
            回到最新
          </Button>
        </div>
      )}
    </>
  );
}
