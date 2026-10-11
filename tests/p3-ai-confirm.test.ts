import 'fake-indexeddb/auto';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { beginAiOperation, updateAiOperation } from '../src/domain/ai-operations';
import { confirmGoalSuggestions } from '../src/domain/planning';
import { LifeDB, ensureInitialized } from '../src/storage/db';

let database: LifeDB;
beforeEach(async () => { database = new LifeDB(`p3-ai-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });

describe('P3 AI 建议确认', () => {
  it('确认前保持原计划，确认后增加行动和排序；重复确认不重复添加', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const now = new Date().toISOString();
    const goalId = crypto.randomUUID();
    await database.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '多运动', direction: '健康', importance: 4, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await beginAiOperation({ id: 'analysis-1', kind: 'goal', inputSnapshot: { goalId } }, database);
    await updateAiOperation('analysis-1', 'received', { result: [{ goalId, priority: 1, reason: '重要且容易开始', taskTitle: '散步十分钟', taskKind: 'daily', reward: 20 }] }, database);
    expect(await database.tasks.count()).toBe(0);
    expect((await database.goals.get(goalId))?.priority).toBeUndefined();
    await confirmGoalSuggestions('analysis-1', [{ goalId, taskTitle: '晚饭后散步', taskKind: 'daily', reward: 30 }], database);
    expect(await database.tasks.toArray()).toMatchObject([{ title: '晚饭后散步', reward: 30, goalId }]);
    expect(await database.goals.get(goalId)).toMatchObject({ priority: 1, aiReason: '重要且容易开始', suggestionVersion: 1 });
    await expect(confirmGoalSuggestions('analysis-1', [{ goalId, taskTitle: '重复', taskKind: 'daily', reward: 30 }], database)).rejects.toThrow('没有可确认');
    expect(await database.tasks.count()).toBe(1);
  });
  it('无效积分回滚全部目标更新', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const id = crypto.randomUUID();
    await database.goals.add({ id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: id, title: '阅读', direction: '学习', importance: 3, urgency: 2, difficulty: 2, status: 'active', createdAt: new Date().toISOString() });
    await beginAiOperation({ id: 'analysis-2', kind: 'goal', inputSnapshot: {} }, database);
    await updateAiOperation('analysis-2', 'received', { result: [{ goalId: id, priority: 1, reason: '先读一页', taskTitle: '读书', taskKind: 'once', reward: 20 }] }, database);
    await expect(confirmGoalSuggestions('analysis-2', [{ goalId: id, taskTitle: '读书', taskKind: 'once', reward: 101 }], database)).rejects.toThrow('无效');
    expect(await database.tasks.count()).toBe(0);
    expect((await database.goals.get(id))?.priority).toBeUndefined();
  });
});
