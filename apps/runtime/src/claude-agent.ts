/** 历史Claude编排入口兼容层；所有CLI使用同一内核、来源事实和产物校验。 */
export { analyzeWithAgent as analyzeWithClaude, knowledgeZip } from './analysis-agent.js';
export type { AgentResult } from './analysis-agent.js';
