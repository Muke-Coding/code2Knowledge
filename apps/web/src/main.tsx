/** Web平台入口；浏览器会话控制受保护路由，客户端隐藏仅为体验，真正权限由每个Java接口实施。 */
import { SystemScopeProvider } from './features/systems/SystemScope';
import OperationNotice from './shared/ui/OperationNotice';
import {
  HomeOutlined,
  AppstoreOutlined,
  AuditOutlined,
  BookOutlined,
  CodeOutlined,
  DeploymentUnitOutlined,
  ExperimentOutlined,
  FileSearchOutlined,
  FileTextOutlined,
  FolderOutlined,
  LaptopOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  QuestionCircleOutlined,
  SettingOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { Session } from '@c2k/contracts';
import { Alert, Breadcrumb, Button, Menu, Spin, Tooltip, type MenuProps } from 'antd';
import { lazy, Suspense, useEffect, useState, type ReactNode, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import AppearanceProvider from './app/AppearanceProvider';
import WorkspaceTools from './app/WorkspaceTools';
import { ApiFailure, failureMessage, getSession, lockSession, logout } from './api';
import { pagePurposes } from './page-purposes';
import './styles.css';
import './workspace.css';
/** 锁屏独立按需加载；锁定后先卸载业务树，加载期间只显示无业务数据占位。 */
const ScopePicker = lazy(() => import('./features/systems/ScopePicker'));
const LockScreen = lazy(() => import('./features/identity/LockScreen'));
/** 登录表单独立按需加载；未认证时由无业务数据占位承接，避免表单依赖进入工作壳首包。 */
const LoginPage = lazy(() => import('./features/identity/LoginPage'));
const MainbotPage = lazy(() => import('./features/mainbot/MainbotPage'));
/** 首页侧栏独立加载，仅在已授权首页展示会话入口。 */
const MainbotNavigation = lazy(() => import('./features/mainbot/MainbotNavigation'));
const ModelsPage = lazy(() => import('./features/identity/ModelsPage'));
const KnowledgePage = lazy(() => import('./features/knowledge/KnowledgePage'));
const WorkordersPage = lazy(() => import('./features/workorders/WorkordersPage'));
const ProfilePage = lazy(() => import('./features/identity/ProfilePage'));
const MenusPage = lazy(() => import('./features/identity/MenusPage'));
const SystemsPage = lazy(() => import('./features/systems/SystemsPage'));
const DevicesPage = lazy(() => import('./features/devices/DevicesPage'));
const MembersPage = lazy(() => import('./features/identity/MembersPage'));
const ReviewsPage = lazy(() => import('./features/reviews/ReviewsPage'));
const CandidatesPage = lazy(() => import('./features/reviews/CandidatesPage'));
const AnalysesPage = lazy(() => import('./features/workorders/AnalysesPage'));
const TasksPage = lazy(() => import('./features/workorders/TasksPage'));
const SourcesPage = lazy(() => import('./features/systems/SourcesPage'));
const RolesPage = lazy(() => import('./features/identity/RolesPage'));
const DiagnosticPage = lazy(() => import('./features/devices/DiagnosticPage'));

/** 已注册页面的语义图标；按稳定路由绑定，菜单改名、排序或换分组不会丢失图标，尺寸与间距由Ant Design统一管理。 */
const navigationIcons: Record<string, ReactNode> = {
  '/home': <HomeOutlined aria-hidden />,
  '/workorders': <FileTextOutlined aria-hidden />,
  '/knowledge': <BookOutlined aria-hidden />,
  '/systems': <DeploymentUnitOutlined aria-hidden />,
  '/sources': <FolderOutlined aria-hidden />,
  '/candidates': <FileTextOutlined aria-hidden />,
  '/reviews': <AuditOutlined aria-hidden />,
  '/analyses': <CodeOutlined aria-hidden />,
  '/tasks': <FileSearchOutlined aria-hidden />,
  '/devices': <LaptopOutlined aria-hidden />,
  '/members': <UserOutlined aria-hidden />,
  '/roles': <TeamOutlined aria-hidden />,
  '/models': <ExperimentOutlined aria-hidden />,
  '/menus': <AppstoreOutlined aria-hidden />,
};

/** 服务端导航按目录聚合后的侧栏分组。 */
interface NavigationGroup {
  /** 固定目录标识。 */
  key: string;
  /** 企业配置的目录名称。 */
  title: string;
  /** 企业配置的目录排序。 */
  order: number;
  /** 当前可见页面，保持服务端组内排序。 */
  rows: Session['navigation'];
}
/** 页面在侧栏中的兼容路由；路由仍可访问，但不再暴露重复入口。 */
const sidebarHiddenPaths = new Set<string>();
/** @param navigation 服务端过滤后的导航 @returns 第一个可用且非兼容直达的页面路径 */
function preferredPath(navigation: Session['navigation']): string {
  return (
    navigation.find((item) => item.visible && !sidebarHiddenPaths.has(item.path))?.path ??
    '/no-access'
  );
}
/** @returns 视图过渡加载占位，不含前一身份数据。 */
function Loading() {
  return (
    <div className="page-loading" role="status" aria-label="正在加载">
      <Spin size="large" />
    </div>
  );
}
/** @returns 平台会话门禁与主导航，不为空。 */
function Workspace() {
  const [session, setSession] = useState<Session | null>(null);
  const [historyWidth, setHistoryWidth] = useState(() => {
    try {
      const value = Number(localStorage.getItem('c2k-history-width'));
      return Number.isFinite(value) && value >= 180 && value <= 420 ? value : 216;
    } catch {
      return 216;
    }
  });
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState('');
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(max-width: 850px)').matches);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 850px)').matches);
  const navigate = useNavigate();
  const location = useLocation();
  // 窄窗默认收起侧栏；断点只控制覆盖式侧栏宽度与选页后回收，不改变菜单或权限。
  useEffect(() => {
    const media = window.matchMedia('(max-width: 850px)');
    /** @returns 同步响应式导航形态，避免窄窗保留展开侧栏挤压主内容 */
    function sync(): void {
      setCompact(media.matches);
      setCollapsed(media.matches);
    }
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  // 首次恢复只认服务端会话；卸载后不接收结果，401事件清除整个受保护树及其列表状态。
  useEffect(() => {
    let active = true;
    getSession()
      .then((value) => {
        if (active) setSession(value);
      })
      .catch((reason) => {
        if (active && !(reason instanceof ApiFailure && [401, 423].includes(reason.status)))
          setError(failureMessage(reason));
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    /** @returns 清除已失效身份和界面，不保留旧成员数据。 */
    function expired(): void {
      setSession(null);
      setLocked(false);
      setError('');
      void navigate('/login', { replace: true });
    }
    /** @returns 立即卸载旧业务树，锁状态由服务器最小接口恢复 */
    function sessionLocked(): void {
      setLocked(true);
      setSession(null);
      setError('');
    }
    window.addEventListener('c2k-session-locked', sessionLocked);
    window.addEventListener('c2k-session-expired', expired);
    return () => {
      active = false;
      window.removeEventListener('c2k-session-expired', expired);
      window.removeEventListener('c2k-session-locked', sessionLocked);
    };
  }, [navigate]);
  const sessionId = session?.id;
  // 权限不写本地存储；15秒及窗口恢复重查，网络失败隐藏旧授权树，401统一清除身份。
  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    let pending = false;
    /** @returns 当前权限刷新完成；单飞避免慢响应覆盖新会话，失败不保留旧按钮和正文 */
    async function syncPermissions(): Promise<void> {
      if (pending) return;
      pending = true;
      try {
        const value = await getSession();
        if (active)
          setSession((old) =>
            old?.id === value.id && JSON.stringify(old) === JSON.stringify(value) ? old : value,
          );
      } catch (reason) {
        if (active) {
          setSession(null);
          if (!(reason instanceof ApiFailure && [401, 423].includes(reason.status)))
            setError(failureMessage(reason));
        }
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void syncPermissions();
    }, 15000);
    /** @returns 浏览器事件仅触发已有错误处理的单飞刷新，不把Promise交给事件分发器。 */
    function requestPermissionSync(): void {
      void syncPermissions();
    }
    window.addEventListener('focus', requestPermissionSync);
    window.addEventListener('c2k-permissions-changed', requestPermissionSync);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', requestPermissionSync);
      window.removeEventListener('c2k-permissions-changed', requestPermissionSync);
    };
  }, [sessionId]);
  /**
   * 登录成功时替换完整身份并进入目录，不恢复其他用户的深链接对象。
   * @param value 服务端公开会话，不为空。
   * @returns 路由切换完成，无业务返回。
   */
  function signedIn(value: Session): void {
    setLocked(false);
    setSession(value);
    setNotice('');
    setError('');
    void navigate(preferredPath(value.navigation), { replace: true });
  }
  /** @returns 安全退出完成；服务端失败时保留当前页面并给出可重试错误。 */
  async function signOut(): Promise<void> {
    setLeaving(true);
    setError('');
    try {
      await logout();
      setLocked(false);
      setSession(null);
      void navigate('/login', { replace: true });
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setLeaving(false);
    }
  }
  /** @returns 服务端确认后卸载业务视图，失败不伪装为已锁定 */
  async function lock(): Promise<void> {
    if (leaving) return;
    setLeaving(true);
    setError('');
    try {
      await lockSession();
      setLocked(true);
      setSession(null);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setLeaving(false);
    }
  }
  /** @param value 解锁后重新验证的身份 @returns 恢复当前路由，重新加载业务数据，不复用锁前组件 */
  function unlocked(value: Session): void {
    setError('');
    setSession(value);
    setLocked(false);
  }
  /** @returns 改密成功提示并进入登录；全部旧会话由认证版本在后端拒绝 */
  function passwordChanged(): void {
    setSession(null);
    setLocked(false);
    setNotice('密码已修改，请重新登录');
    void navigate('/login', { replace: true });
  }
  // 菜单项与路由使用同一权限条件；Menu负责焦点、方向键与选中态，链接保留浏览器原生打开行为。
  const visibleNavigation =
    session?.navigation.filter((item) => item.visible && !sidebarHiddenPaths.has(item.path)) ?? [];
  const home = preferredPath(session?.navigation ?? []);
  const currentPath = location.pathname.replace(/\/+$/, '') || '/';
  const current = session?.navigation.find((item) => item.path === currentPath);
  const currentGroup =
    currentPath === '/home'
      ? (current?.title ?? '首页')
      : currentPath === '/profile'
        ? '账户'
        : (current?.groupTitle ?? '访问权限');
  const currentPage = currentPath === '/profile' ? '个人中心' : (current?.title ?? '访问权限');
  // 目录顺序直接使用服务端配置；兼容页面已在服务端过滤，前端不再维护第二套分组白名单。
  const groupMap = new Map<string, NavigationGroup>();
  for (const item of visibleNavigation) {
    if (item.path === '/home') continue;
    const group = groupMap.get(item.group) ?? {
      key: item.group,
      title: item.groupTitle,
      order: item.groupOrder,
      rows: [],
    };
    group.rows.push(item);
    groupMap.set(item.group, group);
  }
  const navigationGroups = [...groupMap.values()].sort(
    (left, right) => left.order - right.order || left.key.localeCompare(right.key),
  );
  // 一级区域只聚合服务端已授权的菜单；企业自定义分组、名称、排序和隐藏配置仍由服务端决定。
  const mainbotEntry = visibleNavigation.find((item) => item.path === '/home');
  const areas = [
    ...(mainbotEntry
      ? [
          {
            key: 'home',
            title: mainbotEntry.title,
            icon: <HomeOutlined aria-hidden />,
            groups: [],
            path: mainbotEntry.path,
          },
        ]
      : []),
    {
      key: 'work',
      title: '工作台',
      icon: <ExperimentOutlined aria-hidden />,
      groups: navigationGroups.filter((group) => group.key === 'runtime' || group.key === 'review'),
    },
    {
      key: 'knowledge',
      title: '知识库',
      icon: <BookOutlined aria-hidden />,
      groups: navigationGroups.filter((group) => group.key === 'knowledge'),
    },
    {
      key: 'settings',
      title: '设置',
      icon: <SettingOutlined aria-hidden />,
      groups: navigationGroups.filter(
        (group) => !['runtime', 'review', 'knowledge'].includes(group.key),
      ),
    },
  ].filter((area) => area.key === 'home' || area.groups.length > 0);
  const activeArea = areas.find((area) =>
    area.key === 'home'
      ? currentPath === '/home'
      : currentPath !== '/home' && area.groups.some((group) => group.key === current?.group),
  );
  const menuItems: MenuProps['items'] = (activeArea?.groups ?? []).flatMap<
    NonNullable<MenuProps['items']>[number]
  >((group) => {
    const children = group.rows.flatMap((item) => {
      return [
        {
          key: item.path,
          icon: navigationIcons[item.path],
          label: (
            <NavLink
              to={item.path}
              onClick={() => {
                if (compact) setCollapsed(true);
              }}
            >
              {item.title}
            </NavLink>
          ),
        },
      ];
    });
    if (activeArea?.key === 'settings') {
      if (!children.length) return [];
      return [{ key: group.key, type: 'group', label: group.title, children }];
    }
    if (activeArea?.groups.length === 1 && group.title === activeArea.title) return children;
    return [{ key: group.key, type: 'group', label: group.title, children }];
  });
  /** @param path 固定受保护路由 @param element 对应已实现页面 @returns 按当前动作资格显示，菜单隐藏不撤销路由或接口权限 */
  function page(path: string, element: React.ReactNode): React.ReactNode {
    return session?.navigation.some((item) => item.path === path) ? (
      element
    ) : (
      <Navigate to="/no-access" replace />
    );
  }
  if (checking) return <Loading />;
  if (locked)
    return (
      <Suspense fallback={<Loading />}>
        <LockScreen
          onUnlocked={unlocked}
          onSignedOut={() => {
            setLocked(false);
            setSession(null);
            void navigate('/login', { replace: true });
          }}
        />
      </Suspense>
    );
  if (!session)
    return (
      <>
        {notice && (
          <OperationNotice
            className="connection-error"
            role="status"
            type="success"
            message={notice}
          />
        )}
        {error && (
          <Alert
            className="connection-error"
            role="alert"
            type="error"
            message={error}
            action={<Button onClick={() => window.location.reload()}>重试连接</Button>}
          />
        )}
        <Suspense fallback={<Loading />}>
          <LoginPage onLogin={signedIn} />
        </Suspense>
      </>
    );
  const routeContent = (
    <Suspense fallback={<Loading />}>
      <Routes key={session.id + session.permissions.join(',')}>
        <Route path="/home" element={page('/home', <MainbotPage session={session} />)} />
        <Route
          path="/knowledge"
          element={page('/knowledge', <KnowledgePage session={session} />)}
        />
        <Route
          path="/workorders"
          element={page('/workorders', <WorkordersPage session={session} />)}
        />
        <Route path="/profile" element={<ProfilePage onPasswordChanged={passwordChanged} />} />
        <Route path="/models" element={page('/models', <ModelsPage />)} />
        <Route path="/menus" element={page('/menus', <MenusPage session={session} />)} />
        <Route
          path="/candidates"
          element={page('/candidates', <CandidatesPage session={session} />)}
        />
        <Route path="/reviews" element={page('/reviews', <ReviewsPage session={session} />)} />
        <Route path="/systems" element={page('/systems', <SystemsPage session={session} />)} />
        <Route path="/analyses" element={page('/analyses', <AnalysesPage session={session} />)} />
        <Route path="/tasks" element={page('/tasks', <TasksPage session={session} />)} />
        <Route path="/sources" element={page('/sources', <SourcesPage session={session} />)} />
        <Route path="/roles" element={page('/roles', <RolesPage session={session} />)} />
        <Route path="/devices" element={page('/devices', <DevicesPage session={session} />)} />
        <Route path="/members" element={page('/members', <MembersPage session={session} />)} />
        <Route
          path="/no-access"
          element={
            session.navigation.length ? (
              <Navigate to={home} replace />
            ) : (
              <Alert
                type="info"
                message="当前没有可访问的页面"
                description="请联系管理员分配角色。"
              />
            )
          }
        />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Routes>
    </Suspense>
  );
  return (
    <SystemScopeProvider key={session.id} account={session.id}>
      <div
        style={{ '--history-width': `${historyWidth}px` } as CSSProperties}
        className={`workspace${collapsed ? ' workspace-collapsed' : ''}${currentPath === '/home' ? ' workspace-home' : ''}`}
      >
        <a className="skip-link" href="#workspace-main">
          跳转到主内容
        </a>
        <aside className="area-rail" aria-label="业务区域">
          <NavLink to={home} className="rail-brand" aria-label="Code2Knowledge">
            <img src="/logo.svg" width="28" height="28" alt="" />
          </NavLink>
          <Menu
            mode="inline"
            inlineCollapsed
            onClick={({ key }) => {
              const area = areas.find((item) => item.key === key);
              if (area) {
                setCollapsed(false);
                void navigate(area.key === 'home' ? '/home' : area.groups[0]!.rows[0]!.path);
              }
            }}
            selectedKeys={activeArea ? [activeArea.key] : []}
            items={areas.map((area) => ({
              key: area.key,
              icon: area.icon,
              label: area.title,
              title: area.title,
            }))}
          />
        </aside>
        <aside className="sidebar">
          {currentPath === '/home' && current ? (
            <>
              <Suspense fallback={<Spin size="small" />}>
                <MainbotNavigation
                  onNavigate={() => {
                    if (compact) setCollapsed(true);
                  }}
                />
              </Suspense>
              {!compact && (
                <div
                  className="mainbot-history-resizer"
                  role="separator"
                  aria-label="调整历史会话栏宽度"
                  aria-orientation="vertical"
                  aria-valuemin={180}
                  aria-valuemax={420}
                  aria-valuenow={historyWidth}
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const width =
                      event.key === 'Home'
                        ? 180
                        : event.key === 'End'
                          ? 420
                          : Math.max(
                              180,
                              Math.min(420, historyWidth + (event.key === 'ArrowRight' ? 16 : -16)),
                            );
                    setHistoryWidth(width);
                    try {
                      localStorage.setItem('c2k-history-width', String(width));
                    } catch {
                      /* 存储不可用时保留本页宽度。 */
                    }
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    const left =
                      event.currentTarget.parentElement?.getBoundingClientRect().left ?? 64;
                    setHistoryWidth(Math.max(180, Math.min(420, event.clientX - left)));
                  }}
                  onPointerUp={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    event.currentTarget.releasePointerCapture(event.pointerId);
                    try {
                      localStorage.setItem('c2k-history-width', String(historyWidth));
                    } catch {
                      /* 不影响拖拽。 */
                    }
                  }}
                />
              )}
            </>
          ) : (
            <>
              <div className="sidebar-heading">{activeArea?.title ?? '账户'}</div>
              <nav aria-label="主导航">
                <Menu mode="inline" selectedKeys={[currentPath]} items={menuItems} />
              </nav>
            </>
          )}
        </aside>
        <div className="workspace-body">
          <header className="workspace-topbar">
            <Button
              type="text"
              aria-label={collapsed ? '展开导航' : '收起导航'}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((value) => !value)}
            />
            <Breadcrumb
              className="workspace-breadcrumb"
              aria-label="当前位置"
              items={
                currentGroup === currentPage
                  ? [{ title: currentGroup }]
                  : [{ title: currentGroup }, { title: currentPage }]
              }
            />
            {pagePurposes[currentPath] && (
              <Tooltip title={pagePurposes[currentPath]} trigger={['hover', 'focus']}>
                <Button
                  className="page-purpose"
                  type="text"
                  size="small"
                  aria-label="查看页面用途"
                  icon={<QuestionCircleOutlined aria-hidden />}
                />
              </Tooltip>
            )}
            {current && ['/knowledge', '/reviews', '/workorders'].includes(current.path) && (
              <Suspense fallback={null}>
                <ScopePicker session={session} />
              </Suspense>
            )}
            <WorkspaceTools
              session={session}
              busy={leaving}
              onProfile={() => void navigate('/profile')}
              onLock={lock}
              onLogout={signOut}
            />
          </header>
          <main id="workspace-main" className="workspace-main" tabIndex={-1}>
            {error && <Alert role="alert" type="error" message={error} className="form-alert" />}
            {routeContent}
          </main>
        </div>
      </div>
    </SystemScopeProvider>
  );
}
/** @returns 路由根；诊断页独立存在，不作为认证成功依据。 */
function App() {
  return (
    <AppearanceProvider>
      <BrowserRouter>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/diagnostics" element={<DiagnosticPage />} />
            <Route path="*" element={<Workspace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AppearanceProvider>
  );
}
const root = document.getElementById('root');
if (!root) throw new Error('缺少Web挂载节点');
createRoot(root).render(<App />);
