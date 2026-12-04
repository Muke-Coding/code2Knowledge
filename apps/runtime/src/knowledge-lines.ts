/** 授权原文的唯一行号规则；阅读、搜索及证据校验共用，末尾换行不构造额外证据行。 */
/** @param content 原始UTF-8正文，允许空文件及CRLF @returns 一基行号对应的内容数组；空文件无可引用行 */
export function sourceLines(content: string): string[] {
  const normalized = content.replace(/\r\n/g, '\n');
  return normalized === '' ? [] : normalized.replace(/\n$/, '').split('\n');
}
