import { localized } from '../i18n';
import type { HouseEnvironment, InteriorWall, ItemRecord, RoomRecord, StaircaseSettings, StationId, StationPlacement, WindowPlacement } from "../storage/db";
export const PLAN_STEP = 0.5;
export const WALL_THICKNESS = 0.12;
export const WALL_HEIGHT = 2.8;
export const DOOR_WIDTH = 1;
export const FLOOR_HEIGHT = 3.2;
export const STAIR_LANDING = 0.65;
/** Wall plaques are centred at eye height, just inside the 0.16 m exterior wall. */
export const STATION_MOUNT_HEIGHT = 1.65;
export const STATION_HEIGHT = 0.62;
export const STATION_WALL_INSET = 0.15;
// Use the existing 2.8 m usable wall band, below the 3.2 m storey's crown beam.
export const STATION_MIN_MOUNT_HEIGHT = Math.ceil((STATION_HEIGHT / 2 + .08) * 10) / 10;
export const STATION_MAX_MOUNT_HEIGHT = Math.floor((WALL_HEIGHT - STATION_HEIGHT / 2 - .08) * 10) / 10;
export const stationMountHeight = (station: Pick<StationPlacement, "mountHeight">) => station.mountHeight ?? STATION_MOUNT_HEIGHT;
export const validStationMountHeight = (height: number | undefined) => height === undefined
    || Number.isFinite(height) && height >= STATION_MIN_MOUNT_HEIGHT && height <= STATION_MAX_MOUNT_HEIGHT;
export type StationWallSide = "north" | "east" | "south" | "west";
export interface PlanRect {
    x: number;
    y: number;
    width: number;
    depth: number;
}
export const STATION_DEFINITIONS: {
    id: StationId;
    label: string;
    width: number;
    depth: number;
}[] = localized([
    { id: "vision", label: "愿景任务板", width: 0.7, depth: 0.12 },
    { id: "journal", label: "今日手记板", width: 0.7, depth: 0.12 },
    { id: "shop", label: "家具商店挂牌", width: 0.7, depth: 0.12 },
    { id: "archive", label: "章节档案袋", width: 0.7, depth: 0.12 },
    { id: "future", label: "未来之家画框", width: 0.7, depth: 0.12 },
    { id: "gallery", label: "时光相册墙", width: 0.7, depth: 0.12 },
    { id: "wallet", label: "零钱包挂袋", width: 0.7, depth: 0.12 },
]);
type HousePlan = Pick<RoomRecord, "width" | "height" | "floors" | "walls" | "stations" | "stairs" | "windows">;
export const snapPlan = (value: number) => Math.round(value / PLAN_STEP) * PLAN_STEP;
export const validRoomSize = (width: number, height: number) => [width, height].every((value) => Number.isFinite(value) && value >= 6 && value <= 30 && Number.isInteger(value * 2));
const stationSides: StationWallSide[] = ["north", "east", "south", "west"];
export const stationWallSide = (station: Pick<StationPlacement, "rotation">): StationWallSide => stationSides[(station.rotation ?? 0) / 90] ?? "north";
/** Offset runs west-to-east on north/south walls and north-to-south on east/west. */
export function stationOnWall(room: Pick<RoomRecord, "width" | "height">, station: StationPlacement, side: StationWallSide, offset: number): StationPlacement {
    return { ...station, rotation: stationSides.indexOf(side) * 90,
        x: side === "west" ? STATION_WALL_INSET : side === "east" ? room.width - STATION_WALL_INSET : offset,
        y: side === "north" ? STATION_WALL_INSET : side === "south" ? room.height - STATION_WALL_INSET : offset };
}
const stationCache = new WeakMap<HousePlan, { signature: string; stations: StationPlacement[] }>();
/** Resolve legacy floor furniture to wall plaques without rewriting a save on read.
 * Furniture below a plaque never affects its placement. Copies protect the cached layout
 * from editor mutations; the signature also detects in-place edits to legacy room objects.
 */
