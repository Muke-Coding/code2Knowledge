/** 审核后的显式发布动作；固定所属系统知识库，后台构建完成才激活，不自动共享候选原包。 */
import OperationNotice from '../../shared/ui/OperationNotice';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Form, Input, Modal, Select, Tag } from 'antd';
import type { KnowledgeCollection, KnowledgeRelease, Workorder } from '@c2k/contracts';
import {
  ApiFailure,
  knowledgePackages,
  type KnowledgePackage,
  failureMessage,
  getKnowledge,
  publicationTarget,
  listSystems,
  publishKnowledge,
  knowledgeReleases,
} from '../../api';
/** 已确认审核上下文，不替代服务端候选和审核门禁。 */
interface Props {
  /** 已确认审核UUID。 */
  reviewId: string;
  /** 增量与校准绑定的原包，禁止跨包发布。 */ fixedPackageId?: string;
  /** 父工单已知在途发布时禁止新申请，刷新后也不恢复可点击入口。 */
  pending?: boolean;
  /** 发布请求成功后的服务端构建状态；可选回调用于父工单同步生命周期，不代表排队即完成。 */
  onStateChange?: (state: Workorder['publicationState']) => void;
}
/** @param props 本次确定的审核对象 @returns 固定系统归属与排队结果；网络重试由知识库/候选/审核键幂等 */
export default function PublishKnowledge(props: Props) {
  const [legacy, setLegacy] = useState(false);
  const [legacySystems, setLegacySystems] = useState<import('@c2k/contracts').CatalogSystem[]>([]);
  const [legacySystem, setLegacySystem] = useState<string>();
  const [selectedCollection, setSelectedCollection] = useState<KnowledgeCollection | null>(null);
  const [packages, setPackages] = useState<KnowledgePackage[]>([]);
  const [selectedPackageId, setPackageId] = useState('');
  const packageId = props.fixedPackageId || selectedPackageId;
  const [packagesReady, setPackagesReady] = useState(false);
  const [packageName, setPackageName] = useState('');
  const [open, setOpen] = useState(false),
    [collectionId, setCollectionId] = useState<string>(),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<KnowledgeRelease | null>(null);
  useEffect(() => {
    if (!collectionId || !open) return;
    let active = true;
    setPackages([]);
    setPackagesReady(false);
    knowledgePackages(collectionId)
      .then((rows) => {
        if (active) {
          setPackages(rows);
          if (props.fixedPackageId && !rows.some((row) => row.id === props.fixedPackageId)) {
            setError('原知识包已变更，请重新检查更新');
            return;
          }
          setPackagesReady(true);
        }
      })
      .catch((reason) => {
        if (active) {
          setPackages([]);
          setError(failureMessage(reason));
        }
      });
    return () => {
      active = false;
    };
  }, [collectionId, open, props.fixedPackageId]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    setCollectionId(undefined);
    setSelectedCollection(null);
    setLoading(true);
    setLegacy(false);
    publicationTarget(props.reviewId)
      .then((value) => {
        if (current) {
          setCollectionId(value.id);
          setSelectedCollection(value);
        }
      })
      .catch((reason) => {
        if (current) {
          if (
            reason instanceof ApiFailure &&
            reason.status === 409 &&
            reason.code === 'SYSTEM_REQUIRED'
          ) {
            setLegacy(true);
            void listSystems()
              .then((rows) => {
                if (current) setLegacySystems(rows);
              })
              .catch((error) => {
                if (current) setError(failureMessage(error));
              });
          } else setError(failureMessage(reason));
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [open, props.reviewId]);
  useEffect(() => {
    if (!result || !['QUEUED', 'BUILDING'].includes(result.state)) return;
    let active = true;
    let requesting = false;
    // 网络失败后继续查询；同一组件只保留一个在途请求，关闭或换发布记录后忽略迟到结果。
    const timer = setInterval(() => {
      if (requesting) return;
      requesting = true;
      knowledgeReleases(result.collectionId)
        .then((rows) => {
          const current = rows.find((row) => row.id === result.id);
          if (active && current) {
            setResult(current);
            setError('');
          }
        })
        .catch((reason) => {
          if (active) {
            setError(failureMessage(reason));
            if (reason instanceof ApiFailure && [401, 403, 404, 423].includes(reason.status)) {
              setResult(null);
              setSelectedCollection(null);
              setCollectionId(undefined);
            }
          }
        })
        .finally(() => {
          requesting = false;
        });
    }, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [result]);
  /** @returns 历史成果仅首次显式确认归属，成功后转固定目标，不在发布时隐式更换。 */
  async function confirmLegacy(): Promise<void> {
    if (!legacySystem || busy) return;
    setBusy(true);
    setError('');
    try {
      const target = await publicationTarget(props.reviewId, legacySystem);
      setSelectedCollection(target);
      setCollectionId(target.id);
      setLegacy(false);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  /** @returns 重新读取集合版本后提交，失败保留目标；后台成功与业务质量分别记录 */
  async function publish(): Promise<void> {
    if (!collectionId || busy || props.pending) return;
    setBusy(true);
    setError('');
    try {
      const target = await getKnowledge(collectionId);
      const release = await publishKnowledge(
        target.id,
        props.reviewId,
        target.revision,
        packageId,
        packageName,
      );
      setResult(release);
      if (
        release.state === 'QUEUED' ||
        release.state === 'BUILDING' ||
        release.state === 'READY' ||
        release.state === 'FAILED'
      )
        props.onStateChange?.(release.state);
      setOpen(false);
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="publication-action">
      {!open && error && <OperationNotice role="alert" type="warning" message={error} />}
      {result ? (
        <Alert
          type={result.state === 'FAILED' ? 'error' : 'info'}
          description={
            result.state === 'FAILED'
              ? result.message || '构建失败，服务端未提供具体原因'
              : undefined
          }
          message={
            <>
              <Tag>
                {result.state === 'READY'
                  ? '已构建'
                  : result.state === 'FAILED'
                    ? '构建失败'
                    : '发布构建中'}
              </Tag>
              <Link to={`/knowledge?collection=${encodeURIComponent(result.collectionId)}`}>
                查看系统知识库
              </Link>
              {result.state === 'FAILED' && (
                <Button
                  type="link"
                  onClick={() => {
                    setResult(null);
                    setOpen(true);
                  }}
                >
                  重新发布
                </Button>
              )}
            </>
          }
        />
      ) : (
        <Button
          type="primary"
          disabled={!!props.pending}
          onClick={() => {
            setOpen(true);
            setError('');
          }}
        >
          {props.pending ? '发布构建中' : '发布到知识库'}
        </Button>
      )}
      <Modal
        title="发布到知识库"
        open={open}
        confirmLoading={busy}
        okText="构建并发布"
        cancelText="取消"
        closable={!busy}
        okButtonProps={{
          'aria-label': '构建并发布',
          disabled: !collectionId || loading || !packagesReady || busy,
        }}
        onOk={() => void publish()}
        onCancel={() => {
          if (busy) return;
          setOpen(false);
        }}
        maskClosable={false}
        keyboard={!busy}
      >
        {error && (
          <OperationNotice className="form-alert" role="alert" type="error" message={error} />
        )}
        <Form layout="vertical" onFinish={() => void publish()}>
          {legacy && (
            <Form.Item label="历史成果所属系统" required>
              <Select
                aria-label="历史成果所属系统"
                value={legacySystem}
                onChange={setLegacySystem}
                disabled={busy}
                options={legacySystems.map((row) => ({ value: row.id, label: row.name }))}
              />
              <Button onClick={() => void confirmLegacy()} disabled={!legacySystem} loading={busy}>
                确认归属
              </Button>
            </Form.Item>
          )}
          <Form.Item label="所属系统">
            <Input aria-label="所属系统" value={selectedCollection?.name ?? ''} readOnly disabled />
          </Form.Item>
          {collectionId && (
            <>
              <Form.Item label="知识包">
                <Select
                  aria-label="知识包"
                  value={packageId}
                  disabled={busy || !!props.fixedPackageId}
                  onChange={setPackageId}
                  options={[
                    { value: '', label: '自动识别：更新同工单知识包或新增' },
                    ...packages.map((row) => ({ value: row.id, label: `更新 · ${row.name}` })),
                  ]}
                />
              </Form.Item>
              {!packageId && (
                <Form.Item label="新包名称">
                  <Input
                    aria-label="新包名称"
                    placeholder="留空使用成果名称"
                    value={packageName}
                    disabled={busy}
                    maxLength={120}
                    onChange={(event) => setPackageName(event.target.value)}
                  />
                </Form.Item>
              )}
            </>
          )}
        </Form>
      </Modal>
    </div>
  );
}
