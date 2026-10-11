import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalogById } from '../src/config/catalog';
import { completeTask, inheritanceLimit, purchaseItem, saveRoomLayout, verifyLedger } from '../src/domain/actions';
import { LifeDB, ensureInitialized, type TaskKind } from '../src/storage/db';

let database: LifeDB;

beforeEach(async () => {
  database = new LifeDB(`p2-${crypto.randomUUID()}`);
  await ensureInitialized(database);
});
afterEach(async () => { await database.delete(); });

async function addTask(title: string, kind: TaskKind, reward: number) {
  const meta = (await database.meta.get('singleton'))!;
  const goalId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const now = new Date().toISOString();
  await database.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: `${title}目标`, direction: '健康', importance: 3, urgency: 3, difficulty: 3, status: 'active', createdAt: now });
  await database.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title, kind, reward, status: 'active', createdAt: now });
  return taskId;
}

async function earn(reward: number) {
  const taskId = await addTask(`获得${reward}积分`, 'once', reward);
  return completeTask({ database, taskId, operationId: crypto.randomUUID() });
}

describe('P2 任务与账目', () => {
  it('一次性任务并发点击只奖励一次，重开数据库也不重放', async () => {
    const taskId = await addTask('散步', 'once', 20);
    const results = await Promise.all([
      completeTask({ database, taskId, operationId: 'op-walk-1' }),
      completeTask({ database, taskId, operationId: 'op-walk-2' }),
    ]);
    expect(results.map((result) => result.awarded).sort()).toEqual([0, 20]);
    expect(await database.completions.count()).toBe(1);
    expect(await database.ledger.count()).toBe(1);
    const name = database.name;
    database.close();
    database = new LifeDB(name);
    const afterReload = await completeTask({ database, taskId, operationId: 'op-walk-3' });
    expect(afterReload.awarded).toBe(0);
    expect((await verifyLedger(database))).toEqual({ valid: true, growth: 20, spendable: 20 });
  });

  it('每日任务在同一本地日期只奖励一次，次日可以再完成', async () => {
    const taskId = await addTask('阅读', 'daily', 10);
    const firstDay = new Date(2026, 9, 7, 9, 0);
    const nextDay = new Date(2026, 9, 8, 9, 0);
    const first = await completeTask({ database, taskId, operationId: 'op-read-1', at: firstDay });
    const repeated = await completeTask({ database, taskId, operationId: 'op-read-2', at: firstDay });
    const next = await completeTask({ database, taskId, operationId: 'op-read-3', at: nextDay });
    expect([first.awarded, repeated.awarded, next.awarded]).toEqual([10, 0, 10]);
    expect(await database.completions.count()).toBe(2);
    expect((await verifyLedger(database)).valid).toBe(true);
  });

  it('收入 100 和 20，再花 30 后，累计成长与可用余额分别为 120 和 90', async () => {
    await earn(100);
    await earn(20);
    expect(catalogById.get('fern')?.price).toBe(30);
    const bought = await purchaseItem({ database, catalogId: 'fern', operationId: 'buy-fern' });
    expect(bought.spent).toBe(30);
    const replay = await purchaseItem({ database, catalogId: 'fern', operationId: 'buy-fern' });
    expect(replay).toMatchObject({ spent: 0, alreadyPurchased: true });
    expect(await database.items.count()).toBe(1);
    const check = await verifyLedger(database);
    expect(check).toEqual({ valid: true, growth: 120, spendable: 90 });
  });

  it('余额不足时拒绝购买，扣款后创建物品失败会整体回滚', async () => {
    await expect(purchaseItem({ database, catalogId: 'bed', operationId: 'no-money' })).rejects.toThrow('可用积分不足');
    expect(await database.items.count()).toBe(0);
    expect(await database.ledger.count()).toBe(0);
    await earn(100);
    database.items.hook('creating', () => { throw new Error('模拟库存写入失败'); });
    await expect(purchaseItem({ database, catalogId: 'fern', operationId: 'write-fails' })).rejects.toThrow('模拟库存写入失败');
    expect(await database.items.count()).toBe(0);
    expect(await database.ledger.count()).toBe(1);
    expect((await verifyLedger(database))).toEqual({ valid: true, growth: 100, spendable: 100 });
  });
});