export function getStations(room: HousePlan, _items: Pick<ItemRecord, "state" | "catalogId" | "floorLevel" | "x" | "y" | "rotation">[] = []): StationPlacement[] {
    const source: StationPlacement[] = room.stations === undefined ? [
        { id: "vision", x: 1.1, y: STATION_WALL_INSET, floorLevel: 1 },
        { id: "future", x: 2.1, y: STATION_WALL_INSET, floorLevel: 1 },
        { id: "archive", x: 3.1, y: STATION_WALL_INSET, floorLevel: 1 },
        { id: "gallery", x: STATION_WALL_INSET, y: 3, floorLevel: 1, rotation: 270 },
        { id: "journal", x: STATION_WALL_INSET, y: 4, floorLevel: 1, rotation: 270 },
        { id: "wallet", x: STATION_WALL_INSET, y: room.height - 1, floorLevel: 1, rotation: 270 },
        { id: "shop", x: STATION_WALL_INSET, y: room.height - 2, floorLevel: 1, rotation: 270 },
    ] : room.stations;
    // Keep malformed imported records invalid so the domain validator rejects them.
    if (!Array.isArray(source)) return source;
    if (!validRoomSize(room.width, room.height)) return source.map(station => ({ ...station }));
    const signature = JSON.stringify([room.width, room.height, room.floors, source, room.windows, room.walls, room.stairs]);
    const cached = stationCache.get(room);
    if (cached?.signature === signature) return cached.stations.map(station => ({ ...station }));
    const occupied: StationPlacement[] = [];
    const windows = getWindows(room);
    const walls = getWalls(room);
    const gap = .08;
    const resolved = source.map(station => {
        if (!station || station.state === "inventory" || ![station.x, station.y].every(value => Number.isFinite(value) && value >= 0 && value <= 30)
            || !Number.isInteger(station.floorLevel) || station.floorLevel < 1 || station.floorLevel > 3
            || ![undefined, "placed"].includes(station.state) || ![0, 90, 180, 270].includes(station.rotation ?? 0)
            || !validStationMountHeight(station.mountHeight)
            || !STATION_DEFINITIONS.some(entry => entry.id === station.id)) return { ...station };
        const candidates: StationPlacement[] = [];
        for (const side of stationSides) {
            const length = side === "north" || side === "south" ? room.width : room.height;
            for (let tick = 5; tick <= Math.round((length - .5) * 10); tick++)
                candidates.push(stationOnWall(room, station, side, tick / 10));
        }
        // Explicit wall selection (and already-mounted saves) keeps that facade
        // while a usable slot exists. Free-drag/legacy floor coordinates still
        // project to the nearest wall rather than trusting an old floor rotation.
        const requestedSide = stationWallSide(station);
        const along = requestedSide === "north" || requestedSide === "south" ? station.x : station.y;
        const requestedWall = stationOnWall(room, station, requestedSide, along);
        const alreadyMounted = Math.abs(requestedWall.x - station.x) < 1e-7 && Math.abs(requestedWall.y - station.y) < 1e-7;
        candidates.sort((a, b) => (alreadyMounted
            ? Number(stationWallSide(a) !== requestedSide) - Number(stationWallSide(b) !== requestedSide) : 0)
            || ((a.x - station.x) ** 2 + (a.y - station.y) ** 2) - ((b.x - station.x) ** 2 + (b.y - station.y) ** 2));
        const freePlaque = (candidate: StationPlacement) => {
            return !occupied.some(other => wallStationsOverlap(candidate, other, gap));
        };
        const freeWall = (candidate: StationPlacement) => {
            const side = stationWallSide(candidate);
            const offset = side === "north" || side === "south" ? candidate.x : candidate.y;
            if (windows.some(window => window.floorLevel === candidate.floorLevel && window.side === side
                && window.sill < stationMountHeight(candidate) + STATION_HEIGHT / 2 + gap
                && window.sill + window.height > stationMountHeight(candidate) - STATION_HEIGHT / 2 - gap
                && window.offset - window.width / 2 < offset + .35 + gap
                && window.offset + window.width / 2 > offset - .35 - gap)) return false;
            const rect = stationRect(candidate);
            // Full partition footprints include door openings; keep controls beside them.
            return !walls.some(wall => wall.floorLevel === candidate.floorLevel && rectsOverlap(rect, wallRect(wall)))
                && !stairsOnFloor(room, candidate.floorLevel).some(stair => rectsOverlap(rect, stair));
        };
        // In heavily glazed rooms, retain all seven controls and avoid overlaps first.
        const next = candidates.find(candidate => freePlaque(candidate) && freeWall(candidate))
            ?? candidates.find(freePlaque) ?? { ...station };
        occupied.push(next);
        return next;
    });
    stationCache.set(room, { signature, stations: resolved });
    return resolved.map(station => ({ ...station }));
}
export const getPlacedStations = (room: HousePlan, items: Parameters<typeof getStations>[1] = []) => getStations(room, items).filter(station => station.state !== "inventory");
export const getWalls = (room: Pick<RoomRecord, "walls">): InteriorWall[] => (room.walls ?? []).map((wall) => ({ ...wall }));
export function stationRect(station: StationPlacement): PlanRect {
    const definition = STATION_DEFINITIONS.find((entry) => entry.id === station.id)!;
    const sideways = Math.abs(station.rotation ?? 0) % 180 === 90;
    const width = sideways ? definition.depth : definition.width;
    const depth = sideways ? definition.width : definition.depth;
    return { x: station.x - width / 2, y: station.y - depth / 2, width, depth };
}
/** Horizontal/vertical footprint on the hosting wall, separate from floor space. */
export function stationWallRect(station: StationPlacement): PlanRect {
    const definition = STATION_DEFINITIONS.find(entry => entry.id === station.id)!;
    const side = stationWallSide(station);
    const along = side === "north" || side === "south" ? station.x : station.y;
    return { x: along - definition.width / 2, y: stationMountHeight(station) - STATION_HEIGHT / 2, width: definition.width, depth: STATION_HEIGHT };
}
export function wallStationsOverlap(a: StationPlacement, b: StationPlacement, gap = 0): boolean {
    if (a.floorLevel !== b.floorLevel) return false;
    if (stationWallSide(a) !== stationWallSide(b)) {
        // Adjacent wall plaques can still meet at a corner. Keep the actual
        // plan-depth check there, while allowing vertically separated plaques.
        if (Math.abs(stationMountHeight(a) - stationMountHeight(b)) >= STATION_HEIGHT + gap / 2 - 1e-7) return false;
        const rect = stationRect(a);
        return rectsOverlap({ x: rect.x - gap / 2, y: rect.y - gap / 2, width: rect.width + gap, depth: rect.depth + gap }, stationRect(b));
    }
    const rect = stationWallRect(a);
    return rectsOverlap({ x: rect.x - gap / 2, y: rect.y - gap / 2, width: rect.width + gap, depth: rect.depth + gap }, stationWallRect(b));
}
export function rectsOverlap(a: PlanRect, b: PlanRect) {
    const epsilon = 1e-7;
    return a.x < b.x + b.width - epsilon && a.x + a.width > b.x + epsilon && a.y < b.y + b.depth - epsilon && a.y + a.depth > b.y + epsilon;
}
/** An unset offset preserves the exact midpoint of legacy half-metre walls. */
export function wallDoorOffset(wall: InteriorWall): number {
    return wall.doorOffset ?? Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) / 2;
}
export function doorCenter(wall: InteriorWall): {
    x: number;
    y: number;
} {
    const offset = wallDoorOffset(wall);
    return wall.x1 === wall.x2
        ? { x: wall.x1, y: Math.min(wall.y1, wall.y2) + offset }
        : { x: Math.min(wall.x1, wall.x2) + offset, y: wall.y1 };
}
/** Usable 0.1m ticks, leaving at least 0.25m of solid wall at either end. */
export function doorOffsetBounds(wall: InteriorWall): {
    min: number;
    max: number;
} {
    const margin = (wall.doorWidth ?? DOOR_WIDTH) / 2 + 0.25;
    const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
    return { min: Math.ceil(margin * 10) / 10, max: Math.floor((length - margin) * 10) / 10 };
}
/** Coordinates include only solid wall portions; door clearance is deliberately omitted. */
export function wallSegments(wall: InteriorWall): InteriorWall[] {
    if (!wall.door)
        return [{ ...wall }];
    const horizontal = wall.y1 === wall.y2;
    const start = horizontal ? Math.min(wall.x1, wall.x2) : Math.min(wall.y1, wall.y2);
    const end = horizontal ? Math.max(wall.x1, wall.x2) : Math.max(wall.y1, wall.y2);
    const low = start + wallDoorOffset(wall) - (wall.doorWidth ?? DOOR_WIDTH) / 2;
    const high = low + (wall.doorWidth ?? DOOR_WIDTH);
    return horizontal
        ? [{ ...wall, x1: start, x2: low, door: false }, { ...wall, x1: high, x2: end, door: false }]
        : [{ ...wall, y1: start, y2: low, door: false }, { ...wall, y1: high, y2: end, door: false }];
}
export function wallRect(wall: InteriorWall): PlanRect {
    return { x: Math.min(wall.x1, wall.x2) - WALL_THICKNESS / 2, y: Math.min(wall.y1, wall.y2) - WALL_THICKNESS / 2, width: Math.abs(wall.x2 - wall.x1) + WALL_THICKNESS, depth: Math.abs(wall.y2 - wall.y1) + WALL_THICKNESS };
}
/** Reserved flight + landings, shared by editor, collision and 3D rendering. */
export function stairsRect(room: Pick<RoomRecord, "width" | "height" | "stairs">): PlanRect {
    const stair = staircase(room);
    const sideways = stair.rotation % 180 === 90;
    const width = sideways ? stair.run + STAIR_LANDING * 2 : stair.width;
    const depth = sideways ? stair.width : stair.run + STAIR_LANDING * 2;
    return { x: stair.x - width / 2, y: stair.y - depth / 2, width, depth };
}
export function staircase(room: Pick<RoomRecord, "width" | "height" | "stairs">): StaircaseSettings & {
    rise: number;
    steps: number;
} {
    const settings: StaircaseSettings = room.stairs ?? { x: room.width - 1.05, y: room.height / 2, width: 1.4, run: 4, rotation: 0, material: "oak" };
    return { ...settings, rise: FLOOR_HEIGHT, steps: 18 };
}
export function stairsOnFloor(room: Pick<RoomRecord, "width" | "height" | "floors" | "stairs">, floor: number): PlanRect[] {
    return (room.floors ?? 1) > 1 && floor >= 1 && floor <= (room.floors ?? 1) ? [stairsRect(room)] : [];
}
type PlanPoint = {
    x: number;
    y: number;
};
/** Local +y is the bottom of the flight. Rotation follows clockwise SVG plan coordinates. */
export function stairLocalToPlan(room: Pick<RoomRecord, "width" | "height" | "stairs">, point: PlanPoint): PlanPoint {
    const stair = staircase(room);
    const radians = stair.rotation * Math.PI / 180;
    const cos = Math.round(Math.cos(radians)), sin = Math.round(Math.sin(radians));
    return { x: stair.x + point.x * cos - point.y * sin, y: stair.y + point.x * sin + point.y * cos };
}
export function stairPlanToLocal(room: Pick<RoomRecord, "width" | "height" | "stairs">, point: PlanPoint): PlanPoint {
    const stair = staircase(room);
    const radians = stair.rotation * Math.PI / 180;
    const cos = Math.round(Math.cos(radians)), sin = Math.round(Math.sin(radians));
    const x = point.x - stair.x, y = point.y - stair.y;
    return { x: x * cos + y * sin, y: -x * sin + y * cos };
}
export function getWindows(room: Pick<RoomRecord, "width" | "height" | "floors" | "windows">): WindowPlacement[] {
    // Disabled floors keep their saved windows so enabling them restores the design.
    if (room.windows !== undefined)
        return room.windows
            .filter((window) => window.floorLevel >= 1 && window.floorLevel <= (room.floors ?? 1))
            .map((window) => ({ ...window }));
    return Array.from({ length: room.floors ?? 1 }, (_, index) => [
        { id: `north-${index + 1}-1`, side: "north" as const, offset: Math.round(room.width * 0.65 * 10) / 10, width: 1.8, height: 1.3, sill: 1.1, floorLevel: index + 1, open: false },
        { id: `west-${index + 1}-1`, side: "west" as const, offset: Math.round(room.height * 0.35 * 10) / 10, width: 1.8, height: 1.3, sill: 1.1, floorLevel: index + 1, open: false },
    ]).flat();
}
export function getEnvironment(room: Pick<RoomRecord, "environment">): HouseEnvironment {
    return room.environment ? { ...room.environment } : { season: "auto", hour: 14, timeMode: "auto" };
}
/** Seasonal preview follows the client's Japan calendar, in the northern hemisphere. */
export function getSeason(room: Pick<RoomRecord, "environment">, date = new Date()): Exclude<HouseEnvironment["season"], "auto"> {
    const selected = getEnvironment(room).season;
    if (selected !== "auto")
        return selected;
    const month = Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Tokyo", month: "numeric" }).format(date));
    return month >= 3 && month <= 5 ? "spring" : month >= 6 && month <= 8 ? "summer" : month >= 9 && month <= 11 ? "autumn" : "winter";
}
export function resolveEnvironment(room: Pick<RoomRecord, "environment">, date = new Date()) {
    const environment = getEnvironment(room);
    return { ...environment, season: getSeason(room, date), hour: environment.timeMode === "auto" ? date.getHours() + date.getMinutes() / 60 : environment.hour };
}
