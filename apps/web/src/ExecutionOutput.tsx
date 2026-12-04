/** 工单执行日志；按CLI原生结构化事件展示执行动态，不模拟终端或执行命令。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Space, Switch, Typography } from 'antd';
import { executionEvents, failureMessage } from './api';
import { ExecutionLogReader, type ExecutionLogItem } from './execution-log-reader';
import ReadableExecutionLog from './ReadableExecutionLog';
/** 当前任务输出上下文；身份、归属及来源授权仍逐次由后端检查。 */
interface Props {
  /** 当前逆向任务UUID，不为空。 */
  taskId: string;
  /** 当前尝试UUID，重试后隔离旧尝试输出。 */
  attemptId: string;
  /** 执行期间持续读取；终态排空后低频复核授权。 */
  running: boolean;
}
/** @param props 服务端任务事实 @returns 统一执行动态；不执行宿主命令或HTML */
export default function ExecutionOutput(props: Props) {
  const [error, setError] = useState(''),
    [retry, setRetry] = useState(0),
    [follow, setFollow] = useState(true),
    [bytes, setBytes] = useState(0),
    [query, setQuery] = useState('');
  const [items, setItems] = useState<ExecutionLogItem[]>([]);
  const readable = useRef<HTMLDivElement>(null);
  const running = useRef(props.running);
  running.current = props.running;
  useLayoutEffect(() => {
    if (follow && readable.current) readable.current.scrollTop = readable.current.scrollHeight;
  }, [items, follow]);
  useEffect(() => {
    let active = true;
    let cursor = 0;
    let size = 0;
    let loading = false;
    let loaded = false;
    let finished = false;
    let timer: ReturnType<typeof setTimeout>;
    setError('');
    setFollow(true);
    setQuery('');
    setBytes(0);
    setItems([]);
    const reader = new ExecutionLogReader();
    /** @returns 单飞排空输出页；授权失败销毁全部已显示正文，刷新按尝试从头恢复 */
    async function load(): Promise<void> {
      if (!active || loading) return;
      loading = true;
      clearTimeout(timer);
      let fullPage = false;
      try {
        const rows = await executionEvents(props.taskId, cursor, props.attemptId);
        if (!active) return;
        if (rows.some((row) => row.attemptId !== props.attemptId)) return;
        fullPage = rows.length === 200;
        let changed = false;
        for (const row of rows) {
          if (row.attemptId !== props.attemptId || row.sequence <= cursor) continue;
          const raw = Uint8Array.from(atob(row.data), (character) => character.charCodeAt(0));
          size += raw.length;
          changed = true;
          reader.push(row.stream, raw);
          cursor = row.sequence;
        }
        const finish = !running.current && !fullPage && !finished;
        if (finish) {
          reader.finish();
          finished = true;
        }
        // 空响应只验证当前授权，不重渲染或打断用户阅读历史；终态继续低频校验。
        if (changed || finish || !loaded) {
          setItems(reader.snapshot());
          setBytes(size);
          loaded = true;
        }
      } catch (reason) {
        if (active) {
          active = false;
          setBytes(0);
          setItems([]);
          setError(failureMessage(reason));
        }
      } finally {
        loading = false;
        if (active)
          timer = setTimeout(() => void load(), fullPage ? 0 : running.current ? 500 : 3000);
      }
    }
    /** @returns 页面重新可见或获得焦点时立即复核授权；单飞门禁防止和轮询请求重叠 */
    function revalidate(): void {
      if (document.visibilityState === 'visible') void load();
    }
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('focus', revalidate);
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('focus', revalidate);
    };
  }, [props.taskId, props.attemptId, retry]);
  return (
    <section className="execution-output" aria-label="执行日志" data-output-bytes={bytes}>
      <div className="execution-output-toolbar">
        <Typography.Text strong>执行日志</Typography.Text>
        <Space size="small" wrap>
          <Input.Search
            aria-label="搜索执行日志"
            placeholder="搜索日志"
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="execution-log-search"
          />
          {!follow && (
            <Button size="small" onClick={() => setFollow(true)}>
              回到最新
            </Button>
          )}
          <Typography.Text type="secondary">自动滚动</Typography.Text>
          <Switch
            size="small"
            checked={follow}
            onChange={setFollow}
            aria-label="自动滚动执行日志"
          />
        </Space>
      </div>
      {error && (
        <Alert
          role="alert"
          type="error"
          message={error}
          action={<Button onClick={() => setRetry((old) => old + 1)}>重新读取</Button>}
        />
      )}
      <div
        ref={readable}
        hidden={Boolean(error)}
        className="execution-output-readable"
        aria-label="可读执行日志"
        tabIndex={0}
        onScroll={(event) => {
          const node = event.currentTarget;
          if (node.scrollHeight - node.scrollTop - node.clientHeight > 48) setFollow(false);
        }}
      >
        <ReadableExecutionLog
          key={query.trim() ? 'search' : 'all'}
          items={
            query.trim()
              ? items.filter((item) =>
                  `${item.title} ${item.body} ${item.input ?? ''}`
                    .toLocaleLowerCase()
                    .includes(query.trim().toLocaleLowerCase()),
                )
              : items
          }
          running={props.running}
          follow={follow}
          onFollowChange={setFollow}
        />
      </div>
    </section>
  );
}
