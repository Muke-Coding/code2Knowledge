/** 执行时间线，按观察到的事件组织，所有渲染、搜索和导出均限定在本次授权的记录。 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, memo, type ReactNode } from 'react';
import { Button, Dropdown, Input, App, Tooltip } from 'antd';
import {
  CheckCircleFilled,
  LoadingOutlined,
  WarningOutlined,
  RightOutlined,
  DownOutlined,
  UpOutlined,
  FullscreenOutlined,
  FullscreenExitOutlined,
  MoreOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import Markdown from 'react-markdown';
import gfm from 'remark-gfm';
import List, { type ListRef } from 'rc-virtual-list';
import type { Props } from './ExecutionOutput';
import type { ExecutionLogItem as Item } from '../../execution-log-reader';
import {
  timeline,
  stages,
  duration,
  stamp,
  record,
  category,
  title,
} from '../../execution-timeline';
import '../../execution-timeline.css';
/** @param body 已授权正文，禁用远程资源及可点击链接。 */
const Body = memo(function Body({
  body,
}: {
  /** 已授权的正文。 */
  body: string;
}) {
  return (
    <div className="activity-prose">
      <Markdown
        skipHtml
        remarkPlugins={[gfm]}
        components={{
          img: () => null,
          a: ({ children }) => <span>{children}</span>,
          input: () => null,
        }}
      >
        {body}
      </Markdown>
    </div>
  );
});
/** @param at 事件时间 @returns 具有日期与时区的紧凑时间 */
function clock(at?: number) {
  return at ? <time title={stamp(at) + ' +08:00'}>{stamp(at).slice(11)}</time> : null;
}
/** @param props 本次尝试任务与日志连接状态 @returns 可展开的线性活动流 */
export default function ReadableExecutionLog(
  props: Props & {
    /** 当前已授权事件。 */ items: Item[];
    /** 设备离线状态。 */ offline: boolean;
    /** 日志连接恢复状态。 */ recovering: boolean;
  },
) {
  const { notification } = App.useApp();
  const { items, running, agent, state } = props;
  const [query, search] = useState(''),
    [hit, select] = useState(0),
    [follow, setFollow] = useState(true),
    [seen, read] = useState(0),
    [manual, setManual] = useState<Record<string, boolean>>({}),
    [all, setAll] = useState<boolean>(),
    [full, fullscreen] = useState(false),
    [height, resize] = useState(innerHeight),
    [now, tick] = useState(Date.now);
  const scrollTop = useRef(0);
  const root = useRef<HTMLDivElement>(null),
    list = useRef<ListRef>(null);
  const q = query.trim().toLowerCase();
  const parts = useMemo(() => timeline(items), [items]);
  const label =
    agent === 'claude'
      ? 'Claude Code'
      : agent === 'codex'
        ? 'Codex'
        : agent === 'opencode'
          ? 'OpenCode'
          : 'Agent';
  const last = parts.at(-1),
    start = items[0]?.at,
    finish = running ? now : Date.parse(props.end ?? '') || items.at(-1)?.updated;
  const tokens = items.reduce((sum, i) => sum + (i.tokens ?? 0), 0);
  const latest = items.reduce((n, i) => Math.max(n, i.updated ?? 0), 0);
  const busy = last?.entries.find((i) => i.kind === 'tool' && i.state === 'running');
  useEffect(() => {
    /** 同步视口高度。 @returns 无 */
    const change = () => resize(innerHeight);
    /** 同步浏览器全屏状态。 @returns 无 */
    const toggle = () => fullscreen(document.fullscreenElement === root.current);
    window.addEventListener('resize', change);
    document.addEventListener('fullscreenchange', toggle);
    const timer = running ? setInterval(() => tick(Date.now()), 1000) : undefined;
    return () => {
      clearInterval(timer);
      window.removeEventListener('resize', change);
      document.removeEventListener('fullscreenchange', toggle);
    };
  }, [running]);
  /** 暂停跟随时保存阅读位置对应的事件计数。 @returns 无 */
  function pause() {
    if (follow) {
      read(items.length);
      setFollow(false);
    }
  }
  /** @param key 行标识 @param open 默认展开状态 @param content 摘要 @returns 可键盘操作的标题 */
  function toggle(key: string, open: boolean, content: ReactNode) {
    return (
      <button
        type="button"
        className="activity-toggle"
        aria-expanded={open}
        onClick={() => {
          pause();
          setManual((old) => ({ ...old, [key]: !open }));
        }}
      >
        <RightOutlined className="activity-chevron" />
        {content}
      </button>
    );
  }
  const rows: {
    /** 稳定行键。 */ id: string;
    /** 渲染内容。 */ node: ReactNode;
    /** 行类别样式。 */ style: string;
  }[] = [];
  const matches: number[] = [];
  /** @param id 稳定行键 @param node 当前内容 @param style 行类别 @returns 无；追加当前渲染行 */
  function add(id: string, node: ReactNode, style = '') {
    rows.push({ id, node, style });
  }
  let day = '';
  for (const [p, part] of parts.entries()) {
    const { entries, index, id } = part;
    const at = entries[0]?.at;
    const current = part === last;
    const done = !current || state === 'SUCCEEDED';
    const failed = current && ['FAILED', 'EXPIRED'].includes(state ?? '');
    const next = parts[p + 1]?.entries[0]?.at ?? finish;
    const open = manual[id] ?? all ?? current;
    const selected = q ? entries.filter((i) => record(i).toLowerCase().includes(q)) : entries;
    if (!selected.length) continue;
    const count = props.sources?.filter((s) => s.kind === 'REPOSITORY').length ?? 0;
    if (!q)
      add(
        id,
        toggle(
          id,
          open,
          <>
            <span className="activity-dot">
              {done ? (
                <CheckCircleFilled />
              ) : failed ? (
                <WarningOutlined />
              ) : running ? (
                <LoadingOutlined />
              ) : (
                '○'
              )}
            </span>
            <strong>{stages[index]}</strong>
            {index === 1 && props.sources?.length ? (
              <small>
                {count} 个仓库 · {props.sources.length - count} 份资料
              </small>
            ) : null}
            {failed && <small>最后记录阶段</small>}
            <span className="activity-gap" />
            {at && next ? <small>{duration(next - at)}</small> : null}
            {clock(at)}
          </>,
        ),
        `stage ${done ? 'done' : failed ? 'failed' : 'active'}`,
      );
    if (!open && !q) continue;
    let author = true;
    for (let n = 0; n < selected.length; n++) {
      const i = selected[n]!;
      const date = stamp(i.at).slice(0, 10);
      if (day && date && day !== date) add('day' + i.id, date, 'date');
      if (date) day = date;
      if (q) {
        const text = record(i);
        let pos = 0;
        const bits: ReactNode[] = [];
        const lower = text.toLowerCase();
        let k = lower.indexOf(q);
        while (k >= 0) {
          bits.push(
            text.slice(pos, k),
            <mark key={k} className={hit === matches.length ? 'selected' : ''}>
              {text.slice(k, k + q.length)}
            </mark>,
          );
          matches.push(rows.length);
          pos = k + q.length;
          k = lower.indexOf(q, pos);
        }
        bits.push(text.slice(pos));
        add(i.id, <pre>{bits}</pre>);
        continue;
      }
      if (
        i.tokens !== undefined ||
        i.title === 'ACP 会话已就绪' ||
        (i.kind === 'runtime' && title(i).includes('等待Agent输出') && entries.length > 1)
      )
        continue;
      if (i.kind === 'message') {
        if (!i.body.trim()) continue;
        add(
          i.id,
          <>
            {author && (
              <div className="activity-author">
                {(agent === 'claude' || agent === 'codex') && (
                  <img src={`/agents/${agent}.svg`} alt="" />
                )}
                {label}
                {clock(i.at)}
              </div>
            )}
            <Body body={i.body} />
          </>,
          'message',
        );
        author = false;
        continue;
      }
      if (i.kind === 'runtime' || i.kind === 'notice') {
        add(
          i.id,
          <div className="activity-info">
            <span>{title(i)}</span>
            {clock(i.at)}
          </div>,
        );
        continue;
      }
      if (i.kind === 'tool' && i.state === 'done') {
        let end = n;
        while (end + 1 < selected.length) {
          const a = selected[end + 1]!;
          if (
            a.kind !== 'tool' ||
            a.state !== 'done' ||
            category(a) !== category(i) ||
            stamp(a.at).slice(0, 10) !== date
          )
            break;
          end++;
        }
        if (end > n) {
          const key = 'group' + i.id;
          const show = manual[key] ?? all ?? false;
          const until = selected[end]?.updated;
          add(
            key,
            toggle(
              key,
              show,
              <>
                <b>{category(i)}</b>
                <small>{end - n + 1} 次</small>
                <span className="activity-gap" />
                {until && i.at && until > i.at ? <small>{duration(until - i.at)}</small> : null}
                {clock(i.at)}
              </>,
            ),
            'group',
          );
          if (!show) {
            n = end;
            continue;
          }
          for (let x = n; x <= end; x++) entry(selected[x]!);
          n = end;
          continue;
        }
      }
      entry(i);
    }
  }
  /** @param i 工具、思考或诊断条目，错误仅表示该操作失败 @returns 无；追加条目渲染行 */
  function entry(i: Item) {
    const error = i.state === 'error',
      active = i.state === 'running' && running && i.kind === 'tool';
    const show = manual[i.id] ?? all ?? (active || i.kind === 'error' || i.kind === 'plain');
    add(
      i.id,
      <>
        {toggle(
          i.id,
          show,
          <>
            {error ? <WarningOutlined /> : active ? <LoadingOutlined /> : null}
            <b>{i.title}</b>
            {error ? '失败' : active ? '进行中' : ''}
            <span className="execution-log-input">{i.input}</span>
            <span className="activity-gap" />
            {i.at && i.updated && i.updated > i.at ? (
              <small>{duration(i.updated - i.at)}</small>
            ) : null}
            {clock(i.at)}
          </>,
        )}
        {show && (!active || i.body) && (
          <pre>{i.body || (error ? '设备未返回详细原因' : '暂无结果正文')}</pre>
        )}
      </>,
      `execution-log-item ${error ? 'warning' : ''}`,
    );
  }
  if (
    !q &&
    running &&
    last &&
    !busy &&
    last.index === 3 &&
    latest &&
    now - latest >= 5000 &&
    !props.offline &&
    !props.recovering
  )
    add(
      'waiting',
      <>
        等待 {label} 响应 · 上次输出 {duration(now - latest)} 前
      </>,
      'waiting',
    );
  if (!q && running && last)
    for (let n = last.index + 1; n < stages.length; n++)
      add(
        'future' + n,
        <>
          <span className="activity-dot">○</span>
          {stages[n]}
        </>,
        'stage future',
      );
  const target = q ? matches[hit] : follow ? rows.length - 1 : undefined;
  useLayoutEffect(() => {
    if (target === undefined || target < 0) return;
    list.current?.scrollTo({ index: target, align: q ? 'top' : 'bottom' });
    if (q)
      requestAnimationFrame(() =>
        root.current?.querySelector('mark.selected')?.scrollIntoView({ block: 'nearest' }),
      );
  }, [target, items, q, hit, full, height, follow]);
  /** @param key 更多菜单动作；导出前重新确认尝试访问权。 @returns 操作完成，失败时显示通知 */
  async function action(key: string) {
    if (key === 'expand' || key === 'collapse') {
      pause();
      setAll(key === 'expand');
      setManual({});
      return;
    }
    try {
      const { executionEvents } = await import('../../api');
      await executionEvents(props.taskId, 0, props.attemptId);
      if (!root.current) return;
      const text = items.map(record).join('\n');
      if (key === 'copy') {
        await navigator.clipboard.writeText(text);
        notification.success({ message: '执行记录已复制', duration: 5 });
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      link.download = `execution-${props.attemptId}.txt`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      notification.error({ message: '操作失败，请检查访问权限或浏览器设置', duration: 5 });
    }
  }
  return (
    <div className="activity" ref={root}>
      <div className="activity-bar">
        {(!props.embedded || full) && <strong>执行过程</strong>}
        {start && finish ? <small>耗时 {duration(finish - start)}</small> : null}
        {items.some((i) => i.tokens !== undefined) && (
          <small title="仅统计已报告用量的轮次">Token {tokens.toLocaleString()}</small>
        )}
        <span className="activity-gap" />
        <Input
          type="search"
          prefix={<SearchOutlined />}
          allowClear
          aria-label="搜索执行日志"
          placeholder="搜索记录"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            select(0);
            pause();
          }}
          onPressEnter={(e) => {
            if (matches.length)
              select((hit + (e.shiftKey ? -1 : 1) + matches.length) % matches.length);
          }}
        />
        {q && (
          <>
            <small>
              {matches.length ? hit + 1 : 0}/{matches.length}
            </small>
            {[-1, 1].map((d) => (
              <Button
                type="text"
                key={d}
                disabled={!matches.length}
                aria-label={d < 0 ? '上一处' : '下一处'}
                icon={d < 0 ? <UpOutlined /> : <DownOutlined />}
                onClick={() => select((hit + d + matches.length) % matches.length)}
              />
            ))}
          </>
        )}
        <Button
          type="text"
          aria-label={full ? '退出全屏' : '全屏'}
          icon={full ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
          onClick={() =>
            void (full ? document.exitFullscreen() : root.current?.requestFullscreen())?.catch(() =>
              notification.error({ message: '浏览器不支持全屏', duration: 5 }),
            )
          }
        />
        <Dropdown
          getPopupContainer={() => root.current!}
          menu={{
            items: [
              { key: 'expand', label: '展开全部', disabled: !!q },
              { key: 'collapse', label: '折叠全部', disabled: !!q },
              { key: 'copy', label: '复制执行记录' },
              { key: 'download', label: '下载执行记录' },
            ],
            onClick: ({ key }) => void action(key),
          }}
          trigger={['click']}
        >
          <Button type="text" aria-label="更多操作" icon={<MoreOutlined />} />
        </Dropdown>
      </div>
      {(props.recovering || props.offline) && (
        <div role="status" className="warning">
          {props.recovering ? '日志连接恢复中' : '设备连接中断'}
        </div>
      )}
      <div
        aria-label="可读执行日志"
        className="activity-list"
        tabIndex={0}
        onWheel={(e) => {
          if (e.deltaY < 0) pause();
        }}
        onTouchMove={pause}
        onKeyDown={(e) => {
          if (['PageUp', 'ArrowUp', 'Home'].includes(e.key)) pause();
        }}
      >
        {rows.length ? (
          <List
            ref={list}
            data={rows}
            itemKey="id"
            itemHeight={32}
            height={Math.max(240, height - (full ? 86 : 332))}
            fullHeight={false}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (
                el.scrollTop + el.clientHeight < el.scrollHeight - 60 &&
                el.scrollTop < scrollTop.current
              )
                pause();
              scrollTop.current = el.scrollTop;
            }}
          >
            {(row) => <div className={'activity-row ' + row.style}>{row.node}</div>}
          </List>
        ) : (
          <div className="activity-empty">
            {q ? '没有匹配的记录' : running ? '等待设备领取任务' : '暂无执行日志'}
          </div>
        )}
      </div>
      {!follow && (
        <Tooltip title="恢复自动跟随">
          <Button
            aria-label={items.length > seen ? `${items.length - seen} 条新消息` : '回到最新'}
            className="activity-follow"
            shape="round"
            icon={<DownOutlined />}
            onClick={() => {
              search('');
              setFollow(true);
              setManual({});
              setAll(undefined);
            }}
          >
            {items.length > seen ? `${items.length - seen} 条新消息` : '回到最新'}
          </Button>
        </Tooltip>
      )}
    </div>
  );
}
