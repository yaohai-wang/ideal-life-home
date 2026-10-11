import type { RoomRecord, RoomRegion } from './db';
import { reconcileRegions } from '../room/room-regions';

/** Old saves kept disabled-floor windows in the active array. Separate, never drop them. */
export function migrateLegacyRoom(room: RoomRecord, catalogs: Map<string, string>): RoomRecord {
  const floors = room.floors ?? 1;
  const catalogRegion = (region: RoomRegion) => ({ ...region,
    wallCatalogId: region.wallCatalogId ?? (region.wallItemId ? catalogs.get(region.wallItemId) : undefined),
    floorCatalogId: region.floorCatalogId ?? (region.floorItemId ? catalogs.get(region.floorItemId) : undefined) });
  const inactive = structuredClone(room.inactiveFloors ?? []);
  for (let floor = floors + 1; floor <= 3; floor++) {
    const walls = (room.walls ?? []).filter(wall => wall.floorLevel === floor);
    const windows = (room.windows ?? []).filter(window => window.floorLevel === floor);
    const regions = (room.regions ?? []).filter(region => region.floorLevel === floor).map(catalogRegion).map(region => ({ ...region, wallItemId: undefined, floorItemId: undefined }));
    if (!walls.length && !windows.length && !regions.length) continue;
    const previous = inactive.find(entry => entry.floorLevel === floor);
    if (previous) {
      previous.walls = [...previous.walls, ...walls.filter(wall => !previous.walls.some(old => old.id === wall.id))];
      previous.windows = [...previous.windows, ...windows.filter(window => !previous.windows.some(old => old.id === window.id))];
      previous.regions = [...previous.regions, ...regions.filter(region => !previous.regions.some(old => old.id === region.id))];
    } else inactive.push({ floorLevel: floor, walls, windows, regions });
  }
  const migrated: RoomRecord = { ...room,
    walls: room.walls?.filter(wall => wall.floorLevel <= floors),
    windows: room.windows?.filter(window => window.floorLevel <= floors),
    stations: room.stations?.map(station => ({ ...station, state: station.state ?? 'placed' })),
    environment: room.environment ? { ...room.environment, timeMode: room.environment.timeMode ?? 'manual' } : undefined,
    inactiveFloors: inactive.length ? inactive : room.inactiveFloors,
  };
  migrated.regions = (room.regions?.filter(region => region.floorLevel <= floors) ?? reconcileRegions(migrated, []).regions).map(catalogRegion);
  return migrated;
}
