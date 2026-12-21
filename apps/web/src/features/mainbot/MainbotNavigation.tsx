/** 首页会话侧栏；只读取本人会话，入口不改变业务权限，刷新与浏览器历史沿用会话URL。 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Input, Empty, Spin, theme } from 'antd';
import DeleteConfirm from '../../shared/ui/DeleteConfirm';
import { DeleteOutlined, MessageOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { MainbotSession } from '@c2k/contracts';
import { deleteMainbotSession, failureMessage, listMainbotSessions } from '../../api';

/** @param props 窄屏跳转后关闭导航 @returns 首页独有的新建对话和本人历史，不展示其他工作台页面 */
export default function MainbotNavigation(props: {
  /** 会话切换后收起窄屏导航。 */
  onNavigate: () => void;
}) {
  const { token } = theme.useToken();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [sessions, setSessions] = useState<MainbotSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState('');
  const restoredInitialSession = useRef(false);
  /** @param id 已确认的本人会话 @returns 成功后刷新侧栏，仅删除仍在浏览的会话时重置对话。 */
  async function remove(id: string) {
    if (deleting) return;
    setDeleting(id);
    try {
      await deleteMainbotSession(id);
      setSessions((rows) => rows.filter((row) => row.id !== id));
      setRevision((n) => n + 1);
      if (
        window.location.pathname === '/home' &&
        new URLSearchParams(window.location.search).get('session') === id
      ) {
        void navigate('/home', { replace: true, state: { mainbotNew: crypto.randomUUID() } });
        props.onNavigate();
      }
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setDeleting('');
    }
  }
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    /** @returns 刷新服务端本人会话；读取失败立即清空旧内容，避免失权后保留历史 */
    async function refresh(): Promise<void> {
      try {
        const value = await listMainbotSessions();
        if (active) {
          setSessions(value);
          setError('');
          // 首页首次打开时恢复最近一次会话；显式点击“新建对话”时保留空白上下文。
          if (
            !restoredInitialSession.current &&
            !params.get('session') &&
            !location.state?.mainbotNew &&
            value.length > 0
          ) {
            restoredInitialSession.current = true;
            void navigate(`/home?session=${encodeURIComponent(value[0]!.id)}`, { replace: true });
          } else if (!restoredInitialSession.current) {
            restoredInitialSession.current = true;
          }
        }
      } catch (reason) {
        if (active) {
          setSessions([]);
          setError(failureMessage(reason));
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [location.search, location.state?.mainbotNew, navigate, params, revision]);
  return (
    <div
      className="mainbot-navigation"
      style={{ fontFamily: token.fontFamily, fontSize: token.fontSize }}
    >
      <Button
        icon={<PlusOutlined />}
        aria-label="新建对话"
        block
        onClick={() => {
          void navigate('/home', { state: { mainbotNew: crypto.randomUUID() } });
          props.onNavigate();
        }}
      >
        新建对话
      </Button>
      <div className="mainbot-history-heading">
        <span>历史会话</span>
        <Button
          type="text"
          size="small"
          icon={<ReloadOutlined />}
          aria-label="刷新会话"
          onClick={() => setRevision((value) => value + 1)}
        />
      </div>
      {sessions.length > 0 && (
        <Input
          allowClear
          aria-label="搜索历史会话"
          placeholder="搜索历史会话"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {error && <Alert type="error" message={error} />}
      {loading ? (
        <Spin size="small" />
      ) : !sessions.length && !error ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话" />
      ) : null}
      <nav aria-label="会话导航">
        {sessions
          .filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase()))
          .map((item) => (
            <div className="history-row" key={item.id}>
              <Link
                to={`/home?session=${encodeURIComponent(item.id)}`}
                className={`mainbot-history-link${params.get('session') === item.id ? ' selected' : ''}`}
                aria-current={params.get('session') === item.id ? 'page' : undefined}
                onClick={props.onNavigate}
              >
                <MessageOutlined aria-hidden />
                <span>{item.title}</span>
              </Link>
              {!['RUNNING', 'QUEUED'].includes(item.state) && (
                <DeleteConfirm
                  name={item.title}
                  description="删除后无法恢复，待确认操作将失效。已创建的工单不受影响。"
                  onConfirm={() => remove(item.id)}
                >
                  <Button
                    type="text"
                    danger
                    size="small"
                    className="history-delete"
                    icon={<DeleteOutlined />}
                    aria-label={`删除会话：${item.title}`}
                    loading={deleting === item.id}
                    disabled={Boolean(deleting)}
                  />
                </DeleteConfirm>
              )}
            </div>
          ))}
      </nav>
    </div>
  );
}
