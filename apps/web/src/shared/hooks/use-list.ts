/** 列表读取状态；重试及组件卸载使用序号隔离，旧请求不能覆盖新身份或新页面。 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { failureMessage } from '../../api';
/**
 * 加载可重试列表，不缓存跨身份内容；调用方传稳定的模块级读取函数。
 * @param loader 已认证列表读取函数，不为空。
 * @param pollMilliseconds 自动后台重读间隔，毫秒；默认0不轮询，最小1000，不缓存失败结果。
 * @returns 列表、加载/失败状态及重试动作，不为空。
 */
export function useList<T>(loader: () => Promise<T[]>, pollMilliseconds = 0) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const fetching = useRef(false);
  /**
   * 启动本次读取并使先前结果失效；加载期间隐藏旧列表，避免撤权后继续展示旧元数据。
   * @returns 读取处理完成，无业务返回。
   */
  const reload = useCallback(async (): Promise<void> => {
    const current = ++generation.current;
    fetching.current = true;
    setLoading(true);
    setError('');
    setItems([]);
    try {
      const result = await loader();
      if (generation.current === current) setItems(result);
    } catch (reason) {
      if (generation.current === current) setError(failureMessage(reason));
    } finally {
      if (generation.current === current) {
        fetching.current = false;
        setLoading(false);
      }
    }
  }, [loader]);
  useEffect(() => {
    const pendingRequests = generation;
    void reload();
    return () => {
      pendingRequests.current++;
    };
  }, [reload]);
  useEffect(() => {
    if (pollMilliseconds < 1000) return;
    const pendingRequests = generation;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    /** @returns 串行后台读取；失败清空旧事实，不重置用户筛选或制造在线状态。 */
    async function poll(): Promise<void> {
      if (fetching.current) {
        timer = setTimeout(() => void poll(), pollMilliseconds);
        return;
      }
      const own = ++generation.current;
      fetching.current = true;
      try {
        const rows = await loader();
        if (active && generation.current === own) {
          setItems(rows);
          setError('');
        }
      } catch (reason) {
        if (active && generation.current === own) {
          setItems([]);
          setError(failureMessage(reason));
        }
      } finally {
        if (generation.current === own) fetching.current = false;
        if (active) timer = setTimeout(() => void poll(), pollMilliseconds);
      }
    }
    timer = setTimeout(() => void poll(), pollMilliseconds);
    return () => {
      active = false;
      clearTimeout(timer);
      pendingRequests.current++;
    };
  }, [loader, pollMilliseconds]);
  return { items, loading, error, reload };
}
