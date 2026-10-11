/** Only application-authored messages may cross the API boundary verbatim. */
export class SafeAiError extends Error {}

const publicValidationErrors = new Set([
  '生活规划返回格式无效，请重试。', '每日评估返回格式无效，请重试。',
  '每日评估关联或重要度无效，请重试。', '目标建议格式无效。',
  '目标建议数量与提交目标不一致。', '目标建议关联无效。', '目标优先级无效。',
  '目标建议理由无效。', '建议行动无效。', '建议行动类型无效。', '建议积分无效。',
  '目标优先级重复。', '房间分析格式无效。', '目标分析没有返回内容。',
  '房间分析没有返回内容。', '图片生成没有返回可保存的图片。',
  '生活规划服务尚未就绪。', '每日评估服务尚未就绪。', '行动复评服务尚未就绪。',
]);

export function safeAiFailure(cause: unknown): string {
  if (cause instanceof SafeAiError) return cause.message;
  const fields = cause && typeof cause === 'object' ? cause as Record<string, unknown> : {};
  const status = Number(fields.status) || 0;
  const code = typeof fields.code === 'string' ? fields.code : '';
  const name = typeof fields.name === 'string' ? fields.name : '';
  if (code === 'credit_balance_exhausted' || code === 'insufficient_quota') return 'OpenAI API 项目余额不足，请先检查项目额度。';
  if (code === 'model_not_found' || status === 404) return '当前 AI 模型不可用，或此 API 项目尚无访问权限。请检查服务端模型配置。';
  if (status === 401 || status === 403) return 'OpenAI 密钥或项目权限不可用，请检查本地配置。';
  if (status === 429) return 'OpenAI 请求速率已达上限，请稍后手动重试。';
  if (status === 408 || name === 'APIConnectionTimeoutError' || name === 'TimeoutError' || code === 'ETIMEDOUT') return 'AI 服务连接超时。文字已保留，请稍后手动重试。';
  if (name === 'APIConnectionError' || ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) return '暂时无法连接 OpenAI 服务。请检查网络后手动重试。';
  if (status >= 500) return 'OpenAI 服务暂时不可用，请稍后手动重试。';
  if (status === 400 || status === 422) return 'AI 模型未接受当前请求参数。请检查服务端模型与输出格式配置。';
  if (cause instanceof Error && publicValidationErrors.has(cause.message)) return cause.message;
  if (cause instanceof SyntaxError) return 'AI 返回的结果无法读取，未保存。请手动重试。';
  return 'AI 请求失败，请稍后手动重试。';
}
