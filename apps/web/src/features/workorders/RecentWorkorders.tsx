/** 首页只显示本人最近工单，状态来自列表，点击直接进入详情。 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from 'antd';
import type { Workorder } from '@c2k/contracts';
import { listWorkorders } from '../../api';
import { orderLabels } from '../../workorderState';
/** @param props 已选择的系统，空串不限范围 @returns 最近三条工单，无可用记录时隐藏 */
export default function RecentWorkorders(props: {
  /** 当前工作区系统。 */
  systemId: string;
}) {
  const [rows, setRows] = useState<Workorder[]>([]);
  useEffect(() => {
    let live = true;
    void listWorkorders(1, '', props.systemId)
      .then((page) => {
        if (live) setRows(page.items.slice(0, 3));
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, [props.systemId]);
  return rows.length ? (
    <section className="home-recent" aria-label="最近工单">
      <strong>最近工单</strong>
      {rows.map((row) => {
        const [name, color] = orderLabels(row);
        return (
          <Link key={row.id} to={'/workorders?workorder=' + encodeURIComponent(row.id)}>
            <span>{row.definition.name}</span>
            <Tag color={color}>{name}</Tag>
          </Link>
        );
      })}
    </section>
  ) : null;
}
