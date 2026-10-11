import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changeRoomShape, saveRoomLayout } from '../src/domain/actions';
import { startNewChapter } from '../src/domain/chapters';
import { completeRoom } from '../src/domain/room-completion';
import { roomCellAt, roomPoint } from '../src/room/draw';
import { LifeDB, ensureInitialized } from '../src/storage/db';

let database: LifeDB;

beforeEach(async () => { database = new LifeDB(`room-shape-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });

async function addPlant() {
  const meta = (await database.meta.get('singleton'))!;
  const id = crypto.randomUUID();
  await database.items.add({ id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, catalogId: 'cactus', purchaseOperationId: crypto.randomUUID(), state: 'inventory', acquiredAt: new Date().toISOString() });
  return id;
}

describe('房间尺寸与楼层', () => {
  it('保存尺寸及楼层，同坐标跨楼层可布置，完成快照保留楼层', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const resized = await changeRoomShape({ database, chapterId: meta.currentChapterId, expectedRevision: 0, width: 8, height: 8, floors: 2 });
    expect(resized).toMatchObject({ width: 8, height: 8, floors: 2, revision: 1 });
    const first = await addPlant(); const second = await addPlant();
    await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: [
      { itemId: first, state: 'placed', x: 4, y: 2, floorLevel: 1 },
      { itemId: second, state: 'placed', x: 4, y: 2, floorLevel: 2 },
    ] });
    expect((await database.items.get(second))?.floorLevel).toBe(2);
    const snapshot = (await completeRoom({ database, chapterId: meta.currentChapterId, expectedRevision: 2, image: new Blob([new Uint8Array(101)], { type: 'image/png' }) })).snapshot;
    expect(snapshot.floors).toBe(2);
    expect(snapshot.items.map((item) => item.floorLevel).sort()).toEqual([1, 2]);
  });

  it('缩小尺寸或减少楼层时拒绝遗失现有家具，记录不变', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await changeRoomShape({ database, chapterId: meta.currentChapterId, expectedRevision: 0, width: 16, height: 12, floors: 3 });
    const plant = await addPlant();
    await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: [{ itemId: plant, state: 'placed', x: 14, y: 10, floorLevel: 3 }] });
    await expect(changeRoomShape({ database, chapterId: meta.currentChapterId, expectedRevision: 2, width: 8, height: 8, floors: 3 })).rejects.toThrow('现有家具无法放进所选房间');
    await expect(changeRoomShape({ database, chapterId: meta.currentChapterId, expectedRevision: 2, width: 16, height: 12, floors: 2 })).rejects.toThrow('现有家具无法放进所选房间');
    expect(await database.rooms.where('chapterId').equals(meta.currentChapterId).first()).toMatchObject({ width: 16, height: 12, floors: 3, revision: 2 });
    expect((await database.items.get(plant))?.floorLevel).toBe(3);
  });

  it('立体画布的格子命中与坐标投影一致', async () => {
    const room = (await database.rooms.toArray())[0];
    const center = roomPoint(room, 4.5, 6.5);
    expect(roomCellAt(room, center.x, center.y)).toEqual({ x: 4, y: 6 });
  });

  it('开启新章时保留旧章多层快照，新房间没有已摆放家具', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await changeRoomShape({ database, chapterId: meta.currentChapterId, expectedRevision: 0, width: 12, height: 10, floors: 2 });
    const plant = await addPlant();
    await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: [{ itemId: plant, state: 'placed', x: 3, y: 4, floorLevel: 2 }] });
    const result = await startNewChapter({ database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 2, operationId: crypto.randomUUID(), selectedItemIds: [], selectedGoalIds: [], title: '第二章', directions: ['健康'], description: '', roomImage: new Blob([new Uint8Array(101)], { type: 'image/png' }) });
    const newRoom = await database.rooms.where('chapterId').equals(result.chapterId).first();
    const oldSnapshot = await database.snapshots.where('chapterId').equals(meta.currentChapterId).first();
    expect(newRoom).toMatchObject({ floors: 2, revision: 0 });
    expect(await database.items.where('chapterId').equals(result.chapterId).count()).toBe(0);
    expect(oldSnapshot).toMatchObject({ floors: 2, items: [{ id: plant, floorLevel: 2 }] });
  });
});