describe('P2 房间与物品规则', () => {
  it('摆放、移动与收回不改变持有件数；越界和重叠不能写入', async () => {
    await earn(100);
    const first = (await purchaseItem({ database, catalogId: 'cactus', operationId: 'buy-cactus-1' })).item;
    const second = (await purchaseItem({ database, catalogId: 'cactus', operationId: 'buy-cactus-2' })).item;
    const meta = (await database.meta.get('singleton'))!;
    const valid = await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 0, placements: [
      { itemId: first.id, state: 'placed', x: 5, y: 2 }, { itemId: second.id, state: 'placed', x: 6, y: 2 },
    ] });
    expect(valid.revision).toBe(1);
    const overlapping = [
      { itemId: first.id, state: 'placed' as const, x: 5, y: 2 }, { itemId: second.id, state: 'placed' as const, x: 5, y: 2 },
    ];
    await expect(saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: overlapping })).rejects.toThrow('已有其他物品');
    await expect(saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: [
      { itemId: first.id, state: 'placed', x: 12, y: 0 }, { itemId: second.id, state: 'inventory' },
    ] })).rejects.toThrow('超出了房间边界');
    const moved = await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: [
      { itemId: first.id, state: 'inventory' }, { itemId: second.id, state: 'placed', x: 5, y: 5 },
    ] });
    expect(moved.revision).toBe(2);
    expect(await database.items.count()).toBe(2);
    expect((await database.items.get(first.id))?.state).toBe('inventory');
    expect((await database.items.get(second.id))?.x).toBe(5);
  });

  it('过期房间修订不能覆盖新布局', async () => {
    await earn(100);
    const item = (await purchaseItem({ database, catalogId: 'fern', operationId: 'buy-fern-room' })).item;
    const meta = (await database.meta.get('singleton'))!;
    await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 0, placements: [{ itemId: item.id, state: 'placed', x: 5, y: 2 }] });
    await expect(saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 0, placements: [{ itemId: item.id, state: 'placed', x: 1, y: 1 }] })).rejects.toThrow('其他页面修改');
    expect((await database.items.get(item.id))?.x).toBe(5);
  });

  it('墙纸和地板各占一个槽位，更换后旧件回库存且件数不变', async () => {
    await earn(100);
    await earn(100);
    const firstWall = (await purchaseItem({ database, catalogId: 'wall-sky', operationId: 'buy-wall-1' })).item;
    const secondWall = (await purchaseItem({ database, catalogId: 'wall-wood', operationId: 'buy-wall-2' })).item;
    const floor = (await purchaseItem({ database, catalogId: 'floor-oak', operationId: 'buy-floor' })).item;
    const plant = (await purchaseItem({ database, catalogId: 'cactus', operationId: 'buy-plant' })).item;
    const meta = (await database.meta.get('singleton'))!;
    await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 0, placements: [
      { itemId: firstWall.id, state: 'wall' }, { itemId: secondWall.id, state: 'inventory' },
      { itemId: floor.id, state: 'floor' }, { itemId: plant.id, state: 'placed', x: 2, y: 2 },
    ] });
    const afterSwitch = await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: [
      { itemId: firstWall.id, state: 'inventory' }, { itemId: secondWall.id, state: 'wall' },
      { itemId: floor.id, state: 'floor' }, { itemId: plant.id, state: 'placed', x: 2, y: 2 },
    ] });
    expect(afterSwitch.wallItemId).toBe(secondWall.id);
    expect(afterSwitch.floorItemId).toBe(floor.id);
    expect((await database.items.get(firstWall.id))?.state).toBe('inventory');
    expect(await database.items.where('chapterId').equals(meta.currentChapterId).count()).toBe(4);
    expect((await verifyLedger(database)).valid).toBe(true);
  });

  it('继承限额严格向下取整', () => {
    expect([9, 10, 25, 47, 100].map(inheritanceLimit)).toEqual([0, 1, 2, 4, 10]);
  });
});
