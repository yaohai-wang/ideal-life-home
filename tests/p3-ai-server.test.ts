import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { modelRouting, validateGoalSuggestions, type AiService } from '../server/ai';

const goal = { id: '12345678-1234-1234-1234-123456789abc', title: '每周运动三次', direction: '健康', importance: 4, urgency: 3, difficulty: 2 };
const recommendation = { goalId: goal.id, priority: 1, reason: '目标很重要，先从小步开始', taskTitle: '今天散步十分钟', taskKind: 'daily' as const, reward: 20 };
let server: Server | undefined;
afterEach(async () => { if (server) await new Promise<void>((resolve) => server!.close(() => resolve())); server = undefined; });

describe('P3 AI 接口和模型路由', () => {
  it('分别指定目标、房间、生成主模型与图片模型', () => {
    expect(modelRouting({ OPENAI_GOAL_MODEL: 'gpt-6-luna', OPENAI_ROOM_MODEL: 'gpt-6.1-sol', OPENAI_FUTURE_MODEL: 'gpt-6.1-sol', OPENAI_IMAGE_MODEL: 'gpt-image-2.5-flare', OPENAI_IMAGE_QUALITY: 'high' })).toEqual({ goal: 'gpt-6-luna', room: 'gpt-6.1-sol', future: 'gpt-6.1-sol', image: 'gpt-image-2.5-flare', imageQuality: 'high' });
  });
  it('拒绝缺失、重复和非法奖励的模型建议', () => {
    expect(validateGoalSuggestions({ goals: [recommendation] }, [goal])).toEqual([recommendation]);
    expect(() => validateGoalSuggestions({ goals: [] }, [goal])).toThrow('数量');
    expect(() => validateGoalSuggestions({ goals: [{ ...recommendation, reward: 120 }] }, [goal])).toThrow('积分');
    expect(() => validateGoalSuggestions({ goals: [{ ...recommendation, goalId: 'unknown' }] }, [goal])).toThrow('关联');
  });
  it('同一操作编号只调用模型一次，配置响应不泄露密钥', async () => {
    let calls = 0;
    const service: AiService = { analyzeGoals: async () => { calls++; return [recommendation]; }, analyzeRoom: async () => ({ summary: '空间明亮', lifestyleSignals: [] }), generateFuture: async () => ({ base64: 'abc', mimeType: 'image/png', responseId: 'response-1' }) };
    const app = createApp({ service, models: modelRouting({ OPENAI_GOAL_MODEL: 'gpt-6-luna' }) });
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('测试服务未启动');
    const base = `http://127.0.0.1:${address.port}`;
    const health = await (await fetch(`${base}/api/health`)).text();
    expect(health).toContain('gpt-6-luna');
    expect(health).not.toContain('sk-');
    const body = { operationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', profile: { description: '更健康' }, goals: [goal] };
    const submit = () => fetch(`${base}/api/goals/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await submit()).status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await (await submit()).json()).status).toBe('completed');
    expect(calls).toBe(1);
    const saved = await (await fetch(`${base}/api/operations/${body.operationId}`)).json();
    expect(saved.result).toEqual([recommendation]);
    const conflict = await fetch(`${base}/api/goals/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, profile: { description: '不同输入' } }) });
    expect(conflict.status).toBe(409);
  });
  it('API 项目余额不足时给出可理解的错误，不暴露服务端信息', async () => {
    const service: AiService = { analyzeGoals: async () => [], analyzeRoom: async () => ({ summary: '', lifestyleSignals: [] }), generateFuture: async () => { throw Object.assign(new Error('internal'), { status: 429, code: 'credit_balance_exhausted' }); } };
    server = createApp({ service, models: modelRouting({}) }).listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('测试服务未启动');
    const base = `http://127.0.0.1:${address.port}`;
    const id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const submit = await fetch(`${base}/api/future-homes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operationId: id, imageDataUrl: 'data:image/png;base64,AAAA', snapshot: {}, goals: [], style: '自然温暖', futureDegree: '适度未来' }) });
    expect(submit.status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const result = await (await fetch(`${base}/api/operations/${id}`)).json();
    expect(result).toMatchObject({ status: 'failed', error: 'OpenAI API 项目余额不足，请先检查项目额度。' });
    expect(JSON.stringify(result)).not.toContain('internal');
  });
});
