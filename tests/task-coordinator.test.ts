import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureInitialized } from '../src/storage/db';
import { beginAiOperation, updateAiOperation } from '../src/domain/ai-operations';
import { recoverAiTask, startAiTask } from '../src/ai/task-coordinator';
import { saveDraft } from '../src/domain/drafts';

beforeEach(async () => { await db.delete(); await db.open(); await ensureInitialized(); });
afterEach(async () => { vi.restoreAllMocks(); await db.delete(); });
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const request = async () => { const id = crypto.randomUUID(); await beginAiOperation({ id, kind: 'daily', inputSnapshot: { text: '临时原文', day: '2026-10-07' } }); return id; };

describe('跨模块 AI 任务协调', () => {
  it('同一操作只 POST 一次，后续恢复只 GET 原编号', async () => {
    const id = await request();
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response({ id, kind: 'daily', status: 'running' })).mockResolvedValueOnce(response({ id, kind: 'daily', status: 'completed', result: [] }));
    await startAiTask(id, '/api/daily/evaluate', { operationId: id });
    await startAiTask(id, '/api/daily/evaluate', { operationId: id });
    expect(fetcher.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([['/api/daily/evaluate','POST'],[`/api/operations/${id}`,'GET']]);
    expect((await db.aiOperations.get(id))?.status).toBe('received');
  });
  it('恢复的未知任务查询 recoveryId 并映射关联目标，不产生付费 POST', async () => {
    const id = await request(), originalId = crypto.randomUUID(), oldGoal = crypto.randomUUID(), newGoal = crypto.randomUUID();
    await db.aiOperations.update(id, { status: 'unknown', recoveryId: originalId, referenceMap: { [oldGoal]: newGoal } });
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ id: originalId, kind: 'daily', status: 'completed', result: [{ goalId: oldGoal, title: oldGoal }] }));
    await startAiTask(id, '/api/daily/evaluate', {});
    expect(fetcher.mock.calls[0][0]).toBe(`/api/operations/${originalId}`);
    expect(fetcher.mock.calls[0][1]?.method).toBeUndefined();
    expect((await db.aiOperations.get(id))?.result).toEqual([{ goalId: newGoal, title: oldGoal }]);
  });
  it('请求弃用后晚到结果不会恢复原文或影响新草稿', async () => {
    const id = await request(); let finish!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const processing = startAiTask(id, '/api/daily/evaluate', {});
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await updateAiOperation(id, 'abandoned');
    const meta = (await db.meta.get('singleton'))!;
    const draft = await saveDraft({ kind: 'journal', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, scopeId: `${meta.currentChapterId}:2026-10-07`, data: { text: '新的输入' } });
    finish(response({ id, kind: 'daily', status: 'completed', result: [{ title: '旧结果' }] })); await processing;
    expect((await db.aiOperations.get(id))?.status).toBe('abandoned');
    expect((await db.aiOperations.get(id))?.result).toBeUndefined();
    expect(await db.drafts.get(draft.id)).toEqual(draft);
  });
  it('当前章切换后晚到结果留在原任务，不写入新章', async () => {
    const id = await request(); let finish!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const processing = startAiTask(id, '/api/daily/evaluate', {});
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await db.meta.update('singleton', { currentChapterId: crypto.randomUUID() });
    finish(response({ id, kind: 'daily', status: 'completed', result: [] })); await processing;
    expect((await db.aiOperations.get(id))?.status).toBe('running');
    expect(await db.completions.count()).toBe(0);
  });
  it('连接中断进入 unknown，后续查询失败也不重发 POST', async () => {
    const id = await request(); const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('网络中断'));
    await expect(startAiTask(id, '/api/daily/evaluate', {})).rejects.toThrow('网络中断');
    expect((await db.aiOperations.get(id))?.status).toBe('unknown');
    await expect(recoverAiTask(id)).rejects.toThrow('网络中断');
    expect(fetcher.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['POST', 'GET']);
  });
});
