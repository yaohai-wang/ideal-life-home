import type { RoomRecord, RoomRegion } from '../storage/db';
import { getWalls } from './house-layout';

/** Walls separate regions even where their door is open. Cells are half-metre squares. */
export function computeRoomRegions(room: RoomRecord): RoomRegion[] {
  const width = Math.round(room.width * 2), depth = Math.round(room.height * 2);
  const result: RoomRegion[] = [];
  for (let floor = 1; floor <= (room.floors ?? 1); floor++) {
    const blocked = new Set<string>(), visited = new Set<string>();
    const edge = (a: string, b: string) => [a, b].sort().join('|');
    for (const wall of getWalls(room).filter(wall => wall.floorLevel === floor)) {
      const x1 = Math.round(Math.min(wall.x1, wall.x2) * 2), x2 = Math.round(Math.max(wall.x1, wall.x2) * 2);
      const y1 = Math.round(Math.min(wall.y1, wall.y2) * 2), y2 = Math.round(Math.max(wall.y1, wall.y2) * 2);
      if (x1 === x2) for (let y = y1; y < y2; y++) blocked.add(edge(`${x1 - 1},${y}`, `${x1},${y}`));
      else for (let x = x1; x < x2; x++) blocked.add(edge(`${x},${y1 - 1}`, `${x},${y1}`));
    }
    for (let y = 0; y < depth; y++) for (let x = 0; x < width; x++) {
      const key = `${x},${y}`;
      if (visited.has(key)) continue;
      const cells: string[] = [], queue = [[x, y]]; visited.add(key);
      for (let i = 0; i < queue.length; i++) {
        const [cx, cy] = queue[i], current = `${cx},${cy}`; cells.push(current);
        for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
          const next = `${nx},${ny}`;
          if (nx < 0 || ny < 0 || nx >= width || ny >= depth || visited.has(next) || blocked.has(edge(current, next))) continue;
          visited.add(next); queue.push([nx, ny]);
        }
      }
      result.push({ id: `region-${floor}-${key.replace(',', '-')}`, floorLevel: floor, cells });
    }
  }
  return result;
}

export interface RegionMerge { regionId: string; previous: RoomRegion[] }
export function reconcileRegions(room: RoomRecord, previous: RoomRegion[] = room.regions ?? []): { regions: RoomRegion[]; merges: RegionMerge[] } {
  const used = new Set<string>(), merges: RegionMerge[] = [];
  const regions = computeRoomRegions(room).map(region => {
    const cells = new Set(region.cells);
    const matches = previous.filter(old => old.floorLevel === region.floorLevel).map(old => ({ old, overlap: old.cells.filter(cell => cells.has(cell)).length })).filter(match => match.overlap > 0).sort((a, b) => b.overlap - a.overlap || a.old.id.localeCompare(b.old.id));
    const ancestor = matches[0]?.old;
    if (ancestor && !used.has(ancestor.id)) { region.id = ancestor.id; used.add(ancestor.id); }
    else if (used.has(region.id)) region.id = `${region.id}-${region.cells.length}`;
    used.add(region.id);
    region.wallItemId = ancestor?.wallItemId ?? (previous.length ? undefined : room.wallItemId);
    region.floorItemId = ancestor?.floorItemId ?? (previous.length ? undefined : room.floorItemId);
    region.wallCatalogId = ancestor?.wallCatalogId;
    region.floorCatalogId = ancestor?.floorCatalogId;
    if (matches.length > 1 && new Set(matches.map(({ old }) => `${old.wallItemId ?? ''}|${old.floorItemId ?? ''}`)).size > 1) merges.push({ regionId: region.id, previous: matches.map(match => match.old) });
    return region;
  });
  return { regions, merges };
}

export function regionAt(regions: RoomRegion[], floor: number, x: number, y: number) {
  const key = `${Math.floor(x * 2)},${Math.floor(y * 2)}`;
  return regions.find(region => region.floorLevel === floor && region.cells.includes(key));
}
