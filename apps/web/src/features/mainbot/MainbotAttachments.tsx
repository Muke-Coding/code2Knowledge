/** 会话附件选择及历史展示；图片通过受权同源接口预览，文本与文档仅下载，不执行上传内容。 */
import { useEffect, useState } from 'react';
import { Button, Modal } from 'antd';
import { CloseOutlined, FileTextOutlined, DownloadOutlined } from '@ant-design/icons';

/** @param props 同源受权地址或临时URL @returns 使用现有弹窗预览图片，关闭后恢复缩略图焦点 */
function AttachmentImage(props: { src: string; name: string; size: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mainbot-attachment-image"
        aria-label={`预览图片：${props.name}`}
        onClick={() => setOpen(true)}
      >
        <img src={props.src} alt={props.name} width={props.size} height={props.size} />
      </button>
      <Modal
        title={props.name}
        open={open}
        footer={null}
        width={960}
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        <img src={props.src} alt={props.name} className="mainbot-attachment-preview" />
      </Modal>
    </>
  );
}

/** @param props 附件元数据 @returns 同一格式的名称及文件大小 */
function AttachmentLabel(props: { name: string; size: number }) {
  return (
    <span className="mainbot-attachment-label">
      <span title={props.name}>{props.name}</span>
      <small>{Math.ceil(props.size / 1024)} KB</small>
    </span>
  );
}

/** 显式支持的附件扩展名，服务端仍验证签名和实际编码。 */
export const mainbotAttachmentAccept =
  '.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json,.yaml,.yml,.xml,.sql,.log,.java,.ts,.tsx,.js,.jsx,.py,.go,.sh,.properties,.ini,.toml,.css,.html,.pdf,.docx,.xlsx,.pptx';
/** @param props 本地尚未发送文件和移除回调 @returns 图片缩略预览及紧凑文件列表；卸载及时释放本地URL */
export function PendingAttachments(props: {
  /** 用户选择文件。 */ files: File[];
  /** 当前不可修改。 */ disabled: boolean;
  /** 移除指定文件。 */ onRemove: (index: number) => void;
}) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const values = props.files.map((file) =>
      /^image\/(png|jpeg|webp)$/.test(file.type) ? URL.createObjectURL(file) : '',
    );
    setUrls(values);
    return () =>
      values.forEach((url) => {
        if (url) URL.revokeObjectURL(url);
      });
  }, [props.files]);
  return (
    <div className="mainbot-attachments" aria-label="待发送附件">
      {props.files.map((file, index) => (
        <div className="mainbot-attachment" key={index}>
          {urls[index] ? (
            <AttachmentImage src={urls[index]!} name={file.name} size={42} />
          ) : (
            <FileTextOutlined aria-hidden />
          )}
          <AttachmentLabel name={file.name} size={file.size} />
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            aria-label={`移除附件：${file.name}`}
            disabled={props.disabled}
            onClick={() => props.onRemove(index)}
          />
        </div>
      ))}
    </div>
  );
}
/** @param props 已授权会话ID及消息附件 @returns 历史图片预览和原文下载；浏览器接口逐次核验所有者和权限 */
export function MessageAttachments(props: {
  /** 本人会话。 */ sessionId: string;
  /** 消息附件元数据。 */ attachments: {
    id: string;
    name: string;
    mimeType: string;
    size: number;
  }[];
}) {
  return (
    <div className="mainbot-attachments mainbot-message-attachments">
      {props.attachments.map((file) => {
        const url = `/api/v1/mainbot/sessions/${encodeURIComponent(props.sessionId)}/attachments/${encodeURIComponent(file.id)}`;
        return (
          <div className="mainbot-attachment" key={file.id}>
            {file.mimeType.startsWith('image/') ? (
              <AttachmentImage src={url} name={file.name} size={64} />
            ) : (
              <FileTextOutlined aria-hidden />
            )}
            <AttachmentLabel name={file.name} size={file.size} />
            <Button
              type="text"
              size="small"
              href={url}
              download={file.name}
              icon={<DownloadOutlined />}
              aria-label={`下载附件：${file.name}`}
            />
          </div>
        );
      })}
    </div>
  );
}
