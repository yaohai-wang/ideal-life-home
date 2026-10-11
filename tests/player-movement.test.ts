import { describe, expect, it } from "vitest";
import { canStandAt, movePlayer, safePlayerPosition, stairAt, stairLandings, stairFlightObstacle, walkingObstacles } from "../src/room/player-movement";
import type { ItemRecord, RoomRecord } from "../src/storage/db";
const room: RoomRecord = { id: "room", datasetId: "dataset", chapterId: "chapter", width: 12, height: 10, floors: 3, revision: 0, updatedAt: "2026-10-07" };
const bed: ItemRecord = { id: "bed", datasetId: "dataset", chapterId: "chapter", catalogId: "bed", state: "placed", floorLevel: 2, x: 6, y: 5, purchaseOperationId: "purchase", acquiredAt: "2026-10-07" };

describe("房间人物行走", () => {
  it("贴墙停止，长位移不会穿过家具", () => {
    const obstacles = [{ x: 1, z: 0, width: 1, depth: 2 }];
    const moved = movePlayer(room, obstacles, { x: -2, z: 0 }, 7, 0);
    expect(moved.x).toBeLessThan(.3);
    expect(canStandAt(room, obstacles, moved)).toBe(true);
    const edge = movePlayer(room, [], { x: 0, z: 0 }, 20, 0);
    expect(edge.x).toBeGreaterThan(5.6);
    expect(edge.x).toBeLessThanOrEqual(5.77);
  });
  it("只碰撞当前楼层的家具，地毯可以走过", () => {
    expect(walkingObstacles(room, [bed], 3)).toHaveLength(0);
    expect(walkingObstacles(room, [bed], 2)).toHaveLength(1);
    expect(walkingObstacles(room, [{ ...bed, catalogId: "rug" }], 2)).toHaveLength(0);
    expect(canStandAt(room, walkingObstacles(room, [bed], 2), { x: 1, z: 1 })).toBe(false);
  });
  it("站立点被新家具占据时找到附近空位", () => {
    const obstacles = walkingObstacles(room, [bed], 2);
    const found = safePlayerPosition(room, obstacles, { x: 1, z: 1 });
    expect(canStandAt(room, obstacles, found)).toBe(true);
    expect(Math.hypot(found.x - 1, found.z - 1)).toBeLessThan(2);
  });
  it("只进入已开启的楼层，并区分上楼与下楼入口", () => {
    const stairs = stairLandings(room);
    expect(stairAt(room, 1, stairs.up)).toBe("up");
    expect(stairAt(room, 2, stairs.down)).toBe("down");
    expect(stairAt(room, 3, stairs.up)).toBeNull();
    expect(stairAt(room, 1, stairs.down)).toBeNull();
    expect(stairAt({ ...room, floors: 1 }, 1, stairs.up)).toBeNull();
  });
});

describe("自定义户型中的行走", () => {
  it("壁挂功能挂件不占用任何楼层的行走空间", () => {
    const house: RoomRecord = { ...room, stations: [{ id: "wallet", x: 8, y: 6, floorLevel: 2, rotation: 90 }] };
    expect(walkingObstacles(house, [], 1)).toHaveLength(0);
    expect(walkingObstacles(house, [], 2)).toHaveLength(0);
    expect(canStandAt(house, walkingObstacles(house, [], 2), { x: 2, z: 1 })).toBe(true);
  });
  it("隔墙阻挡人物，而真实的一米门洞可供人物穿行", () => {
    const house: RoomRecord = { ...room, stations: [], walls: [{ id: "partition", x1: 6, y1: 2, x2: 6, y2: 8, floorLevel: 1 }] };
    expect(canStandAt(house, walkingObstacles(house, [], 1), { x: 0, z: 0 })).toBe(false);
    const doorway = { ...house, walls: house.walls!.map((wall) => ({ ...wall, door: true })) };
    expect(canStandAt(doorway, walkingObstacles(doorway, [], 1), { x: 0, z: 0 })).toBe(true);
    expect(canStandAt(doorway, walkingObstacles(doorway, [], 1), { x: 0, z: 1 })).toBe(false);
    expect(movePlayer(doorway, walkingObstacles(doorway, [], 1), { x: -.8, z: 0 }, 1.6, 0).x).toBeCloseTo(.8);
  });
});

