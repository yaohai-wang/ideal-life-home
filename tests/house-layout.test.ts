import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeRoomShape, saveHouseLayout, saveRoomLayout, validateHouseLayout } from "../src/domain/actions";
import { exportBackup, inspectBackup, restoreBackup, validateBackupData } from "../src/domain/backup";
import { completeRoom } from "../src/domain/room-completion";
import { getStations, getWalls, rectsOverlap, stairsRect, stationRect, wallSegments } from "../src/room/house-layout";
import { ensureInitialized, LifeDB, type InteriorWall, type RoomRecord } from "../src/storage/db";

let database: LifeDB;
let room: RoomRecord;
beforeEach(async () => {
  database = new LifeDB(`house-plan-${crypto.randomUUID()}`);
  await ensureInitialized(database);
  room = (await database.rooms.toArray())[0];
});
afterEach(async () => { await database.delete(); });
const wall = (changes: Partial<InteriorWall> = {}): InteriorWall => ({ id: "partition", x1: 5, y1: 2, x2: 9, y2: 2, floorLevel: 1, door: true, ...changes });
const commit = (changes: Partial<Parameters<typeof saveHouseLayout>[0]> = {}) => saveHouseLayout({ database, chapterId: room.chapterId, expectedRevision: room.revision, walls: [wall()], stations: getStations(room), ...changes });

