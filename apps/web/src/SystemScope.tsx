/** 系统筛选是账号内的工作偏好，不代替任何资源授权。 */
import { createContext, useContext, useState, type ReactNode } from 'react';
/** 工作区共享的筛选范围，空串代表不限系统。 */
interface Scope {
  /** 仅保存当前身份选择的标识。 */ systemId: string;
  /** 由授权列表选择；清空恢复全部视角。 */ choose: (id: string) => void;
}
const Context = createContext<Scope>({ systemId: '', choose: () => {} });
/** @returns 当前成员的工作区筛选，详情页仍以实际对象为准。 */
export function useSystemScope() {
  return useContext(Context);
}
/** @param props 登录身份和受保护区域 @returns 账号切换时重新隔离的范围 */
export function SystemScopeProvider(props: {
  /** 当前成员标识。 */ account: string;
  /** 工作区内容。 */ children: ReactNode;
}) {
  const key = 'c2k:scope:' + props.account;
  const [systemId, setSystemId] = useState(() => {
    try {
      return sessionStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  });
  /** @param id 用户主动选择的系统标识 @returns 同步同一标签页刷新偏好 */
  function choose(id: string) {
    setSystemId(id);
    try {
      sessionStorage.setItem(key, id);
    } catch {
      /* 禁用存储时保留内存选择。 */
    }
  }
  return <Context.Provider value={{ systemId, choose }}>{props.children}</Context.Provider>;
}
