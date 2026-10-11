import type { ItemRecord, RoomRecord, StationId } from "../storage/db";
import { getStations, getWalls, stationRect, wallRect, wallSegments, type PlanRect } from "./house-layout";
import type { Position } from "./player-movement";

/** A wall blocks interaction even when the dollhouse camera cuts its upper portion away. */
export function intersectsWall(from: { x: number; y: number }, to: { x: number; y: number }, rect: PlanRect) {
  let low = 0, high = 1;
  for (const axis of ["x", "y"] as const) {
    const delta = to[axis] - from[axis], min = rect[axis], max = min + (axis === "x" ? rect.width : rect.depth);
    if (Math.abs(delta) < 1e-8) { if (from[axis] < min || from[axis] > max) return false; }
    else {
      const a = (min - from[axis]) / delta, b = (max - from[axis]) / delta;
      low = Math.max(low, Math.min(a, b)); high = Math.min(high, Math.max(a, b));
      if (low > high) return false;
    }
  }
  return high >= 0 && low <= 1;
}

export function nearestStation(room: RoomRecord, items: ItemRecord[], floorLevel: number, position: Position, maxDistance = 1.6): StationId | null {
  const point = { x: position.x + room.width / 2, y: position.z + room.height / 2 };
  const walls = getWalls(room).filter((wall) => wall.floorLevel === floorLevel).flatMap(wallSegments).map(wallRect);
  let nearest: StationId | null = null, distance = maxDistance + 1e-8;
  for (const station of getStations(room, items)) {
    if (station.state === "inventory" || station.floorLevel !== floorLevel) continue;
    const rect = stationRect(station);
    const dx = Math.max(rect.x - point.x, 0, point.x - rect.x - rect.width);
    const dy = Math.max(rect.y - point.y, 0, point.y - rect.y - rect.depth);
    const candidate = Math.hypot(dx, dy);
    if (candidate >= distance || walls.some((wall) => intersectsWall(point, station, wall))) continue;
    nearest = station.id; distance = candidate;
  }
  return nearest;
}
