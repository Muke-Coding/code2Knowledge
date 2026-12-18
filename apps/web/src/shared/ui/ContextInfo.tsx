/** 页面次要说明入口；复用 Ant Design 按钮与提示，保留键盘焦点，不承载操作后果或错误。 */
import { useState, type KeyboardEvent } from 'react';
import { Button, Tooltip } from 'antd';
import { InfoCircleOutlined } from '@ant-design/icons';
/** 提示的可访问名称与具体内容，均由业务页面提供。 */
interface Props {
  /** 焦点入口的简短名称，不使用空字符串。 */
  label: string;
  /** 次要解释；危险操作后果须在业务确认界面直接显示。 */
  children: string;
}
/** @param props 提示名称及次要解释 @returns 支持鼠标和键盘读取的原生按钮提示入口 */
export default function ContextInfo(props: Props) {
  const [open, setOpen] = useState(false);
  /** @param event 提示入口键盘事件 @returns 首次 Escape 仅收起说明，避免误关承载业务表单的弹窗 */
  function dismiss(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }
  return (
    <Tooltip open={open} onOpenChange={setOpen} title={props.children} trigger={['hover', 'focus']}>
      <Button
        disabled={false}
        type="text"
        size="small"
        onKeyDown={dismiss}
        aria-label={props.label}
        icon={<InfoCircleOutlined aria-hidden />}
      />
    </Tooltip>
  );
}
