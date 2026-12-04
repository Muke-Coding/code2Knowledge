/** 可返回当前任务模型的固定工具参数错误；禁止包装底层文件系统、凭证或宿主异常。 */
export class KnowledgeToolError extends Error {
  /** @param message 手写固定参数约束或设备生成的数值行范围，不接收源码和任意系统错误 */
  constructor(message: string) {
    super(message);
  }
}
