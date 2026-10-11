import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { completeTask, inheritanceLimit } from '../src/domain/actions';
import { startNewChapter } from '../src/domain/chapters';
import { LifeDB, ensureInitialized } from '../src/storage/db';

let database: LifeDB;
const image = () => new Blob([new Uint8Array(300)], { type: 'image/png' });
beforeEach(async () => { database = new LifeDB(`p7-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });

async function seed(itemCount: number) {
  const meta = (await database.meta.get('singleton'))!;
  const now = new Date().toISOString();
  const itemIds: string[] = [];
  for (let i = 0; i < itemCount; i++) {
    const id = crypto.randomUUID(); itemIds.push(id);
    await database.items.add({ id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, catalogId: 'cactus', purchaseOperationId: `fixture-${i}`, state: i === 0 ? 'placed' : 'inventory', x: i === 0 ? 3 : undefined, y: i === 0 ? 4 : undefined, acquiredAt: now });
  }
  const goalId = crypto.randomUUID();
  const doneTaskId = crypto.randomUUID();
  const activeTaskId = crypto.randomUUID();
  await database.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '保持健康', direction: '健康', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
  await database.tasks.bulkAdd([
    { id: doneTaskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: doneTaskId, title: '走路', kind: 'once', reward: 40, status: 'active', createdAt: now },
    { id: activeTaskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: activeTaskId, title: '早睡', kind: 'once', reward: 20, status: 'active', createdAt: now },
  ]);
  await completeTask({ database, taskId: doneTaskId, operationId: 'reward-old' });
  return { meta, itemIds, goalId, doneTaskId, activeTaskId };
}

describe('P7 新章节事务', () => {
  it('10% 向下取整；保留钱包、冻结旧房间、只继承选中实例和未完成行动', async () => {
    const { meta, itemIds, goalId, activeTaskId } = await seed(10);
    const request = { database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 0, operationId: 'new-chapter-1', selectedItemIds: [itemIds[0]], selectedGoalIds: [goalId], title: '第二章', directions: ['自律'], description: '新的生活', roomImage: image() };
    const first = await startNewChapter(request);
    const replay = await startNewChapter(request);
    expect(first.alreadyStarted).toBe(false);
    expect(replay).toMatchObject({ chapterId: first.chapterId, alreadyStarted: true });
    expect(await database.chapters.count()).toBe(2);
    const current = (await database.meta.get('singleton'))!;
    expect(current.currentChapterId).toBe(first.chapterId);
    expect(await database.wallets.get(meta.activeDatasetId)).toMatchObject({ lifetimeGrowth: 40, spendable: 40 });
    const newRoom = (await database.rooms.where('chapterId').equals(first.chapterId).first())!;
    expect(newRoom).toMatchObject({ revision: 0, width: 12, height: 10 });
    expect(await database.items.where('chapterId').equals(first.chapterId).toArray()).toMatchObject([{ id: itemIds[0], state: 'inventory' }]);
    expect((await database.items.where('chapterId').equals(meta.currentChapterId).count())).toBe(9);
    const frozen = (await database.snapshots.where('chapterId').equals(meta.currentChapterId).first())!;
    expect(frozen.items).toHaveLength(10);
    expect(frozen.items.find((item) => item.id === itemIds[0])).toMatchObject({ state: 'placed', x: 3, y: 4 });
    const carriedTasks = await database.tasks.where('chapterId').equals(first.chapterId).toArray();
    expect(carriedTasks).toHaveLength(1);
    expect(carriedTasks[0]).toMatchObject({ sourceId: activeTaskId, status: 'active' });
    expect((await database.chapters.get(meta.currentChapterId))?.status).toBe('archived');
  });

  it('9 件物品没有继承名额；超选和归档中途失败都不改变原章节', async () => {
    const { meta, itemIds } = await seed(9);
    expect(inheritanceLimit(9)).toBe(0);
    const request = { database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 0, operationId: 'new-chapter-9', selectedItemIds: [itemIds[0]], selectedGoalIds: [], title: '第二章', directions: [], description: '', roomImage: image() };
    await expect(startNewChapter(request)).rejects.toThrow('最多只能带入 0 件');
    expect(await database.chapters.count()).toBe(1);
    database.rooms.hook('creating', () => { throw new Error('模拟新房间创建失败'); });
    await expect(startNewChapter({ ...request, selectedItemIds: [] })).rejects.toThrow('模拟新房间创建失败');
    expect((await database.meta.get('singleton'))?.currentChapterId).toBe(meta.currentChapterId);
    expect((await database.chapters.get(meta.currentChapterId))?.status).toBe('current');
    expect(await database.items.where('chapterId').equals(meta.currentChapterId).count()).toBe(9);
    expect(await database.snapshots.count()).toBe(0);
    expect(await database.images.count()).toBe(0);
  });

  it('跨章同日每日行动不重复奖励，连续两次切章仍保留全部历史', async () => {
    const { meta, goalId } = await seed(10);
    const dailyId = crypto.randomUUID();
    await database.tasks.add({ id: dailyId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: dailyId, title: '每日阅读', kind: 'daily', reward: 10, status: 'active', createdAt: new Date().toISOString() });
    const day = new Date(2026, 9, 7, 9, 0);
    await completeTask({ database, taskId: dailyId, operationId: 'daily-old', at: day });
    const first = await startNewChapter({ database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 0, operationId: 'chapter-two', selectedItemIds: [], selectedGoalIds: [goalId], title: '第二章', directions: [], description: '', roomImage: image() });
    const carriedDaily = (await database.tasks.where('chapterId').equals(first.chapterId).toArray()).find((task) => task.sourceId === dailyId)!;
    const sameDay = await completeTask({ database, taskId: carriedDaily.id, operationId: 'daily-new-same-day', at: day });
    const nextDay = await completeTask({ database, taskId: carriedDaily.id, operationId: 'daily-new-next-day', at: new Date(2026, 9, 8, 9, 0) });
    expect([sameDay.awarded, nextDay.awarded]).toEqual([0, 10]);
    const second = await startNewChapter({ database, fromChapterId: first.chapterId, expectedRoomRevision: 0, operationId: 'chapter-three', selectedItemIds: [], selectedGoalIds: [], title: '第三章', directions: [], description: '', roomImage: image() });
    expect(await database.chapters.count()).toBe(3);
    expect(await database.snapshots.count()).toBe(2);
    expect((await database.meta.get('singleton'))?.currentChapterId).toBe(second.chapterId);
    expect(await database.wallets.get(meta.activeDatasetId)).toMatchObject({ lifetimeGrowth: 60, spendable: 60 });
  });
});
