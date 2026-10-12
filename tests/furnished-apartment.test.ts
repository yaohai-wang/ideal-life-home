import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LifeDB, ensureInitialized, type ItemRecord, type RoomRecord } from '../src/storage/db';
import { createFurnishedApartmentLayout } from '../src/config/furnished-apartment';
import { applyFurnishedApartmentToCurrentRoom, furnishedApartmentBackupId, restoreRoomBeforeFurnishedApartment, type FurnishedApartmentScope } from '../src/domain/furnished-apartment';
import { completeTask, purchaseItem, validateHouseLayout } from '../src/domain/actions';
import { grantStarterPoints } from '../src/domain/life-journal';
import { exportBackup, inspectBackup } from '../src/domain/backup';
import { saveRoomEdit } from '../src/domain/room-edit';
import { getStations } from '../src/room/house-layout';

let database: LifeDB, scope: FurnishedApartmentScope, originalRoom: RoomRecord;
let existingBed: ItemRecord, existingFloor: ItemRecord, extraFern: ItemRecord;
const now = '2026-10-11T08:00:00.000Z';
const dump = (database: LifeDB) => Promise.all(database.tables.map(async table => [table.name, await table.toArray()] as const)).then(Object.fromEntries);

beforeEach(async () => {
  database = new LifeDB(`furnished-apartment-${crypto.randomUUID()}`);
  const meta = await ensureInitialized(database);
  scope = { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId };
  const { datasetId, chapterId } = scope;
  await grantStarterPoints(database);
  await database.profiles.add({ id: 'profile', datasetId, chapterId, directions: ['健康'], description: '原有愿景', background: '保留原文', availableTime: '30分钟', difficulty: '适中', values: '家人', habits: '散步', socialPreference: '独处', desiredFeeling: '平静', updatedAt: now });
  await database.goals.add({ id: 'goal', datasetId, chapterId, sourceId: 'goal-source', title: '我的目标', direction: '健康', importance: 4, urgency: 2, difficulty: 1, status: 'active', createdAt: now });
  await database.tasks.add({ id: 'task', datasetId, chapterId, sourceId: 'task-source', goalId: 'goal', title: '每天散步', kind: 'daily', reward: 20, status: 'active', createdAt: now });
  await completeTask({ taskId: 'task', operationId: 'walk-reward', database, at: new Date(now) });
  await database.preferences.add({ id: datasetId, datasetId, quality: 'standard', character: 'male', locale: 'ja', updatedAt: now });
  await database.drafts.add({ id: 'my-vision-draft', datasetId, chapterId, kind: 'vision', data: { text: '还没提交的愿景' }, updatedAt: now });
  existingBed = (await purchaseItem({ catalogId: 'cottage-bed-cream', operationId: 'bed-purchase', database })).item;
  existingFloor = (await purchaseItem({ catalogId: 'floor-oak', operationId: 'floor-purchase', database })).item;
  extraFern = (await purchaseItem({ catalogId: 'fern', operationId: 'fern-purchase', database })).item;
  existingBed = { ...existingBed, state: 'placed', x: 1, y: 1, floorLevel: 2, rotation: 90, interaction: { lightOn: false } };
  existingFloor = { ...existingFloor, state: 'floor' };
  extraFern = { ...extraFern, state: 'placed', x: 5, y: 5, floorLevel: 1 };
  await database.items.bulkPut([existingBed, existingFloor, extraFern]);
  const room = (await database.rooms.where('chapterId').equals(chapterId).first())!;
  originalRoom = { ...room, floors: 2, floorNames: ['原来一层', '原来二层'], windows: [], walls: [], floorItemId: existingFloor.id,
    stations: getStations(room).map(station => ({ ...station, state: 'inventory' })), revision: 4, completedAt: now };
  await database.rooms.put(originalRoom);
  await database.chapters.add({ id: 'archived-chapter', datasetId, title: '旧档案', startedAt: now, endedAt: now, status: 'archived' });
  await database.rooms.add({ id: 'archived-room', datasetId, chapterId: 'archived-chapter', width: 9, height: 9, floors: 1, revision: 3, updatedAt: now });
});
afterEach(async () => { vi.restoreAllMocks(); await database.delete(); });