describe("可设计房屋的持久化规则", () => {
  it("按半米保存真实尺寸，默认家具在最小房屋与最大房屋内避开楼梯", async () => {
    const resized = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: 0, width: 9.5, height: 7.5, floors: 2 });
    expect(resized).toMatchObject({ width: 9.5, height: 7.5, floors: 2, revision: 1 });
    for (const width of [6, 6.5, 8, 12, 30]) for (const height of [6, 6.5, 10, 30]) {
      const house = { ...room, width, height, floors: 3 };
      expect(() => validateHouseLayout(house, [], getStations(house))).not.toThrow();
      expect(getStations(house).some((station) => rectsOverlap(stationRect(station), stairsRect(house)))).toBe(false);
    }
    for (const width of [5.5, 30.5, 8.2, NaN, Infinity])
      await expect(changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: 1, width, height: 8, floors: 1 })).rejects.toThrow("6～30");
  });

  it("旧存档自动为基础家具寻找空位，不移动或删除原家具", () => {
    const legacy = [{ catalogId: "bed", state: "placed" as const, x: 1, y: 0, floorLevel: 1 }];
    const stations = getStations(room, legacy);
    expect(stations.find((station) => station.id === "vision")).not.toMatchObject({ x: 1.5, y: 0.5 });
    expect(() => validateHouseLayout(room, [], stations, legacy)).not.toThrow();
    expect(room.stations).toBeUndefined();
    expect(legacy[0]).toMatchObject({ x: 1, y: 0 });
  });

  it("墙体门洞及跨层基础家具一起保存，旧修订不得覆盖", async () => {
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: 0, width: 12.5, height: 10, floors: 2 });
    const stations = getStations(room).map((station) => station.id === "wallet" ? { ...station, x: 5, y: 5, floorLevel: 2, rotation: 90 } : station);
    const updated = await commit({ stations });
    const mounted = getStations({ ...room, walls: [wall()], stations });
    expect(updated).toMatchObject({ revision: 2, walls: [wall()], stations: mounted });
    expect(wallSegments(updated.walls![0])).toMatchObject([{ x1: 5, x2: 6.5 }, { x1: 7.5, x2: 9 }]);
    await expect(commit({ stations })).rejects.toThrow("其他页面修改");
    expect((await database.rooms.get(room.id))?.stations).toEqual(mounted);
    expect((await database.meta.get("singleton"))?.revision).toBe(2);
  });

  it("拒绝无效墙、短门洞、重复基础家具、非有限坐标，失败不增加修订", async () => {
    for (const invalid of [wall({ x2: 5 }), wall({ x2: 6, y2: 3 }), wall({ x1: NaN }), wall({ x2: 6 }), wall({ floorLevel: 2 }), wall({ x1: 5.2 })]) {
      await expect(commit({ walls: [invalid] })).rejects.toThrow();
    }
    const stations = getStations(room);
    await expect(commit({ stations: stations.map((station) => station.id === "wallet" ? { ...station, id: "shop" } : station) })).rejects.toThrow("基础家具清单");
    await expect(commit({ stations: stations.map((station) => station.id === "wallet" ? { ...station, x: Infinity } : station) })).rejects.toThrow("位置");
    expect(await database.rooms.get(room.id)).toEqual(room);
    expect((await database.meta.get("singleton"))?.revision).toBe(0);
  });

  it("墙体、家具及楼梯不能挡住门洞或彼此重叠", async () => {
    await expect(commit({ walls: [wall(), wall({ id: "blocking", x1: 7, x2: 7, y1: 1, y2: 3, door: false })] })).rejects.toThrow("门洞");
    expect(() => validateHouseLayout(room, [wall()], getStations(room).map((station) => station.id === "wallet" ? { ...station, x: 7, y: 2 } : station))).not.toThrow();
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: 0, width: 12, height: 10, floors: 2 });
    await expect(commit({ walls: [wall({ x1: 10, x2: 11.5, y1: 4, y2: 4, door: false })] })).rejects.toThrow("楼梯");
    const updated = await commit();
    const itemId = crypto.randomUUID();
    await database.items.add({ id: itemId, datasetId: room.datasetId, chapterId: room.chapterId, catalogId: "cactus", state: "inventory", purchaseOperationId: "fixture", acquiredAt: new Date().toISOString() });
    await expect(saveRoomLayout({ database, chapterId: room.chapterId, expectedRevision: updated.revision, placements: [{ itemId, state: "placed", x: 6, y: 2 }] })).rejects.toThrow("墙体或门洞");
    await expect(saveRoomLayout({ database, chapterId: room.chapterId, expectedRevision: updated.revision, placements: [{ itemId, state: "placed", x: 10, y: 4 }] })).rejects.toThrow("楼梯");
    expect((await database.items.get(itemId))?.state).toBe("inventory");
  });

  it("缩小房屋或删除有人使用的楼层时保留整个原方案", async () => {
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: 0, width: 12, height: 10, floors: 2 });
    const stations = getStations(room).map((station) => station.id === "wallet" ? { ...station, x: 8, y: 5, floorLevel: 2 } : station);
    const saved = await commit({ stations });
    await expect(changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: saved.revision, width: 8, height: 8, floors: 2 })).rejects.toThrow("现有家具无法放进");
    await expect(changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: saved.revision, width: 12, height: 10, floors: 1 })).rejects.toThrow();
    expect(await database.rooms.get(room.id)).toEqual(saved);
  });

  it("完成快照冻结户型和基础家具，后续修改不改变历史", async () => {
    room = await commit();
    const snapshot = (await completeRoom({ database, chapterId: room.chapterId, expectedRevision: room.revision, image: new Blob([new Uint8Array(256)], { type: "image/png" }) })).snapshot;
    await commit({ walls: [] });
    expect((await database.snapshots.get(snapshot.id))?.walls).toEqual([wall()]);
    expect(snapshot.stations).toEqual(getStations(room));
    expect(getWalls((await database.rooms.get(room.id))!)).toEqual([]);
  });

  it("自定义户型随备份恢复，恶意墙体及基础家具数据在写入前拒绝", async () => {
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: 0, width: 12.5, height: 10.5, floors: 2 });
    room = await commit();
    const preview = await inspectBackup((await exportBackup(database)).blob);
    expect(preview.data.rooms[0]).toMatchObject({ width: 12.5, height: 10.5, walls: [wall()] });
    for (const broken of [
      { walls: [wall({ x2: 99 })] },
      { stations: [] },
      { stations: null },
      { walls: [wall({ x1: 7, x2: 7 })] },
    ]) {
      const data = structuredClone(preview.data);
      Object.assign(data.rooms[0], broken);
      expect(() => validateBackupData(data, preview.manifest.images)).toThrow();
    }
    await restoreBackup(preview, (await database.meta.get("singleton"))!.revision, database);
    const restored = (await database.rooms.toArray())[0];
    expect(restored).toMatchObject({ width: 12.5, height: 10.5, floors: 2, walls: room.walls, stations: room.stations });
    expect(restored.datasetId).not.toBe(room.datasetId);
  });
});
