/** 知识中心系统详情；聚合独立授权的成果、来源和任务，不因目录可见而继承内容权限。 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Descriptions, Skeleton } from 'antd';
import type { CatalogSystem, Session } from '@c2k/contracts';
import { failureMessage, getSystem } from '../../api';
import DetailPage from '../../shared/ui/DetailPage';
import SourcesPage from './SourcesPage';
import CandidatesPage from '../reviews/CandidatesPage';
import AnalysesPage from '../workorders/AnalysesPage';
/** 系统详情输入；来源和成果始终使用各自接口重新鉴权。 */
interface Props {
  /** 当前会话，不含设备凭证。 */
  session: Session;
  /** 显式选中的系统UUID，非空。 */
  systemId: string;
}
/** @param props 当前目录上下文 @returns 当前系统下独立鉴权的列表；目录无权时不加载关联内容 */
export default function SystemWorkspace(props: Props) {
  const [params] = useSearchParams();
  const [system, setSystem] = useState<CatalogSystem | null>(null),
    [error, setError] = useState(''),
    [revision, refresh] = useState(0);
  const permissions = props.session.permissions;
  const sections = [
    ...(permissions.includes('source.read') ? [{ key: 'sources', label: '代码与资料' }] : []),
    ...(permissions.includes('candidate.read') ? [{ key: 'knowledge', label: '知识成果' }] : []),
    ...(permissions.includes('analysis.read') ? [{ key: 'tasks', label: '相关任务' }] : []),
  ];
  const section =
    sections.find((item) => item.key === params.get('section'))?.key ?? sections[0]?.key;
  const nested =
    (section === 'knowledge' && !!params.get('candidate')) ||
    (section === 'tasks' && !!params.get('task'));
  // 切换目录或重试清空前一系统；目录撤权不保留旧子视图。
  useEffect(() => {
    let current = true;
    setSystem(null);
    setError('');
    getSystem(props.systemId)
      .then((value) => {
        if (current) setSystem(value);
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      });
    return () => {
      current = false;
    };
  }, [props.systemId, revision]);
  return (
    <DetailPage hideHeader={nested} title={system?.name ?? '系统详情'}>
      {error ? (
        <Alert
          role="alert"
          type="error"
          message={error}
          action={<Button onClick={() => refresh((value) => value + 1)}>重试</Button>}
        />
      ) : !system ? (
        <Skeleton active />
      ) : (
        <>
          <Descriptions
            style={{ display: nested ? 'none' : undefined }}
            className="system-summary"
            column={1}
            items={
              system.description
                ? [{ key: 'description', label: '系统描述', children: system.description }]
                : []
            }
          />
          {sections.length ? (
            <>
              {' '}
              <div key={`${system.id}-${section}`}>
                {section === 'knowledge' && (
                  <CandidatesPage session={props.session} systemId={system.id} />
                )}
                {section === 'sources' && (
                  <SourcesPage session={props.session} systemId={system.id} />
                )}
                {section === 'tasks' && (
                  <AnalysesPage session={props.session} systemId={system.id} />
                )}
              </div>
            </>
          ) : (
            <Alert type="info" message="当前仅有系统目录权限" />
          )}
        </>
      )}
    </DetailPage>
  );
}
