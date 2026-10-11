import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveHouseLayout, validateHouseLayout } from "../src/domain/actions";
import { exportBackup, inspectBackup, restoreBackup, validateBackupData } from "../src/domain/backup";
import { completeRoom } from "../src/domain/room-completion";
import { doorCenter, doorOffsetBounds, getStations, wallDoorOffset, wallSegments } from "../src/room/house-layout";
import { canStandAt, movePlayer, walkingObstacles } from "../src/room/player-movement";
import { ensureInitialized, LifeDB, type InteriorWall, type RoomRecord } from "../src/storage/db";

let database: LifeDB;
let room: RoomRecord;
beforeEach(async () => {
  database = new LifeDB(`door-placement-${crypto.randomUUID()}`);
  await ensureInitialized(database);
  room = (await database.rooms.toArray())[0];
});
afterEach(async () => { await database.delete(); });
const wall = (extra: Partial<InteriorWall> = {}): InteriorWall => ({ id: "door-wall", x1: 5, y1: 2, x2: 9, y2: 2, floorLevel: 1, door: true, ...extra });
const commit = (walls: InteriorWall[]) => saveHouseLayout({ database, chapterId: room.chapterId, expectedRevision: room.revision, walls, stations: getStations(room) });

describe("可定位的门洞", () => {
  it("旧墙保留精确中点，显式偏移按较小坐标端计量，不受绘墙方向影响", () => {
    const legacy = wall({ x2: 7.5 });
    expect(wallDoorOffset(legacy)).toBe(1.25);
    expect(doorCenter(legacy)).toEqual({ x: 6.25, y: 2 });
    expect(doorOffsetBounds(legacy)).toEqual({ min: 0.8, max: 1.7 });
    expect(() => validateHouseLayout(room, [legacy], getStations(room))).not.toThrow();
    const forward = wall({ doorOffset: 1 });
    const reversed = wall({ x1: 9, x2: 5, doorOffset: 1 });
    expect(doorCenter(forward)).toEqual({ x: 6, y: 2 });
    expect(doorCenter(reversed)).toEqual(doorCenter(forward));
    expect(wallSegments(reversed)).toEqual(wallSegments(forward));
    expect(doorCenter(wall({ x1: 6, x2: 6, y1: 8, y2: 2, doorOffset: 1.3 }))).toEqual({ x: 6, y: 3.3 });
  });

  it("移动门洞后新洞可走通，旧中点成为实体墙", () => {
    const partition = wall({ doorOffset: 1 });
    expect(wallSegments(partition)).toMatchObject([{ x1: 5, x2: 5.5 }, { x1: 6.5, x2: 9 }]);
    const house = { ...room, walls: [partition] };
    const obstacles = walkingObstacles(house, [], 1);
    expect(canStandAt(house, obstacles, { x: 0, z: -3 })).toBe(true);
    expect(canStandAt(house, obstacles, { x: 1, z: -3 })).toBe(false);
    expect(movePlayer(house, obstacles, { x: 0, z: -3.8 }, 0, 1.6).z).toBeCloseTo(-2.2);
  });

  it("门洞净空与其他隔墙校验使用新位置", () => {
    expect(() => validateHouseLayout(room, [wall({ doorOffset: 1 })], getStations(room), [{ catalogId: "cactus", state: "placed", x: 6, y: 2, floorLevel: 1 }])).toThrow("门洞");
    const crossing = wall({ id: "crossing", x1: 6, x2: 6, y1: 1, y2: 3, door: false });
    expect(() => validateHouseLayout(room, [wall({ doorOffset: 1 }), crossing], getStations(room))).toThrow("门洞");
    expect(() => validateHouseLayout(room, [wall({ doorOffset: 3 }), crossing], getStations(room))).not.toThrow();
  });

  it("只接受保留端墙的0.1米门位，失败不会改变修订或已有门", async () => {
    room = await commit([wall({ doorOffset: 0.8 })]);
    for (const doorOffset of [0.7, 0.75, 1.25, 3.3, NaN, Infinity, "1.2" as unknown as number])
      await expect(commit([wall({ doorOffset })])).rejects.toThrow("门的位置");
    await expect(commit([wall({ door: false, doorOffset: 9 })])).rejects.toThrow("门的位置");
    await expect(commit([wall({ x2: 6.5, doorOffset: 0.8 })])).rejects.toThrow("门的位置");
    expect(await database.rooms.get(room.id)).toEqual(room);
    expect((await database.meta.get("singleton"))?.revision).toBe(room.revision);
    room = await commit([wall({ doorOffset: 0.8, door: false })]);
    expect(room.walls?.[0]).toMatchObject({ door: false, doorOffset: 0.8 });
    room = await commit([wall({ doorOffset: 0.8, door: true })]);
    expect(doorCenter(room.walls![0])).toEqual({ x: 5.8, y: 2 });
  });

  it("门洞按真实宽度保留两端端墙，尺寸与0.1米位置边界分别验证", () => {
    const empty = getStations(room).map(station => ({ ...station, state: 'inventory' as const }));
    expect(() => validateHouseLayout(room, [wall({ x2: 6.5, doorWidth: .8, doorOffset: .7 })], empty)).not.toThrow();
    expect(() => validateHouseLayout(room, [wall({ x2: 7, doorWidth: 1.5, doorOffset: 1 })], empty)).not.toThrow();
    expect(() => validateHouseLayout(room, [wall({ x2: 6.5, doorWidth: 1.5 })], empty)).toThrow('端墙');
    expect(() => validateHouseLayout(room, [wall({ doorWidth: 1.25 })], empty)).toThrow('门宽');
    expect(doorOffsetBounds(wall({ doorWidth: 1.8 }))).toEqual({ min: 1.2, max: 2.8 });
  });

  it("备份、恢复和历史快照保留非中央门位，异常偏移在导入前拒绝", async () => {
    room = await commit([wall({ doorOffset: 1.2 })]);
    const preview = await inspectBackup((await exportBackup(database)).blob);
    expect(preview.data.rooms[0].walls?.[0].doorOffset).toBe(1.2);
    for (const doorOffset of [null, -1, 0.75, 99, NaN]) {
      const malformed = structuredClone(preview.data);
      Object.assign(malformed.rooms[0].walls![0], { doorOffset });
      expect(() => validateBackupData(malformed, preview.manifest.images)).toThrow("门的位置");
    }
    await restoreBackup(preview, (await database.meta.get("singleton"))!.revision, database);
    room = (await database.rooms.toArray())[0];
    expect(room.walls?.[0].doorOffset).toBe(1.2);
    const snapshot = (await completeRoom({ database, chapterId: room.chapterId, expectedRevision: room.revision, image: new Blob([new Uint8Array(256)], { type: "image/png" }) })).snapshot;
    room = await commit([wall({ doorOffset: 3 })]);
    expect((await database.snapshots.get(snapshot.id))?.walls?.[0].doorOffset).toBe(1.2);
    expect(room.walls?.[0].doorOffset).toBe(3);
  });
});
