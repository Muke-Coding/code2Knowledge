/** 历史知识库显式归属确认；保留原发布、授权和接入标识，不合并两份已有知识。 */
import { useEffect, useState } from 'react';
import { Form, Modal, Select } from 'antd';
import type { CatalogSystem, KnowledgeCollection } from '@c2k/contracts';
import { bindKnowledgeSystem, failureMessage, listSystems } from '../../api';
import OperationNotice from '../../shared/ui/OperationNotice';
/** 历史库关联上下文。 */
interface Props {
  /** 尚未关联的知识库。 */
  collection: KnowledgeCollection;
  /** 关闭并重新读取服务端状态。 */
  onClose: () => void;
}
/** @param props 历史知识上下文 @returns 明确选择系统并确认的弹窗 */
export default function KnowledgeSystemBinding(props: Props) {
  const [systems, setSystems] = useState<CatalogSystem[]>([]);
  const [system, setSystem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    listSystems()
      .then((rows) => {
        if (current) setSystems(rows);
      })
      .catch((reason) => {
        if (current) setError(failureMessage(reason));
      });
    return () => {
      current = false;
    };
  }, []);
  /** @returns 关联成功关闭；冲突保留选择与错误，不改变权限。 */
  async function submit(): Promise<void> {
    if (!system || busy) return;
    setBusy(true);
    setError('');
    try {
      await bindKnowledgeSystem(props.collection.id, system, props.collection.revision);
      props.onClose();
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`关联系统 · ${props.collection.name}`}
      open
      okText="关联系统"
      cancelText="取消"
      confirmLoading={busy}
      closable={!busy}
      maskClosable={false}
      keyboard={!busy}
      okButtonProps={{ disabled: !system }}
      onOk={() => void submit()}
      onCancel={() => {
        if (!busy) props.onClose();
      }}
    >
      {error && <OperationNotice type="error" message={error} />}
      <Form layout="vertical">
        <Form.Item label="所属系统" required>
          <Select
            aria-label="所属系统"
            disabled={busy}
            value={system}
            onChange={setSystem}
            options={systems.map((row) => ({ value: row.id, label: row.name }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
