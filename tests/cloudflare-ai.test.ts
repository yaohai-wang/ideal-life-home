import { describe, expect, it, vi } from 'vitest';
import { createWorkersAI, parseCloudOutput, TEXT_MODEL, ROOM_MODEL } from '../cloudflare/ai';
import { withRequestLocale } from '../server/request-locale';
import { actionPoints } from '../src/domain/economy';
const goal = { id: crypto.randomUUID(), title: '完成作品集', direction: '创作', importance: 5, urgency: 3, difficulty: 3 };
const plan = { summary: '给创作留出时间。', goals: [{ title: goal.title, direction: goal.direction, importance: 5, reason: '这是你明确重视的目标。' }] };
describe('Cloudflare hosted AI adapter', () => {
  it('uses the native binding, preserves prompts and validates Chinese JSON', async () => {
    const run = vi.fn(async (_model: string, _input: Record<string, unknown>) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(plan) } }], usage: { prompt_tokens: 100, completion_tokens: 90 } }));
    const record = vi.fn(async () => {});
    expect(await createWorkersAI({ run }, record).planLife!({ goalsText: goal.title, idealLife: '', horizonYears: 1 })).toEqual(plan);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][0]).toBe(TEXT_MODEL);
    expect(JSON.stringify(run.mock.calls[0][1])).toContain('不凑数');
    expect(JSON.stringify(run.mock.calls[0][1])).toContain('json_schema');
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ inputTokens: 100, outputTokens: 90, ok: true }));
  });
  it('keeps daily points deterministic and rejects invented goal references', async () => {
    const action = { title: '完成封面', goalId: goal.id, category: 'goal' as const, importance: 5, effort: 3, reason: '作品集向前推进了一步。' };
    const input = { text: action.title, day: '2026-10-12', profile: null, goals: [goal], previousActions: [] };
    const service = createWorkersAI({ run: async () => ({ response: { actions: [action] } }) });
    expect(actionPoints((await service.evaluateDay!(input))[0])).toBe(42);
    const invalid = createWorkersAI({ run: async () => ({ response: { actions: [{ ...action, goalId: crypto.randomUUID() }] } }) });
    await expect(invalid.evaluateDay!(input)).rejects.toThrow('关联');
  });
  it('does not accept model-generated rewards', async () => {
    const service = createWorkersAI({ run: async () => ({ response: { goals: [{ goalId: goal.id, priority: 1, reason: '先从一页开始。', taskTitle: '整理封面', taskKind: 'once', reward: 999999 }] } }) });
    expect((await service.analyzeGoals(null, [goal]))[0].reward).toBe(40);
  });
  it('passes real screenshot and layout to the vision model', async () => {
    const run = vi.fn(async (_model: string, _input: Record<string, unknown>) => ({ response: { summary: '桌边留有活动空间。', lifestyleSignals: ['阅读'] } }));
    await createWorkersAI({ run }).analyzeRoom({ imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2tQAAAABJRU5ErkJggg==', snapshot: { room: 'layout' }, goals: [] });
    expect(run.mock.calls[0][0]).toBe(ROOM_MODEL);
    expect(JSON.stringify(run.mock.calls[0][1])).toContain('image_url');
    expect(JSON.stringify(run.mock.calls[0][1])).toContain('layout');
  });
  it('keeps language instructions and never substitutes image generation', async () => {
    const run = vi.fn(async (_model: string, _input: Record<string, unknown>) => ({ response: plan }));
    await withRequestLocale('ja', () => createWorkersAI({ run }).planLife!({ goalsText: goal.title, idealLife: '', horizonYears: 1 }));
    expect(JSON.stringify(run.mock.calls[0][1])).toContain('Japanese');
    await expect(createWorkersAI({ run }).generateFuture({} as never)).rejects.toThrow('迁移验收');
    expect(run).toHaveBeenCalledOnce();
  });
  it('times out once, never retries and sanitizes upstream failures', async () => {
    const run = vi.fn(() => new Promise<unknown>(() => {}));
    await expect(createWorkersAI({ run }, undefined, 5).planLife!({ goalsText: '创作', idealLife: '', horizonYears: 1 })).rejects.toThrow('超时');
    expect(run).toHaveBeenCalledOnce();
    const failure = createWorkersAI({ run: async () => { throw new Error('secret upstream payload'); } });
    await expect(failure.planLife!({ goalsText: '创作', idealLife: '', horizonYears: 1 })).rejects.toThrow('暂时不可用');
  });
  it('rejects truncated/non-JSON output and caps input before inference', async () => {
    expect(() => parseCloudOutput({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] })).toThrow('未完整');
    expect(() => parseCloudOutput({ response: 'not JSON' })).toThrow('JSON');
    const run = vi.fn(async (_model: string, _input: Record<string, unknown>) => ({ response: plan }));
    await expect(createWorkersAI({ run }).planLife!({ goalsText: '中'.repeat(9000), idealLife: '', horizonYears: 1 })).rejects.toThrow('过长');
    expect(run).not.toHaveBeenCalled();
  });
});
