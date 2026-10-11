import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeRoomShape, saveHouseLayout, validateHouseFeatures, validateHouseLayout } from "../src/domain/actions";
import { planRoomChange } from "../src/domain/room-change-plan";
import { applyRoomChange } from "../src/domain/room-edit";
import { exportBackup, inspectBackup, restoreBackup, validateBackupData } from "../src/domain/backup";
import { startNewChapter } from "../src/domain/chapters";
import { completeRoom } from "../src/domain/room-completion";
import { getEnvironment, getSeason, getStations, getWindows, stairLocalToPlan, stairPlanToLocal, stairsRect } from "../src/room/house-layout";
import { ensureInitialized, LifeDB, type RoomRecord, type StaircaseSettings, type WindowPlacement } from "../src/storage/db";

let database: LifeDB;
let room: RoomRecord;
beforeEach(async () => {
  database = new LifeDB(`house-features-${crypto.randomUUID()}`);
  await ensureInitialized(database);
  room = (await database.rooms.toArray())[0];
});
afterEach(async () => { await database.delete(); });
const stairs: StaircaseSettings = { x: 8, y: 5, width: 1.8, run: 4.5, rotation: 90, material: "stone" };
const commit = (features: Partial<Parameters<typeof saveHouseLayout>[0]> = {}) => saveHouseLayout({ database, chapterId: room.chapterId, expectedRevision: room.revision, walls: [], stations: getStations(room), ...features });
const png = () => new Blob([new Uint8Array(256)], { type: "image/png" });
async function twoFloors() {
  room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 12, height: 10, floors: 2 });
}

