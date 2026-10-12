import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LifeDB, ensureInitialized, type ItemRecord, type RoomRecord } from '../src/storage/db';
import { createFurnishedApartmentLayout, createLivingWallApartmentLayout } from '../src/config/furnished-apartment';
import { applyFurnishedApartmentToCurrentRoom, furnishedApartmentBackupId, type FurnishedApartmentScope } from '../src/domain/furnished-apartment';
import { applyFurnishedApartmentRevision, furnishedApartmentRevisionBackupId } from '../src/domain/furnished-apartment-revision';
import { grantStarterPoints } from '../src/domain/life-journal';
import { purchaseItem, validateHouseLayout } from '../src/domain/actions';
import { exportBackup, inspectBackup } from '../src/domain/backup';
import { readAccountSnapshot, validateAccountSnapshot } from '../src/account/snapshot';

let database: LifeDB, scope: FurnishedApartmentScope;
let installedRoom: RoomRecord, installedItems: ItemRecord[];
const dump = (database: LifeDB) => Promise.all(database.tables.map(async table => [table.name, await table.toArray()] as const)).then(Object.fromEntries);
const source = createFurnishedApartmentLayout();
function fixture(key: string) {
  const definition = source.furniture.find(item => item.key === key)!;
  return installedItems.find(item => item.catalogId === definition.catalogId && item.x === definition.x && item.y === definition.y && (item.rotation ?? 0) === definition.rotation)!;
}

beforeEach(async () => {
  database = new LifeDB(`apartment-revision-${crypto.randomUUID()}`);
  const meta = await ensureInitialized(database);
  scope = { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId };
  await grantStarterPoints(database);
  const installation = await applyFurnishedApartmentToCurrentRoom(scope, database);
  installedRoom = installation.room; installedItems = installation.items;
});
afterEach(async () => { vi.restoreAllMocks(); await database.delete(); });

