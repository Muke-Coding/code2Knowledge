/** 列表与详情共用的授权删除交互；仅编排Ant Design确认和提交状态，最终权限与引用保护由服务端决定。 */
import { useRef, useState } from 'react';
import { Button } from 'antd';
import DeleteConfirm from './DeleteConfirm';
import { failureMessage } from '../../api';
/** 删除操作的页面上下文；权限判定由父页使用当前会话，不接受删除目标替换。 */
interface Props {
  /** 当前会话是否有该类独立删除动作；false不渲染入口。 */
  allowed: boolean;
  /** 要确认的具体对象名称，不含秘密或正文。 */
  name: string;
  /** 不可逆影响及引用限制，必须直接展示，不能藏进Tooltip。 */
  description: string;
  /** 其他页面写入期间禁用；默认false。 */
  disabled?: boolean;
  /** 当前对象的固定删除请求；后端再核权限、版本及引用。 */
  onDelete: () => Promise<void>;
  /** 成功后刷新列表或返回上级，不保留已删除详情。 */
  onDeleted: () => void | Promise<void>;
  /** 失败显示到所属页面，保持原数据供刷新或处理引用。 */
  onError: (message: string) => void;
}
/** @param props 单个对象的权限、确认文案与提交回调 @returns 原生确认按钮；重复确认单飞，失败保持当前页且可重试 */
export default function DeleteAction(props: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  /** @returns 删除与列表刷新完成；请求失败转交页面错误区，不假报成功或自动重试 */
  async function remove(): Promise<void> {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await props.onDelete();
      await props.onDeleted();
    } catch (reason) {
      props.onError(failureMessage(reason));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  if (!props.allowed) return null;
  return (
    <DeleteConfirm
      name={props.name}
      description={props.description}
      onCancel={() => trigger.current?.focus()}
      onConfirm={remove}
    >
      <Button ref={trigger} type="link" danger disabled={props.disabled || busy} loading={busy}>
        删除
      </Button>
    </DeleteConfirm>
  );
}
