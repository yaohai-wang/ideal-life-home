import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { getStations, getWindows, rectsOverlap, wallStationsOverlap, stationMountHeight, stationOnWall, stationRect, stationWallSide, STATION_DEFINITIONS, STATION_HEIGHT, STATION_MOUNT_HEIGHT, STATION_WALL_INSET } from '../src/room/house-layout';
import { canStandAt, walkingObstacles } from '../src/room/player-movement';
import { placementAtPoint } from '../src/features/home/placement-preview';
import { changeRoomShape, saveHouseLayout, validateHouseLayout } from '../src/domain/actions';
import { planRoomChange } from '../src/domain/room-change-plan';
import { applyRoomChange } from '../src/domain/room-edit';
import { exportBackup, inspectBackup, restoreBackup, validateBackupData } from '../src/domain/backup';
import { ensureInitialized, LifeDB, type RoomRecord, type ItemRecord, type StationPlacement } from '../src/storage/db';

const base: RoomRecord = { id: 'room', datasetId: 'data', chapterId: 'chapter', width: 12, height: 10, floors: 1, revision: 0, updatedAt: '2026-10-10' };
const legacy = (): StationPlacement[] => STATION_DEFINITIONS.map((entry, index) => ({ id: entry.id, x: 3 + index % 3, y: 3 + Math.floor(index / 3), floorLevel: 1 }));
const databases: LifeDB[] = [];
afterEach(async () => { for (const database of databases.splice(0)) await database.delete(); });
async function fixture() {
  const database = new LifeDB(`wall-stations-${crypto.randomUUID()}`);
  databases.push(database);
  await ensureInitialized(database);
  return { database, room: (await database.rooms.toArray())[0] };
}
function expectMounted(room: RoomRecord, stations = getStations(room)) {
  expect(stations).toHaveLength(7);
  const placed = stations.filter(station => station.state !== 'inventory');
  placed.forEach((station, index) => {
    const side = stationWallSide(station);
    const inset = side === 'north' ? station.y : side === 'south' ? room.height - station.y : side === 'west' ? station.x : room.width - station.x;
    expect(inset).toBeCloseTo(STATION_WALL_INSET);
    const rect = stationRect(station);
    expect([rect.width, rect.depth].sort()).toEqual([.12, .7]);
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(room.width);
    expect(rect.y + rect.depth).toBeLessThanOrEqual(room.height);
    expect(placed.slice(0, index).some(other => wallStationsOverlap(station, other))).toBe(false);
  });
}

