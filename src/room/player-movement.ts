import { itemFootprint } from "./placement-geometry";
import { catalogById } from "../config/catalog";
import type { ItemRecord, RoomRecord } from "../storage/db";
import { getWalls, wallSegments, wallRect, staircase, stairLocalToPlan, stairPlanToLocal } from "./house-layout";

export interface Position { x: number; z: number }
export interface Obstacle { x: number; z: number; width: number; depth: number }
export const PLAYER_RADIUS = 0.23;
export const WALK_SPEED = 2.8;

export function stairLandings(room: Pick<RoomRecord, "width" | "height" | "stairs">) {
  const stairs = staircase(room);
  const worldPoint = (y: number) => { const point = stairLocalToPlan(room, { x: 0, y }); return { x: point.x - room.width / 2, z: point.y - room.height / 2 }; };
  return { up: worldPoint(stairs.run / 2 + .35), down: worldPoint(-stairs.run / 2 - .35) };
}

/** Solid sides/void: the walking controller explicitly owns traversal on the flight. */
export function stairFlightObstacle(room: Pick<RoomRecord, "width" | "height" | "stairs">): Obstacle {
  const stair = staircase(room), sideways = stair.rotation % 180 === 90;
  return { x: stair.x - room.width / 2, z: stair.y - room.height / 2, width: sideways ? stair.run : stair.width, depth: sideways ? stair.width : stair.run };
}

export function walkingObstacles(room: RoomRecord, items: ItemRecord[], floor: number): Obstacle[] {
  const obstacles: Obstacle[] = [];
  for (const wall of getWalls(room).filter((entry) => entry.floorLevel === floor)) {
    for (const segment of wallSegments(wall)) {
      const rect = wallRect(segment);
      obstacles.push({ x: rect.x + rect.width / 2 - room.width / 2, z: rect.y + rect.depth / 2 - room.height / 2, width: rect.width, depth: rect.depth });
    }
  }
  for (const item of items) {
    if (item.state !== "placed" || (item.floorLevel ?? 1) !== floor) continue;
    const def = catalogById.get(item.catalogId);
    if (item.catalogId === 'rug' || def?.model === 'rug' || def?.model === 'roundrug') continue;
    if (!def || !def.width || !def.height) continue;
    const footprint = itemFootprint(item);
    obstacles.push({ x: (item.x ?? 0) + footprint.width / 2 - room.width / 2, z: (item.y ?? 0) + footprint.depth / 2 - room.height / 2, width: footprint.width * .9, depth: footprint.depth * .9 });
  }
  return obstacles;
}

export function canStandAt(room: Pick<RoomRecord, "width" | "height">, obstacles: Obstacle[], point: Position) {
  const radius = PLAYER_RADIUS;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z) ||
    Math.abs(point.x) > room.width / 2 - radius || Math.abs(point.z) > room.height / 2 - radius) return false;
  return !obstacles.some((obstacle) =>
    Math.abs(point.x - obstacle.x) < obstacle.width / 2 + radius &&
    Math.abs(point.z - obstacle.z) < obstacle.depth / 2 + radius);
}

/** Small axis steps prevent tunnelling and let the player slide along furniture. */
export function movePlayer(room: Pick<RoomRecord, "width" | "height">, obstacles: Obstacle[], from: Position, dx: number, dz: number): Position {
  const result = { ...from };
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / .08));
  for (let i = 0; i < steps; i++) {
    const nextX = { x: result.x + dx / steps, z: result.z };
    if (canStandAt(room, obstacles, nextX)) result.x = nextX.x;
    const nextZ = { x: result.x, z: result.z + dz / steps };
    if (canStandAt(room, obstacles, nextZ)) result.z = nextZ.z;
  }
  return result;
}

export function safePlayerPosition(room: Pick<RoomRecord, "width" | "height">, obstacles: Obstacle[], preferred: Position): Position {
  if (canStandAt(room, obstacles, preferred)) return preferred;
  for (let radius = .4; radius < Math.max(room.width, room.height) * 1.5; radius += .4)
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
      const candidate = { x: preferred.x + Math.cos(angle) * radius, z: preferred.z + Math.sin(angle) * radius };
      if (canStandAt(room, obstacles, candidate)) return candidate;
    }
  return { x: 0, z: 0 };
}

export function stairAt(room: RoomRecord, floor: number, point: Position): "up" | "down" | null {
  const stairs = staircase(room), local = stairPlanToLocal(room, { x: point.x + room.width / 2, y: point.z + room.height / 2 });
  const near = (y: number) => Math.abs(local.x) < Math.min(.5, stairs.width / 2 - .1) && Math.abs(local.y - y) < .42;
  if (floor < (room.floors ?? 1) && near(stairs.run / 2 + .35)) return "up";
  if (floor > 1 && near(-stairs.run / 2 - .35)) return "down";
  return null;
}
