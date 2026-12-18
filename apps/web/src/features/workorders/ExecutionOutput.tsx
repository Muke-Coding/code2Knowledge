/** 工单执行日志；按CLI原生结构化事件展示执行动态，不模拟终端或执行命令。 */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button } from 'antd';
import { executionEvents, failureMessage, ApiFailure, listDevices } from '../../api';
import { ExecutionLogReader, type ExecutionLogItem } from '../../execution-log-reader';
import ReadableExecutionLog from './ReadableExecutionLog';
/** 当前任务输出上下文；身份、归属及来源授权仍逐次由后端检查。 */
export interface Props {
  /** 当前驱动。 */ agent?: string;
  /** 仅有设备读取权时传入。 */ device?: string;
  /** 本次执行状态。 */ state?: string;
  /** 终态时间。 */ end?: string;
  /** 是否已有页签标题。 */ embedded?: boolean;
  /** 本次所选材料。 */ sources?: {
    /** 材料类型。 */
    kind: string;
  }[];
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
    [bytes, setBytes] = useState(0),
    [offline, setOffline] = useState(false),
    [recovering, setRecovering] = useState(false);
  const [items, setItems] = useState<ExecutionLogItem[]>([]);
  const running = useRef(props.running);
  running.current = props.running;
  useEffect(() => {
    setOffline(false);
    if (!props.device || !props.running) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    /** 仅依据设备服务返回的状态提示离线，不从日志静默推断。
     * @returns 本次状态检查完成
     */
    async function check() {
      try {
        const devices = await listDevices();
        if (live) setOffline(devices.some((d) => d.id === props.device && d.status !== 'ONLINE'));
      } catch {
        if (live) setOffline(false);
      } finally {
        if (live) timer = setTimeout(() => void check(), 5000);
      }
    }
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [props.device, props.running]);
  useEffect(() => {
    let active = true;
    let cursor = 0;
    let size = 0;
    let loading = false;
    let loaded = false;
    let finished = false;
    let timer: ReturnType<typeof setTimeout>;
    setError('');
    setRecovering(false);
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
        setRecovering(false);
        if (rows.some((row) => row.attemptId !== props.attemptId)) return;
        fullPage = rows.length === 200;
        let changed = false;
        for (const row of rows) {
          if (row.attemptId !== props.attemptId || row.sequence <= cursor) continue;
          const raw = Uint8Array.from(atob(row.data), (character) => character.charCodeAt(0));
          size += raw.length;
          changed = true;
          reader.push(row.stream, raw, row.createdAt);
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
          if (reason instanceof ApiFailure && (reason.status === 0 || reason.status >= 500)) {
            setRecovering(true);
            return;
          }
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
      {error ? (
        <Alert
          role="alert"
          type="error"
          message={error}
          action={<Button onClick={() => setRetry((old) => old + 1)}>重新读取</Button>}
        />
      ) : (
        <ReadableExecutionLog {...props} items={items} recovering={recovering} offline={offline} />
      )}
    </section>
  );
}
