/** Mainbot 只读 Markdown；禁用原始 HTML、远程图片及脚本链接，模型文字不产生操作按钮。 */
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** 只读正文输入，不接收脚本和业务操作。 */
interface Props {
  /** 平台已鉴权取得的正文。 */
  content: string;
}

/** @param props 不可信模型或知识正文 @returns 安全的只读排版，不执行 HTML、图片请求和工具指令 */
export default function MainbotMarkdown(props: Props) {
  return (
    <div className="mainbot-markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          h1: ({ children }) => <h3>{children}</h3>,
          h2: ({ children }) => <h3>{children}</h3>,
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          img: ({ alt }) => <span>{alt ? `图片：${alt}` : '图片'}</span>,
          input: ({ checked }) => <input type="checkbox" checked={checked} readOnly disabled />,
        }}
      >
        {props.content}
      </Markdown>
    </div>
  );
}
