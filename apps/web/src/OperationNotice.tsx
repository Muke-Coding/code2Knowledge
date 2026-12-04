/** 操作结果通知适配器；只承载用户操作反馈，加载占位、表单校验和危险确认保留原位。 */
import { notification as antNotification, type AlertProps } from 'antd';
import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react';

/** 操作通知的可见时长，单位秒；允许用户提前手动关闭。 */
const NOTICE_DURATION_SECONDS = 5;

/** 仅提供通知实例，避免引入未使用的全局消息与弹窗管理器。 */
const NoticeContext = createContext<ReturnType<typeof antNotification.useNotification>[0] | null>(
  null,
);

/** @param props 当前主题内的业务页面，允许React空节点 @returns 继承主题的Ant Design通知容器与页面 */
export function OperationNoticeProvider(props: {
  /** 当前主题内的业务页面。 */
  children: ReactNode;
}) {
  const [notification, holder] = antNotification.useNotification({
    placement: 'topRight',
    duration: NOTICE_DURATION_SECONDS,
  });
  return (
    <NoticeContext.Provider value={notification}>
      {holder}
      {props.children}
    </NoticeContext.Provider>
  );
}

/** 用户操作反馈契约；关闭无需合成DOM事件。 */
interface Props extends Omit<AlertProps, 'onClose'> {
  /** 通知自动或手动关闭时清理页面反馈；未提供时仅关闭通知。 */
  onClose?: () => void;
}
/** 已展示结果的本地生命周期，不保存身份或服务端数据。 */
interface NoticeState {
  /** 本次操作的反馈标题，可为React节点。 */
  message: Props['message'];
  /** 规范化后的反馈级别，不为空。 */
  type: NonNullable<Props['type']>;
  /** 通知是否已自动或手动关闭，关闭后普通重绘不得恢复。 */
  dismissed: boolean;
}
/** @param props 原操作反馈内容；关闭回调可清空业务页反馈状态 @returns 无布局占位，通知通过全局Ant Design容器显示 */
export default function OperationNotice(props: Props) {
  const notification = useContext(NoticeContext);
  const key = useId();
  const current = useRef(props);
  const shown = useRef<NoticeState | null>(null);
  useEffect(() => {
    current.current = props;
  });
  const { message, type = 'info', description, action } = props;
  // JSX重试按钮每次渲染都会变化；同一结果不重复打开，也不以程序关闭冒充用户关闭。
  useEffect(() => {
    if (
      !notification ||
      (shown.current !== null && shown.current.message === message && shown.current.type === type)
    )
      return;
    const entry = { message, type, dismissed: false };
    shown.current = entry;
    notification.open({
      key,
      type,
      message,
      description: (
        <>
          {description}
          {action}
        </>
      ),
      placement: 'topRight',
      duration: NOTICE_DURATION_SECONDS,
      role: type === 'error' ? 'alert' : 'status',
      onClose: () => {
        entry.dismissed = true;
        current.current.onClose?.();
      },
    });
  }, [notification, key, message, type, description, action]);
  // 离开页面后结果仍按时关闭，但移除属于旧页面的重试操作和状态回调。
  useEffect(
    () => () => {
      const entry = shown.current;
      if (notification && entry && !entry.dismissed) {
        notification.open({
          key,
          type: entry.type,
          message: entry.message,
          placement: 'topRight',
          duration: NOTICE_DURATION_SECONDS,
          role: entry.type === 'error' ? 'alert' : 'status',
          onClose: () => {
            entry.dismissed = true;
          },
        });
      }
    },
    [notification, key],
  );
  return null;
}
