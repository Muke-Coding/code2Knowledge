/** CLI成功完成后的纯产物格式错误；区别于认证、网络、进程或工具协议失败，允许同任务有界修复。 */
export class AgentOutputFailure extends Error {
  /** 创建固定格式原因，不接受CLI原始响应或错误正文。 */
  constructor() {
    super('模型已完成，但未按要求返回files结构化产物');
  }
}
