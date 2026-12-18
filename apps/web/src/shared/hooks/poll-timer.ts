/** 组件轮询计时器；请求完成后显式续约，焦点刷新可以取消挂起的下一轮。 */
/** @param read 异步读取并处理错误 @param delay 毫秒间隔 @returns 同时最多保留一次待执行读取的调度器 */
export function pollTimer(read: () => Promise<void>, delay: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  return {
    cancel,
    schedule() {
      cancel();
      timer = setTimeout(() => void read(), delay);
    },
  };
}
