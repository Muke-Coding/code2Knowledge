/** 全站删除确认的展示边界；复用Ant Design浮层定位与异步确认，不承接权限或删除业务。 */
import { Popconfirm, type PopconfirmProps } from 'antd';

/** 删除对象及不可逆后果；调用方继续提供权限过滤、禁用状态和固定目标回调。 */
interface Props
  extends Omit<
    PopconfirmProps,
    'title' | 'description' | 'styles' | 'classNames' | 'okText' | 'cancelText' | 'okButtonProps'
  > {
  /** 被删除对象的显示名称，长名称按可用宽度换行。 */
  name: string;
  /** 必须可见的删除后果与引用保护说明。 */
  description: string;
}

/** @param props 对象、后果及原生确认事件 @returns 有界宽度的删除确认；保留原生异步提交与取消行为 */
export default function DeleteConfirm(props: Props) {
  const { name, description, ...confirmProps } = props;
  return (
    <Popconfirm
      {...confirmProps}
      classNames={{ root: 'delete-confirm' }}
      styles={{ root: { width: 'min(360px, calc(100vw - 24px))', maxWidth: 'calc(100vw - 24px)' } }}
      title="确认删除？"
      description={
        <div className="delete-confirm-content">
          <div className="delete-confirm-name">{name}</div>
          <div className="delete-confirm-consequence">{description}</div>
        </div>
      }
      okText="删除"
      cancelText="取消"
      okButtonProps={{ danger: true }}
    />
  );
}