it.each([
  { title: "竖墙", x1: 6, y1: 2, x2: 6, y2: 8, doorOffset: 1, opening: { x: 0, z: -2 }, from: { x: -.8, z: -2 }, dx: 1.6, dz: 0 },
  { title: "反向竖墙", x1: 6, y1: 8, x2: 6, y2: 2, doorOffset: 1, opening: { x: 0, z: -2 }, from: { x: -.8, z: -2 }, dx: 1.6, dz: 0 },
  { title: "横墙", x1: 2, y1: 5, x2: 10, y2: 5, doorOffset: 6, opening: { x: 2, z: 0 }, from: { x: 2, z: -.8 }, dx: 0, dz: 1.6 },
  { title: "反向横墙", x1: 10, y1: 5, x2: 2, y2: 5, doorOffset: 6, opening: { x: 2, z: 0 }, from: { x: 2, z: -.8 }, dx: 0, dz: 1.6 },
])("$title 偏心门洞的位置决定真实通行位置，原墙中心仍阻挡", ({ title: _title, opening, from, dx, dz, ...wall }) => {
  const house: RoomRecord = { ...room, stations: [], walls: [{ id: "offset-door", floorLevel: 1, door: true, ...wall }] };
  const obstacles = walkingObstacles(house, [], 1);
  expect(canStandAt(house, obstacles, opening)).toBe(true);
  expect(canStandAt(house, obstacles, { x: 0, z: 0 })).toBe(false);
  const reached = movePlayer(house, obstacles, from, dx, dz);
  expect(reached.x).toBeCloseTo(from.x + dx);
  expect(reached.z).toBeCloseTo(from.z + dz);
});

describe("可编辑楼梯的入口与方向", () => {
  it.each([
    { rotation: 0 as const, up: { x: 2, z: 3.85 }, down: { x: 2, z: -1.85 } },
    { rotation: 90 as const, up: { x: -.85, z: 1 }, down: { x: 4.85, z: 1 } },
    { rotation: 180 as const, up: { x: 2, z: -1.85 }, down: { x: 2, z: 3.85 } },
    { rotation: 270 as const, up: { x: 4.85, z: 1 }, down: { x: -.85, z: 1 } },
  ])("中心和长度改变后，$rotation 度楼梯在真实两端触发上下楼", ({ rotation, up, down }) => {
    const house: RoomRecord = { ...room, stairs: { x: 8, y: 6, width: 1.2, run: 5, rotation, material: "steel" } };
    const landings = stairLandings(house);
    expect(landings.up.x).toBeCloseTo(up.x);
    expect(landings.up.z).toBeCloseTo(up.z);
    expect(landings.down.x).toBeCloseTo(down.x);
    expect(landings.down.z).toBeCloseTo(down.z);
    expect(stairAt(house, 1, up)).toBe("up");
    expect(stairAt(house, 2, down)).toBe("down");
    expect(stairAt(house, 1, { x: 2, z: 1 })).toBeNull();
    expect(stairAt(house, 3, up)).toBeNull();
    expect(stairAt(house, 1, down)).toBeNull();
  });
});


it.each([0, 90, 180, 270] as const)("%d 度楼梯不能从侧面穿入井道，失效站位会回到可站立处", (rotation) => {
  const house: RoomRecord = { ...room, stairs: { x: 8, y: 6, width: 1.2, run: 5, rotation, material: "stone" } };
  const obstacles = [stairFlightObstacle(house)];
  const sideways = rotation % 180 === 90;
  const start = sideways ? { x: 2, z: -1 } : { x: 0, z: 1 };
  const reached = movePlayer(house, obstacles, start, sideways ? 0 : 4, sideways ? 4 : 0);
  expect(canStandAt(house, obstacles, reached)).toBe(true);
  expect(sideways ? reached.z : reached.x).toBeLessThan(sideways ? .4 : 1.4);
  const recovered = safePlayerPosition(house, obstacles, { x: 2, z: 1 });
  expect(canStandAt(house, obstacles, recovered)).toBe(true);
});

it.each([0, 90, 180, 270] as const)("%d 度楼梯完整井道两端都阻止身体侵入，平台中心仍能站立触发", (rotation) => {
  const house: RoomRecord = { ...room, stairs: { x: 8, y: 6, width: 1.2, run: 5, rotation, material: "steel" } };
  const obstacles = [stairFlightObstacle(house)];
  const sideways = rotation % 180 === 90;
  for (const sign of [-1, 1]) {
    const justBeyondTread = sideways ? { x: 2 + sign * 2.55, z: 1 } : { x: 2, z: 1 + sign * 2.55 };
    expect(canStandAt(house, obstacles, justBeyondTread)).toBe(false);
  }
  const landings = stairLandings(house);
  expect(canStandAt(house, obstacles, landings.up)).toBe(true);
  expect(canStandAt(house, obstacles, landings.down)).toBe(true);
});
