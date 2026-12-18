/** 首页会话侧栏；只读取本人会话，入口不改变业务权限，刷新与浏览器历史沿用会话URL。 */
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Input, Empty, Spin, theme } from 'antd';
import { MessageOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { MainbotSession } from '@c2k/contracts';
import { failureMessage, listMainbotSessions } from './api';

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
  }, [location.search, revision]);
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
            <Link
              key={item.id}
              to={`/home?session=${encodeURIComponent(item.id)}`}
              className={`mainbot-history-link${params.get('session') === item.id ? ' selected' : ''}`}
              aria-current={params.get('session') === item.id ? 'page' : undefined}
              onClick={props.onNavigate}
            >
              <MessageOutlined aria-hidden />
              <span>{item.title}</span>
            </Link>
          ))}
      </nav>
    </div>
  );
}
