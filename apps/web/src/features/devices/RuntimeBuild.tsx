/** 当前运行版本与平台同架构公开分发清单对比；无法读取清单时不猜测更新状态。 */
import { useEffect, useState } from 'react';
import { Space, Tag, Tooltip } from 'antd';
import type { Device } from '@c2k/contracts';
/** @param props 当前设备最近心跳上报的构建信息 @returns 短构建标识及确认过的更新状态 */
export default function RuntimeBuild(props: { device: Device }) {
  const { device } = props;
  const [latest, setLatest] = useState<{ target: string; id: string; builtAt: number }>();
  const target = `${device.os === 'win32' ? 'win' : device.os}-${device.arch}`;
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      if (!/^(win|darwin|linux)-(arm64|x64)$/.test(target)) return;
      try {
        const response = await fetch(`/downloads/c2k-runtime-${target}.json`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const value = (await response.json()) as {
          id: string;
          builtAt: number;
          target: string;
          sha256: string;
        };
        if (
          value.target !== target ||
          !/^[a-f0-9]{64}$/.test(value.id) ||
          !/^[a-f0-9]{64}$/.test(value.sha256) ||
          !Number.isSafeInteger(value.builtAt) ||
          value.builtAt <= 0
        )
          throw Error();
        if (!controller.signal.aborted) setLatest({ ...value, target });
      } catch {
        if (!controller.signal.aborted) setLatest(undefined);
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [target]);
  if (!device.buildId) return <Tag>未上报</Tag>;
  const known = latest?.target === target ? latest : undefined;
  const status =
    known?.id === device.buildId
      ? '最新版'
      : known && Number(device.buildAt) < known.builtAt
        ? '待升级'
        : undefined;
  return (
    <Space size={6} wrap>
      <Tooltip
        title={`构建标识：${device.buildId}${device.buildAt ? ` · 构建时间：${new Date(Number(device.buildAt)).toLocaleString()}` : ''}`}
      >
        <code>{device.buildId.slice(0, 8)}</code>
      </Tooltip>
      {status && <Tag color={status === '最新版' ? 'success' : 'warning'}>{status}</Tag>}
    </Space>
  );
}
