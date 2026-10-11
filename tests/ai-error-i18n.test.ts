import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale, translateError } from '../src/i18n';
import { getOperation, submitOperation } from '../src/ai/client';

afterEach(() => { setLocale('zh'); vi.unstubAllGlobals(); });
const quota = 'OpenAI API 项目余额不足，请先检查项目额度。';
const key = '尚未配置 OpenAI API 密钥。';
describe('server-origin AI error localization', () => {
  it('localizes quota and configuration errors in every interface language', () => {
    setLocale('en');
    expect(translateError(quota)).toBe("The OpenAI API project has insufficient credit. Check the project's quota.");
    const stored = translateError(key);
    expect(stored).toBe('An OpenAI API key has not been configured.');
    setLocale('ja');
    expect(translateError(stored)).toBe('OpenAI API キーがまだ設定されていません。');
    expect(translateError(quota)).toContain('残高が不足');
    setLocale('zh');
    expect(translateError(stored)).toBe(key);
    expect(translateError('Invalid JSON.')).toBe('JSON 格式无效。');
  });
  it('translates rejected HTTP responses and completed requests with failed operation results', async () => {
    setLocale('en');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: key }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'operation', kind: 'future', status: 'failed', error: quota }), { status: 200 })));
    await expect(submitOperation('/api/future/generate', {})).rejects.toThrow('An OpenAI API key has not been configured.');
    const operation = await getOperation('operation');
    expect(operation.status).toBe('failed');
    expect(operation.error).toContain('insufficient credit');
    setLocale('ja');
    expect(translateError(operation.error)).toContain('残高が不足');
  });
  it('preserves unknown diagnostic content rather than inventing an explanation', () => {
    setLocale('ja');
    expect(translateError('Unexpected transport code 912')).toBe('Unexpected transport code 912');
    expect(translateError(undefined)).toBe('');
  });
});
