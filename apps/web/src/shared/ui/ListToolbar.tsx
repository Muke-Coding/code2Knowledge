/** 数据列表公共操作栏；只编排标题和页面动作，不接管搜索、分页或权限。 */
import type { ReactNode } from 'react';
/** 统一列表卡片顶部操作栏；结果总数只在底部分页显示，避免标题区重复。 */
interface ListToolbarProps {
  /** 当前表格的简短名称，不为空。 */
  title: string;
  /** 列表读取中显示加载状态，不沿用旧计数。 */
  loading: boolean;
  /** 当前页面已按动作权限控制的业务按钮。 */
  actions: ReactNode;
  /** 可选的权限或范围说明入口，不承载主要操作。 */
  info?: ReactNode;
}
/** @param props 表格名称与页面操作 @returns 表格上方操作栏，窄窗允许换行且保留原生按钮焦点 */
export default function ListToolbar(props: ListToolbarProps) {
  return (
    <div className="list-toolbar" aria-busy={props.loading}>
      <div className="list-toolbar-heading">
        <strong>{props.title}</strong>
        {props.info}
      </div>
      <div className="list-toolbar-actions">{props.actions}</div>
    </div>
  );
}
