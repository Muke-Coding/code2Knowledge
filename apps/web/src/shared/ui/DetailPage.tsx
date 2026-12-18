/** 工作台长内容详情容器；在主区域阅读而非叠加浮层，浏览器返回时恢复原操作焦点。 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Space } from 'antd';
/** 详情展示契约；不负责数据读取、路由或业务授权。 */
interface DetailPageProps {
  /** 当前详情标题，不为空。 */
  title: string;
  /** 子详情接管阅读时隐藏父层工具栏；省略为false，防止重复标题。 */
  hideHeader?: boolean;
  /** 稳定的可访问名称；省略时使用标题。 */
  ariaLabel?: string;
  /** 打开详情前的列表触发元素；深链接进入时可省略。 */
  returnFocus?: HTMLElement | null;
  /** 当前详情可用的业务操作；无操作时省略。 */
  actions?: ReactNode;
  /** 已重新授权的正文、加载或失败状态。 */
  children: ReactNode;
}
/** @param props 长内容与返回行为 @returns 非模态详情区域；进入聚焦标题，退出恢复仍存在的列表按钮与滚动位置 */
export default function DetailPage(props: DetailPageProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const initialReturnFocus = useRef(props.returnFocus);
  useEffect(() => {
    const previous = initialReturnFocus.current ?? document.activeElement;
    const top = window.scrollY;
    const left = window.scrollX;
    heading.current?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (
          previous instanceof HTMLElement &&
          previous.isConnected &&
          !previous.closest('[hidden]')
        ) {
          previous.focus({ preventScroll: true });
          window.scrollTo({ top, left, behavior: 'instant' });
        }
      });
    };
  }, []);
  return (
    <section className="detail-page" aria-label={props.ariaLabel ?? props.title}>
      {!props.hideHeader && (
        <header className="detail-page-header">
          <Space wrap>
            <h2 ref={heading} tabIndex={-1}>
              {props.title}
            </h2>
          </Space>
          <Space wrap>{props.actions}</Space>
        </header>
      )}
      <div className="detail-page-content">{props.children}</div>
    </section>
  );
}
