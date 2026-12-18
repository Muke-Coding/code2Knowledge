/** 已发布知识下载入口；复用知识阅读权限，不提供候选原包或源码下载。 */
import { DownloadOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { downloadKnowledge, failureMessage } from '../../api';
import OperationNotice from '../../shared/ui/OperationNotice';

/** 当前发布上下文；仅在知识详情中提供导出。 */
interface Props {
  /** 已授权集合UUID。 */
  collectionId: string;
  /** 当前发布版本，空串代表尚未发布并禁用操作。 */
  releaseId: string;
}

/** @param props 当前集合与发布快照 @returns 可取消的原生下载按钮，错误使用统一通知 */
export default function KnowledgeExport(props: Props) {
  const { collectionId, releaseId } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setBusy(false);
    setError('');
    return () => active.current?.abort();
  }, [collectionId, releaseId]);

  /** @returns 开始当前快照导出；离开或切换版本后丢弃迟到响应和错误 */
  async function download(): Promise<void> {
    if (active.current && !active.current.signal.aborted && busy) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      await downloadKnowledge(collectionId, releaseId, controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) setError(failureMessage(reason));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <>
      {error && <OperationNotice type="error" message={error} onClose={() => setError('')} />}
      <Button
        icon={<DownloadOutlined aria-hidden />}
        loading={busy}
        disabled={!releaseId}
        onClick={() => void download()}
      >
        导出下载
      </Button>
    </>
  );
}
