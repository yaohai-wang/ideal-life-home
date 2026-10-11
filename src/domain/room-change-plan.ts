import { t } from '../i18n';
import type { ItemRecord, RoomRecord, RoomRegion } from '../storage/db';
import { catalogById } from '../config/catalog';
import { getStations, getWalls, getWindows, STATION_DEFINITIONS, rectsOverlap, wallSegments, wallRect, staircase, doorOffsetBounds } from '../room/house-layout';
import { itemRect, doorClearance, doorWidth } from '../room/placement-geometry';
import { reconcileRegions, type RegionMerge } from '../room/room-regions';
import { validateHouseLayout } from './actions';
export interface RoomChangePlan {
    room: RoomRecord;
    items: ItemRecord[];
    returned: {
        id: string;
        name: string;
        kind: 'item' | 'station';
    }[];
    moved: {
        id: string;
        name: string;
        from: {
            x: number;
            y: number;
        };
        to: {
            x: number;
            y: number;
        };
    }[];
    removed: string[];
    merges: RegionMerge[];
    errors: string[];
}
/** Pure planning: callers render this result, then commit this exact candidate atomically. */
export function planRoomChange(original: RoomRecord, owned: ItemRecord[], patch: Partial<RoomRecord>, policy: 'shape' | 'walls' | 'edit' = 'edit'): RoomChangePlan {
    const room = structuredClone({ ...original, ...patch });
    room.stations = getStations(original, owned).map(station => ({ ...station, state: station.state ?? 'placed' }));
    if (patch.stations)
        room.stations = structuredClone(patch.stations);
    room.walls = getWalls(room);
    room.windows = getWindows(original);
    if (patch.windows)
        room.windows = structuredClone(patch.windows);
    const plan: RoomChangePlan = { room, items: structuredClone(owned), returned: [], moved: [], removed: [], merges: [], errors: [] };
    const floors = room.floors ?? 1;
    let previousRegions = original.regions;
    if (policy === 'shape') {
        const inactive = [...(original.inactiveFloors ?? [])];
        for (let floor = floors + 1; floor <= (original.floors ?? 1); floor++) {
            const saved = { floorLevel: floor, walls: getWalls(original).filter(wall => wall.floorLevel === floor), windows: getWindows(original).filter(window => window.floorLevel === floor), regions: (original.regions ?? []).filter(region => region.floorLevel === floor).map(region => ({ ...region, wallCatalogId: owned.find(item => item.id === region.wallItemId)?.catalogId ?? region.wallCatalogId, floorCatalogId: owned.find(item => item.id === region.floorItemId)?.catalogId ?? region.floorCatalogId, wallItemId: undefined, floorItemId: undefined })) };
            const index = inactive.findIndex(entry => entry.floorLevel === floor);
            if (index >= 0)
                inactive[index] = saved;
            else
                inactive.push(saved);
        }
        for (const saved of inactive.filter(entry => entry.floorLevel <= floors && entry.floorLevel > (original.floors ?? 1))) {
            room.walls.push(...saved.walls);
            room.windows.push(...saved.windows);
            const restore = (catalogId: string | undefined, category: string) => owned.find(item => item.catalogId === catalogId && catalogById.get(item.catalogId)?.category === category)?.id;
            previousRegions = [...(previousRegions ?? []), ...saved.regions.map(region => { const wallItemId = restore(region.wallCatalogId, 'wallpaper'), floorItemId = restore(region.floorCatalogId, 'floor'); return { ...region, wallItemId, floorItemId, wallCatalogId: wallItemId ? region.wallCatalogId : undefined, floorCatalogId: floorItemId ? region.floorCatalogId : undefined }; })];
        }
        room.inactiveFloors = inactive.filter(entry => entry.floorLevel > floors);
        room.walls = room.walls.filter(wall => wall.floorLevel <= floors).flatMap(wall => {
            const copy = { ...wall, x1: Math.min(room.width, wall.x1), x2: Math.min(room.width, wall.x2), y1: Math.min(room.height, wall.y1), y2: Math.min(room.height, wall.y2) };
            if (copy.x1 === copy.x2 && copy.y1 === copy.y2) {
                plan.removed.push(t("越界隔墙"));
                return [];
            }
            if (JSON.stringify(copy) !== JSON.stringify(wall))
                plan.removed.push(t("越界墙段"));
            const bounds = doorOffsetBounds(copy), offset = copy.doorOffset ?? Math.hypot(copy.x2 - copy.x1, copy.y2 - copy.y1) / 2;
            if (copy.door && (Math.hypot(copy.x2 - copy.x1, copy.y2 - copy.y1) < (doorWidth(copy) + .5) || offset < bounds.min || offset > bounds.max)) {
                copy.door = false;
                copy.doorOffset = undefined;
                plan.removed.push(t("无法容纳的门洞"));
            }
            return [copy];
        });
        room.windows = room.windows.filter(window => {
            if (window.floorLevel > floors)
                return false;
            const length = ['north', 'south'].includes(window.side) ? room.width : room.height;
            if (window.offset - window.width / 2 < 0 || window.offset + window.width / 2 > length) {
                plan.removed.push(t("越界窗户"));
                return false;
            }
            return true;
        });
        if (floors === 1 && (original.floors ?? 1) > 1 && !room.stairs) {
            const { rise: _rise, steps: _steps, ...savedStairs } = staircase(original);
            room.stairs = savedStairs;
        }
    }
    const outside = (rect: ReturnType<typeof itemRect>, floor: number) => floor > floors || rect.x < 0 || rect.y < 0 || rect.x + rect.width > room.width || rect.y + rect.depth > room.height;
    const wallCollision = (rect: ReturnType<typeof itemRect>, floor: number) => room.walls!.some(wall => wall.floorLevel === floor && (wallSegments(wall).some(segment => rectsOverlap(rect, wallRect(segment))) || wall.door && rectsOverlap(rect, doorClearance(wall))));
    for (const item of plan.items) {
        if (item.state !== 'placed')
            continue;
        if (policy === 'shape' && outside(itemRect(item), item.floorLevel ?? 1) || policy === 'walls' && wallCollision(itemRect(item), item.floorLevel ?? 1)) {
            plan.returned.push({ id: item.id, name: catalogById.get(item.catalogId)?.name ?? item.catalogId, kind: 'item' });
            item.state = 'inventory';
            item.x = item.y = item.floorLevel = undefined;
        }
    }
    for (const station of room.stations) {
        if (station.state !== 'inventory' && policy === 'shape' && station.floorLevel > floors) {
            station.state = 'inventory';
            plan.returned.push({ id: station.id, name: STATION_DEFINITIONS.find(entry => entry.id === station.id)?.label ?? station.id, kind: 'station' });
        }
    }
    const beforeMounting = room.stations;
    room.stations = getStations(room, plan.items);
    room.stations.forEach((station, index) => {
        const previous = beforeMounting[index];
        if (station.state !== 'inventory' && (station.x !== previous.x || station.y !== previous.y || station.rotation !== previous.rotation))
            plan.moved.push({ id: station.id, name: STATION_DEFINITIONS.find(entry => entry.id === station.id)?.label ?? station.id,
                from: { x: previous.x, y: previous.y }, to: { x: station.x, y: station.y } });
    });
    const topology = reconcileRegions(room, previousRegions);
    room.regions = patch.regions ?? topology.regions;
    plan.merges = patch.regions ? [] : topology.merges;
    try {
        validateHouseLayout(room, room.walls, room.stations, plan.items);
    }
    catch (error) {
        plan.errors.push(error instanceof Error ? error.message : t("布局无效。"));
    }
    return plan;
}
export function chooseMergedMaterial(plan: RoomChangePlan, regionId: string, previous: RoomRegion): RoomChangePlan {
    return { ...plan, room: { ...plan.room, regions: plan.room.regions?.map(region => region.id === regionId ? { ...region, wallItemId: previous.wallItemId, floorItemId: previous.floorItemId } : region) }, merges: plan.merges.filter(merge => merge.regionId !== regionId) };
}
