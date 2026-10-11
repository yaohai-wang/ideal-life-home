import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createHash } from 'node:crypto';
import { PersistentOperationStore } from '../server/operation-store';
import { createApp, validateCorrectionRequest } from '../server/app';
import { modelRouting, type AiService } from '../server/ai';
import { remapRecoveredResult } from '../src/ai/task-coordinator';

const directories: string[] = [], servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});
const directory = () => { const path = mkdtempSync(join(tmpdir(), 'life-operation-test-')); directories.push(path); return path; };
const service = (planLife: NonNullable<AiService['planLife']>): AiService => ({ analyzeGoals: async () => [], analyzeRoom: async () => ({ summary: '', lifestyleSignals: [] }), generateFuture: async () => ({ base64: '', mimeType: 'image/png', responseId: '' }), planLife });
async function listen(path: string, ai: AiService) {
  const server = createApp({ service: ai, models: modelRouting({}), operationDirectory: path }).listen(0, '127.0.0.1'); servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('服务未启动');
  return { server, base: `http://127.0.0.1:${address.port}` };
}
const post = (base: string, path: string, body?: unknown) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const plan = { summary: '认真生活。', goals: [{ title: '做完作品集', direction: '创作', importance: 4, reason: '自己选择的目标。' }] };

describe('持久化 AI 操作恢复', () => {
  it('完成结果与幂等元数据跨服务重启保留，确认清结果但不重新调用', async () => {
    const path = directory(); let calls = 0;
    const ai = service(async () => { calls++; return plan; });
    const first = await listen(path, ai);
    const body = { operationId: crypto.randomUUID(), goalsText: '不能落盘的请求原文', idealLife: '', horizonYears: 2 };
    expect((await post(first.base, '/api/life/plan', body)).status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const disk = readdirSync(path).map((name) => readFileSync(join(path, name), 'utf8')).join('');
    expect(disk).not.toContain(body.goalsText);
    await new Promise<void>((resolve) => first.server.close(() => resolve())); servers.splice(servers.indexOf(first.server),1);
    const second = await listen(path, ai);
    expect(await (await fetch(`${second.base}/api/operations/${body.operationId}`)).json()).toMatchObject({ status: 'completed', result: plan });
    await post(second.base, `/api/operations/${body.operationId}/ack`);
    expect(readdirSync(path).filter((name) => name.endsWith('.result.json'))).toHaveLength(0);
    expect(await (await post(second.base, '/api/life/plan', body)).json()).toMatchObject({ status: 'completed' });
    expect(calls).toBe(1);
    const store = new PersistentOperationStore(path);
    expect(store.get(body.operationId)).toMatchObject({ acknowledged: true });
    expect(store.get(body.operationId)?.result).toBeUndefined();
  });
  it('中断中任务重启后为 unknown，相同编号只查询，不重放模型；主动弃用保留墓碑', async () => {
    const path = directory(); let calls = 0;
    const body = { operationId: crypto.randomUUID(), goalsText: '完成作品集', idealLife: '', horizonYears: 2 };
    const store = new PersistentOperationStore(path);
    store.set(body.operationId, { id: body.operationId, kind: 'life', fingerprint: createHash('sha256').update(JSON.stringify(body)).digest('hex'), createdAt: Date.now(), status: 'running' });
    const running = await listen(path, service(async () => { calls++; return plan; }));
    expect(await (await fetch(`${running.base}/api/operations/${body.operationId}`)).json()).toMatchObject({ status: 'unknown' });
    expect(await (await post(running.base, '/api/life/plan', body)).json()).toMatchObject({ status: 'unknown' });
    expect(calls).toBe(0);
    expect((await post(running.base, `/api/operations/${body.operationId}/ack`, { discard: true })).status).toBe(200);
    expect(new PersistentOperationStore(path).get(body.operationId)).toMatchObject({ status: 'unknown', acknowledged: true });
  });
  it('归档更正接口限定单条描述、原日期、原目标并剔除额外字段', () => {
    const input = { operationId: crypto.randomUUID(), description: ' 更新作品集首页 ', day: '2026-10-07', goal: { id: crypto.randomUUID(), title: '完成作品集', direction: '创作', importance: 5, privateData: '不发送' }, originalText: '不发送' };
    const actual = validateCorrectionRequest(input);
    expect(actual.description).toBe('更新作品集首页'); expect(JSON.stringify(actual)).not.toContain('不发送');
    expect(() => validateCorrectionRequest({ ...input, goal: { ...input.goal, importance: 10 } })).toThrow('原目标');
  });
  it('恢复结果按实体字段映射，原文和 sourceId 不被误替换', () => {
    expect(remapRecoveredResult({ id: 'old', goalId: 'old', goalIds: ['old'], sourceId: 'old', text: 'old', nested: [{ targetRecordId: 'old' }] }, { old: 'new' }))
      .toEqual({ id: 'new', goalId: 'new', goalIds: ['new'], sourceId: 'old', text: 'old', nested: [{ targetRecordId: 'new' }] });
  });
});
