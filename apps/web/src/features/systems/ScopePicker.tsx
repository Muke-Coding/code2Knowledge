/** 按当前业务页面的读取权限列出可选择的系统。 */
import { useEffect, useState } from 'react';
import { useSystemScope } from './SystemScope';
import { useLocation } from 'react-router-dom';
import { Select, Button } from 'antd';
import { DeploymentUnitOutlined } from '@ant-design/icons';
import type { Session, CatalogSystem } from '@c2k/contracts';
import { listKnowledgeSystems, listSystems, listMainbotSystems } from '../../api';

/** @param props 当前登录身份 @returns 仅列表使用全局选择器，详情和会话固定其原始对象。 */
export default function ScopePicker(props: {
  /** 后端返回的授权快照。 */
  session: Session;
}) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const { systemId, choose } = useSystemScope();
  const path = location.pathname.replace(/\/+$/, '');
  const visible =
    ['/workorders', '/knowledge', '/reviews'].includes(path) &&
    !['collection', 'workorder', 'review', 'candidateId'].some((k) => params.get(k)) &&
    params.get('mode') !== 'new';
  const knowledge = path === '/knowledge' && props.session.permissions.includes('knowledge.read');
  const catalog = props.session.permissions.includes('catalog.read');
  const bot = props.session.permissions.includes('mainbot.use');
  const [items, setItems] = useState<CatalogSystem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setItems([]);
    setError(false);
    setLoading(false);
    if (!visible || (!knowledge && !catalog && !bot)) return;
    setLoading(true);
    void (knowledge ? listKnowledgeSystems() : catalog ? listSystems() : listMainbotSystems())
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [visible, knowledge, catalog, bot, path, retry, props.session.permissions]);
  if (!visible || (!systemId && !knowledge && !catalog && !bot)) return null;
  if (error && !systemId)
    return (
      <Button size="small" onClick={() => setRetry((n) => n + 1)}>
        重试加载系统
      </Button>
    );
  return (
    <Select
      aria-label="工作区系统"
      className="workspace-scope"
      showSearch
      optionFilterProp="label"
      prefix={<DeploymentUnitOutlined aria-hidden />}
      loading={loading}
      value={systemId}
      onChange={choose}
      options={[
        { value: '', label: '全部系统' },
        ...(systemId && !items.some((row) => row.id === systemId)
          ? [{ value: systemId, label: loading ? '加载中' : '系统不可用', disabled: true }]
          : []),
        ...items.map((row) => ({ value: row.id, label: row.name })),
      ]}
    />
  );
}