describe('壁挂功能挂件的兼容与空间规则', () => {
  it('最小、最大和多层房屋的七个默认入口均挂墙，避开窗户且不相互重叠', () => {
    for (const width of [6, 6.5, 12, 30]) for (const height of [6, 10, 30]) {
      const room = { ...base, width, height, floors: 3 };
      const stations = getStations(room);
      expectMounted(room, stations);
      for (const station of stations) {
        const side = stationWallSide(station), offset = side === 'north' || side === 'south' ? station.x : station.y;
        expect(getWindows(room).some(window => window.floorLevel === station.floorLevel && window.side === side
          && window.offset - window.width / 2 < offset + .35 && window.offset + window.width / 2 > offset - .35
          && window.sill < STATION_MOUNT_HEIGHT + STATION_HEIGHT / 2 && window.sill + window.height > STATION_MOUNT_HEIGHT - STATION_HEIGHT / 2)).toBe(false);
      }
      expect(getStations({ ...room, stations })).toEqual(stations);
    }
  });

  it('旧落地坐标只在读取时投影，保留编号/楼层/收纳状态；缓存不泄漏修改', () => {
    const room = { ...base, floors: 2, stations: legacy() };
    room.stations[1] = { ...room.stations[1], state: 'inventory', floorLevel: 3 };
    room.stations[2].floorLevel = 2;
    const before = structuredClone(room);
    const mounted = getStations(room);
    expectMounted(room, mounted);
    expect(mounted.map(station => [station.id, station.floorLevel, station.state])).toEqual(room.stations.map(station => [station.id, station.floorLevel, station.state]));
    expect(mounted[1]).toEqual(room.stations[1]);
    expect(room).toEqual(before);
    mounted[0].x = 29;
    expect(getStations(room)[0].x).not.toBe(29);
    room.stations[0] = stationOnWall(room, room.stations[0], 'south', 6);
    expect(getStations(room)[0]).toMatchObject({ x: 6, y: 9.85, rotation: 180 });
    room.height = 8;
    expect(getStations(room)[0]).toMatchObject({ x: 6, y: 7.85, rotation: 180 });
  });

  it('窗户变更会使原挂件自动移至附近可用墙面，低窗不影响较高的挂件', () => {
    const room = { ...base, windows: [], stations: [stationOnWall(base, legacy()[0], 'north', 6)] };
    expect(getStations(room)[0].x).toBe(6);
    const window = { id: 'window', side: 'north' as const, offset: 6, width: 2, height: 1.3, sill: 1.1, floorLevel: 1, open: false };
    const blocked = getStations({ ...room, windows: [window] })[0];
    expect(Math.abs(blocked.x - 6)).toBeGreaterThanOrEqual(1.4);
    expect(getStations({ ...room, windows: [{ ...window, sill: .2, height: .5 }] })[0].x).toBe(6);
  });

  it('手动选墙遇到窗户或其他挂件时优先沿所选墙移位，重复保存不会改墙', () => {
    const inventory = legacy().map(station => ({ ...station, state: 'inventory' as const }));
    const northWindow = { id: 'near-corner', side: 'north' as const, offset: 1.2, width: 1.8, height: 1.3, sill: 1.1, floorLevel: 1, open: false };
    const requested = stationOnWall(base, { ...inventory[0], state: 'placed' }, 'north', .5);
    const room = { ...base, windows: [northWindow], stations: [requested, ...inventory.slice(1)] };
    const mounted = getStations(room);
    expect(mounted[0]).toMatchObject({ x: 2.6, y: .15, rotation: 0 });
    expect(getStations({ ...room, stations: mounted })).toEqual(mounted);
    const occupied = stationOnWall(base, { ...inventory[1], state: 'placed' }, 'west', .5);
    const requestedWest = stationOnWall(base, { ...inventory[2], state: 'placed' }, 'west', .5);
    const crowded = getStations({ ...base, windows: [], stations: [occupied, requestedWest] });
    expect(crowded[1]).toMatchObject({ x: .15, y: 1.3, rotation: 270 });
    // A legacy floor coordinate must still choose the nearest facade, even if it
    // happens to carry a stale rotation from its old floor furniture model.
    expect(getStations({ ...base, windows: [], stations: [{ ...requested, x: 11, y: 5 }] })[0]).toMatchObject({ x: 11.85, rotation: 90 });
  });

  it('墙下地面可行走、放家具，地面家具仍有真实碰撞', () => {
    const room = { ...base, windows: [], stations: getStations({ ...base, windows: [] }) };
    const item: ItemRecord = { id: 'plant', datasetId: base.datasetId, chapterId: base.chapterId, catalogId: 'cactus', state: 'inventory', purchaseOperationId: 'purchase', acquiredAt: base.updatedAt };
    expect(walkingObstacles(room, [], 1)).toEqual([]);
    expect(canStandAt(room, walkingObstacles(room, [], 1), { x: -4.9, z: -4.76 })).toBe(true);
    expect(placementAtPoint(room, [item], item.id, 1, -4.5, -4.5)).toMatchObject({ x: 1, y: 0, valid: true });
    const placed = { ...item, state: 'placed' as const, x: 1, y: 0, floorLevel: 1 };
    expect(() => validateHouseLayout(room, [], room.stations, [placed])).not.toThrow();
    expect(walkingObstacles(room, [placed], 1)).toHaveLength(1);
  });

  it('保存旧方案写入挂墙坐标，缩放房屋继续贴墙，备份恢复完整保留', async () => {
    const { database, room } = await fixture();
    const saved = await saveHouseLayout({ database, chapterId: room.chapterId, expectedRevision: 0, walls: [], stations: legacy(), windows: [] });
    expectMounted(saved);
    expect(saved.stations).toEqual(getStations(saved));
    const shrunk = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: saved.revision, width: 6, height: 6, floors: 1 });
    expectMounted(shrunk);
    expect(shrunk.stations).toEqual(getStations(shrunk));
    const preview = await inspectBackup((await exportBackup(database)).blob);
    await restoreBackup(preview, (await database.meta.get('singleton'))!.revision, database);
    const restored = (await database.rooms.toArray())[0];
    expect(restored.stations).toEqual(shrunk.stations!.map(station => ({ ...station, state: station.state ?? 'placed' })));
    expectMounted(restored);
    const malformed = structuredClone(preview.data);
    malformed.rooms[0].stations![0].x = Infinity;
    expect(() => validateBackupData(malformed, preview.manifest.images)).toThrow();
  });

  it('上下叠挂的高度保存、缩放、备份和恢复均保留，非法高度在写入前拒绝', async () => {
    const { database, room } = await fixture();
    const stations = getStations({ ...room, windows: [] }).map(station => ({ ...station, state: 'inventory' as const }));
    const stacked = [
      stationOnWall(room, { ...stations[0], state: 'placed', mountHeight: 1 }, 'north', 4),
      stationOnWall(room, { ...stations[1], state: 'placed', mountHeight: 2.3 }, 'north', 4),
      ...stations.slice(2),
    ];
    const saved = await saveHouseLayout({ database, chapterId: room.chapterId, expectedRevision: room.revision, walls: [], windows: [], stations: stacked });
    expect(saved.stations!.slice(0, 2)).toEqual(stacked.slice(0, 2));
    for (const mountHeight of [NaN, Infinity, -.1, .3, 2.5, null, '1.2']) {
      const invalid = saved.stations!.map((station, index) => index === 0 ? { ...station, mountHeight } : station) as StationPlacement[];
      await expect(saveHouseLayout({ database, chapterId: room.chapterId, expectedRevision: saved.revision, walls: [], stations: invalid })).rejects.toThrow('高度');
    }
    expect((await database.rooms.get(room.id))!.revision).toBe(saved.revision);
    const resized = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: saved.revision, width: 8, height: 8, floors: 1 });
    expect(resized.stations!.slice(0, 2).map(station => station.mountHeight)).toEqual([1, 2.3]);
    const preview = await inspectBackup((await exportBackup(database)).blob);
    for (const mountHeight of [null, '2', -1, 99]) {
      const malformed = structuredClone(preview.data);
      Object.assign(malformed.rooms[0].stations![0], { mountHeight });
      expect(() => validateBackupData(malformed, preview.manifest.images)).toThrow('高度');
    }
    await restoreBackup(preview, (await database.meta.get('singleton'))!.revision, database);
    const restored = (await database.rooms.toArray())[0];
    expect(restored.stations!.slice(0, 2)).toEqual(resized.stations!.slice(0, 2));
    expect(getStations(restored).slice(0, 2)).toEqual(restored.stations!.slice(0, 2));
    expect(stationMountHeight(restored.stations![2])).toBe(1.65);
  });

  it('旧版本备份中的落地坐标可恢复，读取不改存档而首次布局保存写入壁挂位置', async () => {
    const { database, room } = await fixture();
    await database.rooms.put({ ...room, stations: legacy() });
    const preview = await inspectBackup((await exportBackup(database)).blob);
    await restoreBackup(preview, (await database.meta.get('singleton'))!.revision, database);
    const restored = (await database.rooms.toArray())[0];
    expect(restored.stations).toEqual(legacy().map(station => ({ ...station, state: 'placed' })));
    const mounted = getStations(restored);
    expectMounted(restored, mounted);
    expect((await database.rooms.get(restored.id))!.stations).toEqual(restored.stations);
    const saved = await saveHouseLayout({ database, chapterId: restored.chapterId, expectedRevision: restored.revision, walls: [], stations: restored.stations! });
    expect(saved.stations).toEqual(mounted);
  });

  it('形状预览在关闭楼层时收纳入口，缩小宽度时沿新外墙移动并原子保存', async () => {
    const { database, room } = await fixture();
    const original = { ...room, floors: 2, windows: [], stations: getStations({ ...room, floors: 2, windows: [] }) };
    original.stations[0] = stationOnWall(original, original.stations[0], 'east', 2);
    original.stations[1] = { ...original.stations[1], floorLevel: 2 };
    await database.rooms.put(original);
    const plan = planRoomChange(original, [], { width: 6, height: 6, floors: 1 }, 'shape');
    expect(plan.errors).toEqual([]);
    expect(plan.returned.map(entry => entry.id)).toEqual([original.stations[1].id]);
    expect(plan.room.stations![1]).toMatchObject({ floorLevel: 2, state: 'inventory' });
    expect(plan.room.stations![0]).toMatchObject({ x: 5.85, rotation: 90 });
    expectMounted(plan.room);
    await applyRoomChange(plan, original.revision, database);
    expect((await database.rooms.get(original.id))!.stations).toEqual(plan.room.stations);
  });
});
