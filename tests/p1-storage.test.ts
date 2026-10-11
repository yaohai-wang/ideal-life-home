import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { LifeDB, currentContext, ensureInitialized } from '../src/storage/db';

const opened: LifeDB[] = [];
afterEach(async () => {
  for (const database of opened) {
    try { await database.delete(); } catch { /* another instance may have deleted the same name */ }
  }
  opened.length = 0;
});

describe('P1 浏览器数据基础', () => {
  it('首次打开只建立一个当前章节、空房间和零余额', async () => {
    const database = new LifeDB(`p1-${crypto.randomUUID()}`);
    opened.push(database);
    const meta = await ensureInitialized(database);
    const again = await ensureInitialized(database);
    const context = await currentContext(database);
    expect(again).toEqual(meta);
    expect(await database.chapters.count()).toBe(1);
    expect(await database.rooms.count()).toBe(1);
    expect(context.room).toMatchObject({ width: 12, height: 10, revision: 0 });
    expect(context.wallet).toMatchObject({ lifetimeGrowth: 0, spendable: 0 });
    expect(await database.goals.count()).toBe(0);
    expect(await database.items.count()).toBe(0);
  });

  it('关闭后重新打开同一个数据库仍能读到原章节和钱包', async () => {
    const name = `p1-persist-${crypto.randomUUID()}`;
    const first = new LifeDB(name);
    const meta = await ensureInitialized(first);
    first.close();
    const reopened = new LifeDB(name);
    opened.push(reopened);
    const context = await currentContext(reopened);
    expect(context.meta.activeDatasetId).toBe(meta.activeDatasetId);
    expect(context.meta.currentChapterId).toBe(meta.currentChapterId);
    expect(context.wallet.spendable).toBe(0);
  });
});
