/** 系统与仓库两级资源入口；系统列表进入所属仓库，目录可见不授予仓库读取或分析权限。 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Breadcrumb, Button, Skeleton, Select, Input } from 'antd';
import { DeploymentUnitOutlined, FolderOutlined } from '@ant-design/icons';
import type { CatalogSystem, Session } from '@c2k/contracts';
import { getSystem, listSystems, failureMessage } from '../../api';
import SourcesPage from './SourcesPage';
import SystemDirectory from './SystemDirectory';

/** 当前会话仅控制页面入口，关联仓库接口独立鉴权。 */
interface Props {
  /** 已认证企业身份，不含凭证。 */
  session: Session;
}
/** @param props 当前身份 @returns 系统目录或指定系统下的仓库列表，保留原有查询参数深链接 */
export default function SystemsPage(props: Props) {
  const [params, setParams] = useSearchParams();
  const systemId = params.get('system') ?? '';
  /** @param id 已选择系统UUID，空串表示系统目录 @returns 切换层级并清除前一层筛选，仓库范围仍由系统授权与角色动作共同决定 */
  function selectSystem(id: string): void {
    const next = new URLSearchParams();
    if (id) next.set('system', id);
    setParams(next);
  }
  if (
    !props.session.permissions.includes('source.read') ||
    ['knowledge', 'tasks'].includes(params.get('section') ?? '')
  )
    return <SystemDirectory session={props.session} />;
  if (!systemId) return <SystemDirectory session={props.session} onSelectSystem={selectSystem} />;
  return (
    <div className="system-split">
      {props.session.permissions.includes('catalog.read') && (
        <SystemSwitch systemId={systemId} onSelect={selectSystem} />
      )}
      <SystemSources
        key={systemId}
        session={props.session}
        systemId={systemId}
        onSelectSystem={selectSystem}
      />
    </div>
  );
}
/** 仓库子页上下文；选择系统仅改变路由，不授予仓库访问。 */
interface SystemSourcesProps extends Props {
  /** 当前系统UUID，不为空。 */
  systemId: string;
  /** 选择父层目录，空串表示系统列表。 */
  onSelectSystem: (id: string) => void;
}
/** @param props 当前系统与独立身份 @returns 实时系统元数据及受后端权限过滤的仓库分页 */
function SystemSources(props: SystemSourcesProps) {
  const { systemId, onSelectSystem } = props;
  const [system, setSystem] = useState<CatalogSystem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setSystem(null);
    setError('');
    getSystem(systemId)
      .then((value) => {
        if (active) setSystem(value);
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
  }, [systemId, revision]);
  return (
    <section aria-label="系统所属仓库">
      <Breadcrumb
        className="resource-hierarchy"
        aria-label="资源层级"
        items={[
          {
            title: (
              <Button type="link" onClick={() => onSelectSystem('')}>
                系统列表
              </Button>
            ),
          },
          {
            title: (
              <span>
                <DeploymentUnitOutlined aria-hidden />{' '}
                {loading ? '正在加载系统' : (system?.name ?? '已选系统')}
              </span>
            ),
          },
          {
            title: (
              <span>
                <FolderOutlined aria-hidden /> 仓库
              </span>
            ),
          },
        ]}
      />
      {error && (
        <Alert
          className="form-alert"
          type="warning"
          message={error}
          action={<Button onClick={() => setRevision((value) => value + 1)}>重试系统信息</Button>}
        />
      )}
      {loading ? (
        <Skeleton active />
      ) : (
        system && (
          <SourcesPage
            key={systemId}
            session={props.session}
            systemId={systemId}
            listTitle={system ? `${system.name} · 仓库` : '所属仓库'}
          />
        )
      )}
    </section>
  );
}
/** @param props 当前系统及选择操作 @returns 仓库页的同级系统切换，不改变业务工作区的筛选 */
function SystemSwitch(props: {
  /** 由路由指定的系统。 */
  systemId: string;
  /** 切换到获授权的目录。 */
  onSelect: (id: string) => void;
}) {
  const [rows, setRows] = useState<CatalogSystem[]>([]);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let live = true;
    void listSystems()
      .then((data) => {
        if (live) setRows(data);
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, [props.systemId]);
  if (!rows.some((row) => row.id === props.systemId)) return null;
  const matches = rows.filter((row) => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <nav aria-label="切换系统" className="system-switch">
      <Select
        aria-label="选择其他系统"
        showSearch
        optionFilterProp="label"
        value={props.systemId}
        onChange={props.onSelect}
        options={rows.map((row) => ({ value: row.id, label: row.name }))}
      />
      <div>
        <Input
          allowClear
          aria-label="筛选系统名称"
          placeholder="系统名称"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {matches.map((row) => (
          <button
            type="button"
            aria-current={row.id === props.systemId ? 'page' : undefined}
            key={row.id}
            onClick={() => props.onSelect(row.id)}
          >
            {row.name}
          </button>
        ))}
        {!matches.length && <p>无匹配系统</p>}
      </div>
    </nav>
  );
}
