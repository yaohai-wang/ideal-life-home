import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { completeRoom } from '../src/domain/room-completion';
import { LifeDB, ensureInitialized } from '../src/storage/db';

let database: LifeDB;
const png = () => new Blob([new Uint8Array(256)], { type: 'image/png' });

beforeEach(async () => { database = new LifeDB(`p5-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });

describe('P5 房间完成快照', () => {
  it('冻结图片、房间布置和当时生活设定；重复完成同一修订不会重复保存', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const chapterId = meta.currentChapterId;
    const now = new Date().toISOString();
    const itemId = crypto.randomUUID();
    await database.items.add({ id: itemId, datasetId: meta.activeDatasetId, chapterId, catalogId: 'fern', purchaseOperationId: 'fixture', state: 'placed', x: 3, y: 4, acquiredAt: now });
    await database.profiles.add({ id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId, directions: ['健康'], description: '有空散步', background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', updatedAt: now });
    const first = await completeRoom({ chapterId, expectedRevision: 0, image: png(), database });
    const second = await completeRoom({ chapterId, expectedRevision: 0, image: png(), database });
    expect(first.alreadyCompleted).toBe(false);
    expect(second).toMatchObject({ alreadyCompleted: true, snapshot: { id: first.snapshot.id } });
    expect(await database.images.count()).toBe(1);
    expect(await database.snapshots.count()).toBe(1);
    await database.items.update(itemId, { state: 'inventory', x: undefined, y: undefined });
    await database.profiles.where('chapterId').equals(chapterId).modify({ description: '新的想法' });
    const frozen = (await database.snapshots.get(first.snapshot.id))!;
    expect(frozen.items[0]).toMatchObject({ state: 'placed', x: 3, y: 4 });
    expect(frozen.profile?.description).toBe('有空散步');
    expect((await database.images.get(frozen.imageId))?.size).toBe(256);
  });

  it('图片写入失败时不留下快照或完成标记，旧修订不能提交', async () => {
    const meta = (await database.meta.get('singleton'))!;
    database.images.hook('creating', () => { throw new Error('模拟图片保存失败'); });
    await expect(completeRoom({ chapterId: meta.currentChapterId, expectedRevision: 0, image: png(), database })).rejects.toThrow('模拟图片保存失败');
    expect(await database.snapshots.count()).toBe(0);
    expect((await database.rooms.where('chapterId').equals(meta.currentChapterId).first())?.completedAt).toBeUndefined();
    await expect(completeRoom({ chapterId: meta.currentChapterId, expectedRevision: 2, image: png(), database })).rejects.toThrow('房间已经修改');
  });
});