describe('只修订淋浴与窗框间隙及客餐厅西墙挂画', () => {
  it('仅移动两淋浴房与7挂画/西侧2窗，其他家具、墙、区域、购买物品和生活资料保持原值', async () => {
    const added = (await purchaseItem({ catalogId: 'cottage-bath-shower-enclosure', operationId: 'later-shower', database })).item;
    const laterPlant = (await purchaseItem({ catalogId: 'cactus', operationId: 'later-plant', database })).item;
    await database.items.put({ ...laterPlant, state: 'placed', x: 7, y: 7, rotation: 90, floorLevel: 1 });
    const cupboard = fixture('entrance-shoe-cabinet');
    await database.items.update(cupboard.id, { interaction: { doorOpen: true } });
    const room = { ...installedRoom, floorNames: ['我的家'], environment: { season: 'winter' as const, hour: 21, timeMode: 'manual' as const },
      walls: [...installedRoom.walls!, { id: 'my-own-wall', x1: 5.5, x2: 5.5, y1: 18.5, y2: 19, floorLevel: 1 }],
      windows: installedRoom.windows!.map(window => window.id === 'apartment-dining-window' ? { ...window, open: true, frameMaterial: 'white' as const, height: 1.2, sill: 0.9 } : window) };
    await database.rooms.put(room);
    await database.preferences.add({ id: scope.datasetId, datasetId: scope.datasetId, quality: 'standard', character: 'female', locale: 'zh', updatedAt: '2026-10-11T00:00:00.000Z' });
    await database.drafts.add({ id: 'my-vision', datasetId: scope.datasetId, chapterId: scope.chapterId, kind: 'vision', data: { text: '我的原愿景内容' }, updatedAt: '2026-10-11T00:00:00.000Z' });
    const before = await dump(database);
    const result = await applyFurnishedApartmentRevision({ ...scope, expectedRevision: room.revision }, database);
    expect(result.applied).toBe(true);
    expect(new Set(result.movedItemIds)).toEqual(new Set([fixture('guest-shower').id, fixture('south-bath-shower').id]));
    const target = createLivingWallApartmentLayout();
    for (const key of ['guest-shower', 'south-bath-shower']) {
      const goal = target.furniture.find(item => item.key === key)!;
      expect(result.items.find(item => item.id === fixture(key).id)).toMatchObject({ x: goal.x, y: goal.y, rotation: goal.rotation, floorLevel: 1 });
    }
    const after = await dump(database);
    for (const item of before.items as ItemRecord[]) if (!result.movedItemIds.includes(item.id)) expect(await database.items.get(item.id)).toEqual(item);
    expect(await database.items.get(added.id)).toEqual(added);
    expect(after.items).toHaveLength(before.items.length);
    for (const name of Object.keys(before)) if (!['meta', 'rooms', 'items', 'drafts'].includes(name)) expect(after[name], name).toEqual(before[name]);
    expect(after.drafts).toEqual(expect.arrayContaining(before.drafts));
    expect(result.room.stations).toEqual(target.room.stations);
    expect(result.room.walls).toEqual(room.walls);
    expect(result.room.regions).toEqual(room.regions);
    expect(result.room.environment).toEqual(room.environment);
    expect(result.room.floorNames).toEqual(room.floorNames);
    for (const window of room.windows!) if (!['apartment-dining-window', 'apartment-living-window'].includes(window.id)) expect(result.room.windows!.find(entry => entry.id === window.id)).toEqual(window);
    expect(result.room.windows!.find(window => window.id === 'apartment-dining-window')).toMatchObject({ open: true, frameMaterial: 'white', height: 1.2, sill: 0.9 });
    expect(() => validateHouseLayout(result.room, result.room.walls!, result.room.stations!, result.items)).not.toThrow();
    expect((await database.drafts.get(result.backupId))?.data).toMatchObject({ version: 2, before: { room, items: before.items } });
    const awaitedSnapshot = await readAccountSnapshot(database);
    expect(() => validateAccountSnapshot(awaitedSnapshot, database)).not.toThrow();
    await expect(inspectBackup((await exportBackup(database)).blob)).resolves.toBeDefined();
  });

  it('并行及重开后重复调用不重铺房间，不重复备份或覆盖后续编辑', async () => {
    const results = await Promise.all([applyFurnishedApartmentRevision(scope, database), applyFurnishedApartmentRevision(scope, database)]);
    expect(results.filter(result => result.applied)).toHaveLength(1);
    await database.rooms.update(installedRoom.id, { floorNames: ['调整之后的名字'], revision: 12 });
    const before = await dump(database), name = database.name;
    database.close(); database = new LifeDB(name);
    expect(await applyFurnishedApartmentRevision({ ...scope, expectedRevision: 0 }, database)).toMatchObject({ applied: false, room: { revision: 12, floorNames: ['调整之后的名字'] } });
    expect(await dump(database)).toEqual(before);
  });

  it('不把后来购买的同款当作旧淋浴房，原物已移动时整次拒绝且不写备份', async () => {
    const shower = fixture('guest-shower');
    await database.items.update(shower.id, { state: 'inventory', x: undefined, y: undefined });
    const later = (await purchaseItem({ catalogId: shower.catalogId, operationId: 'replacement-shower', database })).item;
    await database.items.put({ ...later, state: 'placed', x: shower.x, y: shower.y, floorLevel: 1, rotation: shower.rotation });
    const before = await dump(database);
    await expect(applyFurnishedApartmentRevision(scope, database)).rejects.toThrow('物品已变化');
    expect(await dump(database)).toEqual(before);
    expect(await database.drafts.get(furnishedApartmentRevisionBackupId(scope.datasetId, scope.chapterId))).toBeUndefined();
  });

  it('缺少v1安装授权、scope改变或房间修订已过期时不写入', async () => {
    const before = await dump(database);
    for (const input of [{ ...scope, chapterId: 'another-chapter' }, { ...scope, datasetId: 'another-dataset' }, { ...scope, expectedRevision: installedRoom.revision - 1 }])
      await expect(applyFurnishedApartmentRevision(input, database)).rejects.toThrow();
    expect(await dump(database)).toEqual(before);
    await database.drafts.delete(furnishedApartmentBackupId(scope.datasetId, scope.chapterId));
    const withoutInstall = await dump(database);
    await expect(applyFurnishedApartmentRevision(scope, database)).rejects.toThrow('房间恢复备份无效');
    expect(await dump(database)).toEqual(withoutInstall);
  });

  it('新增物品挡住目标位置或房间写入失败时回滚全部有限修改', async () => {
    const target = createLivingWallApartmentLayout().furniture.find(item => item.key === 'guest-shower')!;
    const obstacle = (await purchaseItem({ catalogId: 'cactus', operationId: 'blocking-plant', database })).item;
    await database.items.put({ ...obstacle, state: 'placed', x: target.x, y: target.y + 1, floorLevel: 1 });
    let before = await dump(database);
    await expect(applyFurnishedApartmentRevision(scope, database)).rejects.toThrow();
    expect(await dump(database)).toEqual(before);
    await database.items.put(obstacle);
    before = await dump(database);
    vi.spyOn(database.rooms, 'put').mockRejectedValueOnce(new Error('模拟保存失败'));
    await expect(applyFurnishedApartmentRevision(scope, database)).rejects.toThrow('模拟保存失败');
    expect(await dump(database)).toEqual(before);
  });

  it('当前登录账号也须显式current授权，仍严格限定当前dataset/chapter', async () => {
    const account = new LifeDB(`ideal-life-account-revision-${crypto.randomUUID()}`);
    try {
      const meta = await ensureInitialized(account);
      const accountScope = { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId };
      await applyFurnishedApartmentToCurrentRoom({ ...accountScope, accountScope: 'current' }, account);
      const before = await dump(account);
      await expect(applyFurnishedApartmentRevision(accountScope, account)).rejects.toThrow('仅用于当前本地账户');
      expect(await dump(account)).toEqual(before);
      expect(await applyFurnishedApartmentRevision({ ...accountScope, accountScope: 'current' }, account)).toMatchObject({ applied: true });
    } finally { await account.delete(); }
  });
});