describe("窗户、楼梯及四季设置", () => {
  it("旧房间每层拥有一北一西两扇可用窗户，显式清空窗户不会重新添加默认值", () => {
    for (const width of [6, 6.5, 12, 30]) for (const floors of [1, 2, 3]) {
      const house = { ...room, width, height: 6, floors };
      const windows = getWindows(house);
      expect(windows).toHaveLength(floors * 2);
      expect(windows.every((window) => !window.open)).toBe(true);
      for (let floor = 1; floor <= floors; floor++) expect(windows.filter((window) => window.floorLevel === floor).map((window) => window.side)).toEqual(["north", "west"]);
      expect(() => validateHouseFeatures(house)).not.toThrow();
    }
    expect(getWindows({ ...room, windows: [] })).toEqual([]);
    expect(getEnvironment(room)).toEqual({ season: "auto", hour: 14, timeMode: "auto" });
    expect(room.windows).toBeUndefined();
  });

  it("每个立面的窗户开关与大小可保存，省略新字段的后续保存保留原值", async () => {
    await twoFloors();
    const windows: WindowPlacement[] = ["north", "east", "south", "west"].map((side, index) => ({ id: `custom-${side}`, side: side as WindowPlacement["side"], offset: 4, width: 2.2, height: 1.4, sill: 1, floorLevel: index % 2 + 1, open: index % 2 === 0 }));
    room = await commit({ windows, stairs, environment: { season: "autumn", hour: 17.5 } });
    const saved = await commit();
    expect(saved).toMatchObject({ windows, stairs, environment: { season: "autumn", hour: 17.5 } });
    windows[0].width = 4;
    expect((await database.rooms.get(room.id))?.windows?.[0].width).toBe(2.2);
    const exposed = getWindows(saved); exposed[0].open = false;
    expect(saved.windows?.[0].open).toBe(true);
  });

  it("窗户越界、重叠、无效高度/楼层/开关和非有限坐标都原子拒绝", async () => {
    const window = getWindows(room)[0];
    const badPlans: WindowPlacement[][] = [
      [{ ...window, offset: 0.5 }], [{ ...window, height: 2.4, sill: 1.5 }], [{ ...window, width: 4.1 }],
      [{ ...window, floorLevel: 2 }], [{ ...window, offset: NaN }], [{ ...window, height: 1.25 }],
      [{ ...window, open: "false" as unknown as boolean }], [{ ...window, side: "ceiling" as WindowPlacement["side"] }],
      [window, { ...window, id: "overlap", offset: window.offset + 0.5 }], [window, { ...window }],
    ];
    for (const windows of badPlans) await expect(commit({ windows })).rejects.toThrow();
    expect(await database.rooms.get(room.id)).toEqual(room);
    expect((await database.meta.get("singleton"))?.revision).toBe(0);
  });

  it("旋转楼梯占地包含上下端平台，局部与平面坐标往返一致", async () => {
    await twoFloors();
    for (const rotation of [0, 90, 180, 270] as const) {
      const house = { ...room, stairs: { ...stairs, rotation } };
      for (const point of [{ x: 0.4, y: 2.6 }, { x: -0.4, y: -2.6 }]) {
        const restored = stairPlanToLocal(house, stairLocalToPlan(house, point));
        expect(restored.x).toBeCloseTo(point.x); expect(restored.y).toBeCloseTo(point.y);
      }
      expect(() => validateHouseLayout(house, [], getStations(house))).not.toThrow();
    }
    expect(stairsRect({ ...room, stairs })).toMatchObject({ x: 5.1, y: 4.1, width: 5.8, depth: 1.8 });
    for (const material of ["oak", "stone", "concrete", "steel"] as const) room = await commit({ stairs: { ...stairs, material } });
    expect(room.stairs?.material).toBe("steel");
  });

  it("无效楼梯与家具或其他楼层隔墙冲突时拒绝，房屋缩小与楼层减少不丢失设计", async () => {
    await twoFloors();
    for (const change of [{ width: 0.8 }, { run: 7.5 }, { x: NaN }, { x: 1 }, { rotation: 45 }, { material: "plastic" }, { width: 1.25 }])
      await expect(commit({ stairs: { ...stairs, ...change } as StaircaseSettings })).rejects.toThrow();
    expect(() => validateHouseLayout({ ...room, stairs: { ...stairs, x: 3.5 } }, [], getStations(room), [{ catalogId: "cactus", state: "placed", x: 3, y: 4, floorLevel: 1 }])).toThrow("楼梯");
    await expect(commit({ stairs, walls: [{ id: "upstairs-wall", x1: 6, x2: 9, y1: 5, y2: 5, floorLevel: 2 }] })).rejects.toThrow("楼梯");
    room = await commit({ stairs, windows: getWindows(room) });
    await expect(changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 8, height: 8, floors: 2 })).rejects.toThrow("现有家具无法放进");
    room = await commit({ walls: [{ id: "upper-wall", x1: 6, x2: 8, y1: 2, y2: 2, floorLevel: 2 }] });
    await expect(changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 12, height: 10, floors: 1 })).rejects.toThrow("墙体");
    expect(await database.rooms.get(room.id)).toEqual(room);
  });

  it("自动季节使用东京月份跨界，自选季节保持固定且无效时刻不能保存", async () => {
    expect(getSeason(room, new Date("2026-02-28T14:59:00Z"))).toBe("winter");
    expect(getSeason(room, new Date("2026-02-28T15:00:00Z"))).toBe("spring");
    expect(getSeason(room, new Date("2026-05-31T15:00:00Z"))).toBe("summer");
    expect(getSeason(room, new Date("2026-08-31T15:00:00Z"))).toBe("autumn");
    expect(getSeason(room, new Date("2026-11-30T15:00:00Z"))).toBe("winter");
    expect(getSeason({ environment: { season: "winter", hour: 12 } }, new Date("2026-07-15T00:00:00Z"))).toBe("winter");
    for (const hour of [-1, 24, NaN, Infinity]) await expect(commit({ environment: { season: "auto", hour } })).rejects.toThrow("日照时间");
    room = await commit({ environment: { season: "summer", hour: 23.99 } });
    expect(getEnvironment(room)).toEqual({ season: "summer", hour: 23.99 });
  });

  it("关闭全部上层后保留窗户并移除楼梯，可缩小单层并按新尺寸重新启用", async () => {
    await twoFloors();
    room = await commit({ stairs, windows: getWindows(room) });
    const upperWindows = room.windows!.filter((window) => window.floorLevel === 2);
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 12, height: 10, floors: 1 });
    expect(room.stairs).toBeUndefined();
    expect(getWindows(room)).toHaveLength(2);
    room = await commit({ windows: [] });
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 10, height: 10, floors: 1 });
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 10, height: 10, floors: 2 });
    expect(room.stairs).toBeUndefined();
    expect(getWindows(room)).toEqual(upperWindows);
    expect(stairsRect(room).x).toBeCloseTo(8.25);
    expect(() => validateHouseLayout(room, [], getStations(room))).not.toThrow();
  });

  it("保存过三层窗户后可往返选择楼层，隐藏窗户的尺寸与开关原样恢复", async () => {
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 12, height: 10, floors: 3 });
    const windows = getWindows(room).map((window) => window.id === "north-3-1" ? { ...window, width: 2.2, open: true } : window);
    room = await commit({ windows });
    for (const floors of [2, 1, 3]) {
      room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 12, height: 10, floors });
      expect(getWindows(room)).toHaveLength(floors * 2);
      expect(room.windows).toEqual(windows);
      expect((await database.rooms.get(room.id))?.windows).toEqual(windows);
    }
  });

  it("编辑或清空单层窗户不删除隐藏窗户，非法隐藏数据与重复编号仍原子拒绝", async () => {
    await twoFloors();
    room = await commit({ windows: getWindows(room) });
    const upperWindows = room.windows!.filter((window) => window.floorLevel === 2);
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 12, height: 10, floors: 1 });
    const edited = getWindows(room).map((window) => ({ ...window, open: true }));
    room = await commit({ windows: edited });
    expect(getWindows(room)).toEqual(edited);
    expect(room.windows?.filter((window) => window.floorLevel === 2)).toEqual(upperWindows);
    await expect(commit({ windows: [{ ...edited[0], id: upperWindows[0].id }] })).rejects.toThrow("编号");
    await expect(commit({ windows: upperWindows })).rejects.toThrow("楼层");
    expect(await database.rooms.get(room.id)).toEqual(room);
    room = await commit({ windows: [] });
    expect(getWindows(room)).toEqual([]);
    expect(room.windows).toEqual(upperWindows);
    for (const invalid of [{ open: "false" }, { floorLevel: 4 }, { height: 2.4, sill: 1.5 }, { offset: NaN }, { offset: 31 }]) {
      expect(() => validateHouseFeatures({ ...room, windows: [{ ...upperWindows[0], ...invalid }] as WindowPlacement[] })).toThrow();
    }
    expect(() => validateHouseFeatures({ ...room, windows: [upperWindows[0], { ...upperWindows[0], id: "hidden-overlap" }] })).toThrow("重叠");
  });

  it("关闭楼层后缩小房屋不丢隐藏窗户，重新开启越界窗户时保留原状态", async () => {
    await twoFloors();
    room = await commit({ windows: [{ ...getWindows(room)[0], id: "upper-wide", floorLevel: 2, offset: 11 }] });
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 10, height: 10, floors: 1 });
    expect(getWindows(room)).toEqual([]);
    expect(room.windows?.[0].offset).toBe(11);
    const metaBefore = await database.meta.get("singleton");
    await expect(changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 10, height: 10, floors: 2 })).rejects.toThrow("外墙边界");
    expect(await database.rooms.get(room.id)).toEqual(room);
    expect(await database.meta.get("singleton")).toEqual(metaBefore);
    room = await changeRoomShape({ database, chapterId: room.chapterId, expectedRevision: room.revision, width: 12, height: 10, floors: 2 });
    expect(getWindows(room)[0]).toMatchObject({ id: "upper-wide", offset: 11, floorLevel: 2 });
  });

  it("停用楼层的隐藏窗户随快照、备份恢复和新章节保留", async () => {
    await twoFloors();
    room = await commit({ windows: getWindows(room) });
    const activeWindows = room.windows!.filter(window => window.floorLevel === 1);
    const hiddenWindows = room.windows!.filter(window => window.floorLevel === 2);
    const plan = planRoomChange(room, [], { floors: 1 }, 'shape');
    room = (await applyRoomChange(plan, room.revision, database)).after.room;
    expect(room.windows).toEqual(activeWindows);
    expect(room.inactiveFloors?.[0].windows).toEqual(hiddenWindows);
    const preview = await inspectBackup((await exportBackup(database)).blob);
    const corrupted = structuredClone(preview.data);
    corrupted.rooms[0].inactiveFloors![0].windows[0].height = 4;
    expect(() => validateBackupData(corrupted, preview.manifest.images)).toThrow();
    await restoreBackup(preview, (await database.meta.get("singleton"))!.revision, database);
    room = (await database.rooms.toArray())[0];
    expect(room.windows).toEqual(activeWindows);
    expect(room.inactiveFloors?.[0].windows).toEqual(hiddenWindows);
    expect(getWindows(room)).toHaveLength(2);
    const { snapshot } = await completeRoom({ database, chapterId: room.chapterId, expectedRevision: room.revision, image: png() });
    expect(snapshot.windows).toEqual(activeWindows);
    expect(snapshot.inactiveFloors?.[0].windows).toEqual(hiddenWindows);
    const next = await startNewChapter({ database, fromChapterId: room.chapterId, expectedRoomRevision: room.revision, operationId: crypto.randomUUID(), selectedItemIds: [], selectedGoalIds: [], title: "新家", directions: [], description: "", roomImage: png() });
    const nextRoom = (await database.rooms.where("chapterId").equals(next.chapterId).first())!;
    expect(nextRoom).toMatchObject({ floors: 1, windows: activeWindows });
    expect(nextRoom.inactiveFloors?.[0].windows).toEqual(hiddenWindows);
    const reopened = planRoomChange(nextRoom, [], { floors: 2 }, 'shape');
    expect(reopened.errors).toEqual([]);
    expect(reopened.room.windows).toEqual([...activeWindows, ...hiddenWindows]);
  });

  it("快照冻结窗户、楼梯和环境，跨章节保留完整房屋配置", async () => {
    await twoFloors();
    room = await commit({ stairs, windows: getWindows(room), environment: { season: "spring", hour: 8 } });
    const snapshot = (await completeRoom({ database, chapterId: room.chapterId, expectedRevision: room.revision, image: png() })).snapshot;
    const oldWindows = room.windows;
    room = await commit({ windows: [], environment: { season: "winter", hour: 16 } });
    expect((await database.snapshots.get(snapshot.id))).toMatchObject({ windows: oldWindows, stairs, environment: { season: "spring", hour: 8 } });
    const next = await startNewChapter({ database, fromChapterId: room.chapterId, expectedRoomRevision: room.revision, operationId: crypto.randomUUID(), selectedItemIds: [], selectedGoalIds: [], title: "第二章", directions: [], description: "", roomImage: png() });
    expect(await database.rooms.where("chapterId").equals(next.chapterId).first()).toMatchObject({ windows: [], stairs, environment: { season: "winter", hour: 16 } });
  });

  it("备份恢复完整配置，畸形或冲突的窗、楼梯和日照数据不能进入数据库", async () => {
    await twoFloors();
    room = await commit({ stairs, windows: getWindows(room), environment: { season: "summer", hour: 9 } });
    const preview = await inspectBackup((await exportBackup(database)).blob);
    for (const change of [
      { windows: null }, { windows: [{ ...room.windows![0], offset: 99 }] }, { windows: [room.windows![0], { ...room.windows![0], id: "overlap" }] },
      { stairs: null }, { stairs: { ...stairs, x: 1 } }, { stairs: { ...stairs, rotation: 45 } },
      { environment: null }, { environment: { season: "monsoon", hour: 12 } }, { environment: { season: "auto", hour: NaN } },
    ]) {
      const data = structuredClone(preview.data); Object.assign(data.rooms[0], change);
      expect(() => validateBackupData(data, preview.manifest.images)).toThrow();
    }
    await restoreBackup(preview, (await database.meta.get("singleton"))!.revision, database);
    const restored = (await database.rooms.toArray())[0];
    expect(restored).toMatchObject({ windows: room.windows, stairs, environment: { season: "summer", hour: 9 } });
    expect(restored.datasetId).not.toBe(room.datasetId);
  });
});