describe('把授权户型保存为现有正式房间', () => {
  it('复用持有家具，保留旧物和所有非房间资料，地板绑定支持正常布置保存与备份', async () => {
    const before = await dump(database);
    const result = await applyFurnishedApartmentToCurrentRoom({ ...scope, expectedRevision: 4 }, database);
    expect(result.applied).toBe(true);
    expect(result.room).toMatchObject({ id: originalRoom.id, datasetId: scope.datasetId, chapterId: scope.chapterId, width: 12, height: 24, floors: 1, revision: 5 });
    expect(result.room.completedAt).toBeUndefined();
    expect(result.room.stations).toHaveLength(7);
    expect(result.room.stations!.every(station => station.state === 'placed')).toBe(true);
    expect(result.items.filter(item => item.state === 'placed')).toHaveLength(createFurnishedApartmentLayout().furniture.length);
    expect(result.reusedItemIds).toEqual(expect.arrayContaining([existingBed.id, existingFloor.id]));
    expect(result.items.find(item => item.id === existingBed.id)).toMatchObject({ purchaseOperationId: 'bed-purchase', acquiredAt: existingBed.acquiredAt, state: 'placed', floorLevel: 1 });
    expect(result.items.find(item => item.id === extraFern.id)).toMatchObject({ state: 'inventory', purchaseOperationId: 'fern-purchase' });
    expect(result.items.find(item => item.id === extraFern.id)?.x).toBeUndefined();
    for (const region of result.room.regions!) expect(result.items.find(item => item.id === region.floorItemId)).toMatchObject({ catalogId: region.floorCatalogId, state: 'floor' });
    expect(() => validateHouseLayout(result.room, result.room.walls!, result.room.stations!, result.items)).not.toThrow();
    const after = await dump(database);
    for (const [name, rows] of Object.entries(before)) if (!['meta', 'rooms', 'items', 'ledger', 'drafts'].includes(name)) expect(after[name], name).toEqual(rows);
    expect(after.rooms.find((room: RoomRecord) => room.id === 'archived-room')).toEqual(before.rooms.find((room: RoomRecord) => room.id === 'archived-room'));
    expect(after.ledger).toEqual(expect.arrayContaining(before.ledger));
    expect(after.ledger.filter((row: { id: string }) => !before.ledger.some((original: { id: string }) => original.id === row.id)).every((row: { amount: number }) => row.amount === 0)).toBe(true);
    expect(await database.drafts.get('my-vision-draft')).toEqual(before.drafts[0]);
    const marker = await database.drafts.get(result.backupId);
    expect(marker?.data).toMatchObject({ status: 'applied', before: { room: originalRoom, items: expect.arrayContaining([existingBed, existingFloor, extraFern]) } });
    const saved = await saveRoomEdit({ chapterId: scope.chapterId, expectedRevision: 5, candidate: { room: result.room, items: result.items }, database });
    expect(saved.after.room.regions!.every(region => region.floorItemId && region.floorCatalogId)).toBe(true);
    const backup = await inspectBackup((await exportBackup(database)).blob);
    expect(backup.data.items).toHaveLength(result.items.length);
  });

  it('并行、刷新后重复调用不再赠送家具，也不覆盖安装后的自主修改', async () => {
    const results = await Promise.all([applyFurnishedApartmentToCurrentRoom(scope, database), applyFurnishedApartmentToCurrentRoom(scope, database)]);
    expect(results.filter(result => result.applied)).toHaveLength(1);
    const installed = results.find(result => result.applied)!;
    await database.rooms.update(originalRoom.id, { floorNames: ['我的正式家'], revision: 17 });
    const before = await dump(database), name = database.name;
    database.close(); database = new LifeDB(name);
    const repeated = await applyFurnishedApartmentToCurrentRoom({ ...scope, expectedRevision: 0 }, database);
    expect(repeated).toMatchObject({ applied: false, status: 'applied', backupId: installed.backupId, room: { floorNames: ['我的正式家'], revision: 17 } });
    expect(await dump(database)).toEqual(before);
  });

  it('写入失败会同时回滚备份、赠送记录、家具、房间与元数据', async () => {
    const before = await dump(database);
    vi.spyOn(database.rooms, 'put').mockRejectedValueOnce(new Error('模拟房间写入失败'));
    await expect(applyFurnishedApartmentToCurrentRoom(scope, database)).rejects.toThrow('模拟房间写入失败');
    expect(await dump(database)).toEqual(before);
  });

  it('过期房间版本和其他数据集或章节不能被误覆盖', async () => {
    const before = await dump(database);
    for (const input of [{ ...scope, expectedRevision: 3 }, { ...scope, datasetId: 'different-dataset' }, { ...scope, chapterId: 'archived-chapter' }])
      await expect(applyFurnishedApartmentToCurrentRoom(input, database)).rejects.toThrow();
    expect(await dump(database)).toEqual(before);
  });

  it('恢复旧房间和旧物状态，新增及后来购买物品留库存，一次性标记阻止重新覆盖', async () => {
    const installed = await applyFurnishedApartmentToCurrentRoom(scope, database);
    const later = (await purchaseItem({ catalogId: 'cactus', operationId: 'later-purchase', database })).item;
    const wallet = await database.wallets.get(scope.datasetId);
    const restored = await restoreRoomBeforeFurnishedApartment({ ...scope, expectedRevision: installed.room.revision }, database);
    expect(restored.room).toEqual({ ...originalRoom, revision: installed.room.revision + 1, updatedAt: restored.room.updatedAt });
    for (const original of [existingBed, existingFloor, extraFern]) expect(await database.items.get(original.id)).toEqual(original);
    expect(restored.items.filter(item => installed.addedItemIds.includes(item.id) || item.id === later.id).every(item => item.state === 'inventory')).toBe(true);
    expect(await database.wallets.get(scope.datasetId)).toEqual(wallet);
    const before = await dump(database);
    expect(await applyFurnishedApartmentToCurrentRoom(scope, database)).toMatchObject({ applied: false, status: 'restored' });
    expect(await restoreRoomBeforeFurnishedApartment(scope, database)).toMatchObject({ status: 'restored' });
    expect(await dump(database)).toEqual(before);
    await expect(inspectBackup((await exportBackup(database)).blob)).resolves.toBeDefined();
  });

  it('账户缓存必须显式授权current作用域，默认local不写入登录账号', async () => {
    const account = new LifeDB(`ideal-life-account-test-${crypto.randomUUID()}`);
    try {
      const meta = await ensureInitialized(account);
      const accountScope = { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId };
      const before = await dump(account);
      await expect(applyFurnishedApartmentToCurrentRoom(accountScope, account)).rejects.toThrow('仅用于当前本地账户');
      expect(await dump(account)).toEqual(before);
      const result = await applyFurnishedApartmentToCurrentRoom({ ...accountScope, accountScope: 'current' }, account);
      expect(result.applied).toBe(true);
      expect(await account.drafts.get(furnishedApartmentBackupId(accountScope.datasetId, accountScope.chapterId))).toBeDefined();
    } finally { await account.delete(); }
  });
});
