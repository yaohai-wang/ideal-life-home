import { afterEach, describe, expect, it, vi } from 'vitest';
import type OpenAI from 'openai';
import type { Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createAiStatusReader, uncheckedAiStatus } from '../server/ai-diagnostics';
import { safeAiFailure } from '../server/ai-errors';
import { createApp } from '../server/app';
import { AccountStore } from '../server/account';
import { modelRouting, type AiService } from '../server/ai';
import { createLifeAI } from '../server/life-ai';

const models = modelRouting({});
const servers: Server[] = [];
const directories: string[] = [];
const temp = () => { const directory = mkdtempSync(join(tmpdir(), 'life-ai-status-')); directories.push(directory); return directory; };
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  directories.splice(0).forEach(directory => rmSync(directory, { recursive: true, force: true }));
});
async function start(options: Parameters<typeof createApp>[0]) {
  const server = createApp(options).listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server unavailable');
  return `http://127.0.0.1:${address.port}`;
}
const plan = { summary: '有时间创作。', goals: [{ title: '完成作品集', direction: '事业', importance: 3, reason: '明确的目标。' }] };
const baseService = (): AiService => ({ analyzeGoals: async () => [], analyzeRoom: async () => ({ summary: '', lifestyleSignals: [] }), generateFuture: async () => ({ base64: '', mimeType: 'image/png', responseId: '' }) });

