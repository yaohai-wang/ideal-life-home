import { describe, expect, it } from "vitest";
import { nearestStation } from "../src/room/station-proximity";
import { stationOnWall } from "../src/room/house-layout";
import type { RoomRecord } from "../src/storage/db";

const room: RoomRecord = { id: "room", datasetId: "dataset", chapterId: "chapter", width: 12, height: 10, floors: 1, windows: [], revision: 0, updatedAt: "2026-10-07", stations: [{ id: "wallet", x: 6, y: .15, floorLevel: 1, rotation: 0 }] };

describe("靠近壁挂功能挂件才显示说明", () => {
  it("按挂件边缘计算1.6米阈值，离开后隐藏，斜向角落不能只按包围盒扩张", () => {
    expect(nearestStation(room, [], 1, { x: 0, z: -3.19 })).toBe("wallet");
    expect(nearestStation(room, [], 1, { x: 0, z: -3.18 })).toBeNull();
    expect(nearestStation(room, [], 1, { x: 1.6, z: -3.5 })).toBeNull();
  });
  it("移至另一面墙时接近区域跟随朝向与实际占地变化", () => {
    const east = { ...room, stations: [stationOnWall(room, room.stations![0], "east", 5)] };
    expect(nearestStation(east, [], 1, { x: 4.19, z: 0 })).toBe("wallet");
    expect(nearestStation(east, [], 1, { x: 4.18, z: 0 })).toBeNull();
    expect(nearestStation(east, [], 1, { x: 0, z: -3.5 })).toBeNull();
  });
  it("功能挂件换楼层后仅在同层出现，并从候选中选择最近挂件", () => {
    expect(nearestStation(room, [], 2, { x: 0, z: -3.5 })).toBeNull();
    const moved = { ...room, floors: 2, stations: [{ id: "wallet" as const, x: 6, y: .15, floorLevel: 2 }, { id: "shop" as const, x: 8, y: .15, floorLevel: 2 }] };
    expect(nearestStation(moved, [], 2, { x: 2, z: -3.5 })).toBe("shop");
    expect(nearestStation(moved, [], 1, { x: 0, z: -3.5 })).toBeNull();
  });
  it("实心隔墙挡住说明，打开门洞后同一视线可抵达挂件", () => {
    const wall = { id: "divider", x1: 4, y1: 1, x2: 8, y2: 1, floorLevel: 1 };
    const blocked = { ...room, walls: [wall] };
    expect(nearestStation(blocked, [], 1, { x: 0, z: -3.5 })).toBeNull();
    expect(nearestStation({ ...blocked, walls: [{ ...wall, door: true }] }, [], 1, { x: 0, z: -3.5 })).toBe("wallet");
    expect(nearestStation({ ...blocked, walls: [{ ...wall, floorLevel: 2 }] }, [], 1, { x: 0, z: -3.5 })).toBe("wallet");
  });
});
