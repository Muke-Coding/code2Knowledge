/** models 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { parsePlatform } from '@c2k/contracts';

/** 平台嵌入设置复用源契约，凭证不属于公开字段。 */
export type EmbeddingSettings = import('@c2k/contracts').EmbeddingSettings;
/** 平台模型配置写入契约，凭证只提交不读取。 */
export interface EmbeddingSettingsInput extends Partial<EmbeddingSettings> {
  /** 当前配置版本，提交时从已读取设置取得。 */
  revision: number;
  /** 专用模型凭证；留空仅在端点未改变时保留原绑定。 */
  secret?: string;
}
/** @returns 部署模型设置白名单 @throws {ApiFailure} 无动作或网络失败 */
export async function getEmbeddingSettings(): Promise<EmbeddingSettings> {
  return parsePlatform('EmbeddingSettings', await request('/api/v1/embedding-settings'));
}
/** @param values 配置白名单及只写密钥，空串保持 @param test 是否仅测试固定文本 @returns 保存或测试后的公开设置 @throws {ApiFailure} 输入、权限、版本或模型失败 */
export async function saveEmbeddingSettings(
  values: EmbeddingSettingsInput,
  test = false,
): Promise<EmbeddingSettings> {
  const { secretConfigured: ignored, ...input } = values;
  void ignored;
  return parsePlatform(
    'EmbeddingSettings',
    await write('/api/v1/embedding-settings' + (test ? '/test' : ''), test ? 'POST' : 'PUT', input),
  );
}

/** @returns 系统内置模型的实际安装状态，不下载模型 @throws {ApiFailure} 身份或管理动作不满足时拒绝 */
export async function getBuiltinEmbeddingModels() {
  const values = await request('/api/v1/embedding-settings/models');
  if (!Array.isArray(values)) throw new ApiFailure(0, '内置模型目录响应无效');
  return values.map((value) => parsePlatform('BuiltinEmbeddingModel', value));
}