describe('fixed model catalog diagnostics', () => {
  it('shares concurrent catalog calls, caches both visible and unavailable models, and never infers', async () => {
    let now = 1000;
    const list = vi.fn(async () => ({ data: [{ id: models.goal }, { id: models.image }] }));
    const create = vi.fn();
    const reader = createAiStatusReader({ models: { list }, responses: { create } } as unknown as OpenAI, models, { now: () => now, cacheMs: 100 });
    const [first, second] = await Promise.all([reader(), reader()]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    expect(first.configured).toBe(true);
    expect(first.textModels).toEqual([{ id: models.goal, label: models.goal, available: true }, { id: models.future, label: models.future, available: false }]);
    expect(first.imageModels[0].available).toBe(true);
    first.textModels[0].available = false;
    expect((await reader()).textModels[0].available).toBe(true);
    expect(list).toHaveBeenCalledTimes(1);
    now += 101;
    await reader();
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[0]).toEqual([{ timeout: 10_000, maxRetries: 0 }]);
    expect(create).not.toHaveBeenCalled();
  });

  it('reports unknown on a catalog failure and caches the safe error without provider text', async () => {
    const list = vi.fn(async () => { throw Object.assign(new Error('credential sk-private, internal request body'), { status: 401 }); });
    const reader = createAiStatusReader({ models: { list } } as unknown as OpenAI, models);
    const result = await reader();
    expect(result.configured).toBe(true);
    expect([...result.textModels, ...result.imageModels].every(entry => entry.available === null)).toBe(true);
    expect(result.error).toContain('权限');
    expect(JSON.stringify(result)).not.toContain('sk-private');
    await reader();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('does not imply availability or perform a request when unconfigured', async () => {
    expect(await createAiStatusReader(undefined, models)()).toEqual(uncheckedAiStatus(false, models));
  });

  it('requires an authenticated account before reading provider status', async () => {
    const directory = temp();
    const account = { clientId: 'test-client', clientSecret: 'test-secret', directory, publicUrl: 'http://127.0.0.1:4173' };
    const store = new AccountStore(directory);
    const userId = 'a'.repeat(64), token = randomBytes(32).toString('base64url');
    store.saveUser({ id: userId, email: 'test@example.com', name: 'Test', picture: '' });
    store.saveSession(token, { userId, csrfToken: 'test-csrf', expiresAt: Date.now() + 100_000 });
    const readAiStatus = vi.fn(async () => uncheckedAiStatus(true, models));
    const base = await start({ models, account, readAiStatus });
    expect((await fetch(`${base}/api/ai/status`)).status).toBe(401);
    expect(readAiStatus).not.toHaveBeenCalled();
    const result = await fetch(`${base}/api/ai/status`, { headers: { cookie: `life_session=${token}` } });
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.json()).toEqual(uncheckedAiStatus(true, models));
    expect(readAiStatus).toHaveBeenCalledTimes(1);
  });
});

describe('safe, recoverable AI failures', () => {
  it.each([
    [{ status: 404, code: 'model_not_found' }, '模型不可用'],
    [{ status: 400 }, '请求参数'],
    [{ name: 'APIConnectionTimeoutError' }, '超时'],
    [{ name: 'APIConnectionError' }, '无法连接'],
  ])('keeps actionable error categories without raw provider messages: %j', (fields, expected) => {
    const result = safeAiFailure(Object.assign(new Error('sk-private internal details'), fields));
    expect(result).toContain(expected);
    expect(result).not.toContain('sk-private');
    expect(safeAiFailure(new Error('unknown sk-private'))).not.toContain('sk-private');
  });

  it('persists a synchronous provider failure as a failed operation and does not resubmit it', async () => {
    const planLife = vi.fn(() => { throw Object.assign(new Error('sensitive provider payload'), { status: 404, code: 'model_not_found' }); });
    const options = { models, service: { ...baseService(), planLife }, operationDirectory: temp() };
    const base = await start(options);
    const body = { operationId: crypto.randomUUID(), goalsText: '完成作品集', idealLife: '', horizonYears: 1 };
    const post = (base: string) => fetch(`${base}/api/life/plan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post(base)).status).toBe(202);
    const operation = await (await fetch(`${base}/api/operations/${body.operationId}`)).json();
    expect(operation).toMatchObject({ status: 'failed', error: expect.stringContaining('模型不可用') });
    expect(JSON.stringify(operation)).not.toContain('sensitive');
    const restarted = await start(options);
    expect(await (await post(restarted)).json()).toEqual(operation);
    expect(planLife).toHaveBeenCalledTimes(1);
  });
});

describe('Luna structured result budget and validation', () => {
  it('uses explicit low reasoning and a bounded budget for vision, journal, and correction', async () => {
    const create = vi.fn().mockResolvedValueOnce({ status: 'completed', output_text: JSON.stringify(plan) })
      .mockResolvedValueOnce({ status: 'completed', output_text: '{"actions":[]}' })
      .mockResolvedValueOnce({ status: 'completed', output_text: '{"actions":[]}' });
    const ai = createLifeAI({ responses: { create } } as unknown as OpenAI, 'gpt-6-luna');
    expect(await ai.planLife({ goalsText: '完成作品集', idealLife: '', horizonYears: 1 })).toEqual(plan);
    expect(await ai.evaluateDay({ text: '休息', day: '2026-10-11', profile: null, goals: [], previousActions: [] })).toEqual([]);
    expect(await ai.reevaluateAction({ description: '休息', day: '2026-10-11', goal: null })).toEqual({ action: null });
    for (const [request] of create.mock.calls) expect(request).toMatchObject({ model: 'gpt-6-luna', reasoning: { effort: 'low' }, max_output_tokens: 4096, store: false });
    const schema = create.mock.calls[0][0].text.format.schema;
    expect(schema.properties.goals).toMatchObject({ minItems: 1, maxItems: 8 });
    expect(schema.properties.goals.items.properties.importance.enum).toEqual([1, 2, 3, 4, 5]);
  });

  it('handles a structured refusal without trying to parse or expose the refusal content', async () => {
    const create = vi.fn(async () => ({ status: 'completed', output_text: '', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'provider confidential explanation' }] }] }));
    const ai = createLifeAI({ responses: { create } } as unknown as OpenAI, 'gpt-6-luna');
    const failure = await ai.planLife({ goalsText: '示例', idealLife: '', horizonYears: 1 }).catch(cause => cause);
    expect(safeAiFailure(failure)).toBe('AI 未能处理这段内容。文字已保留，请调整描述后重试。');
    expect(create).toHaveBeenCalledTimes(1);
  });
});
