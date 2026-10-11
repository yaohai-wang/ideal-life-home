import { t } from '../i18n';
import type { ItemRecord, RoomRecord, StationId, StationPlacement } from '../storage/db';
import {
    getStations, getWalls, getWindows, rectsOverlap, stationOnWall, stationRect,
    stairsOnFloor, STATION_DEFINITIONS, STATION_HEIGHT, stationMountHeight, wallStationsOverlap,
    validStationMountHeight, STATION_MIN_MOUNT_HEIGHT, STATION_MAX_MOUNT_HEIGHT,
    validRoomSize, wallRect, wallSegments, type StationWallSide,
} from './house-layout';
import { doorClearance } from './placement-geometry';

export interface WallStationCandidate {
    station: StationPlacement;
    valid: boolean;
    reason?: string;
}

/** Check the exact wall slot selected by a person. Unlike legacy normalization,
 * this never switches facades, searches for a different slot, or moves a neighbour.
 * Floor furniture can remain underneath a wall plaque.
 */
export function wallStationPlacement(
    room: RoomRecord,
    items: ItemRecord[],
    stationId: StationId,
    floor: number,
    side: StationWallSide,
    offset: number,
    height?: number,
): WallStationCandidate {
    const knownSide = ['north', 'east', 'south', 'west'].includes(side);
    const original = room.stations?.find(entry => entry.id === stationId)
        ?? { id: stationId, x: 0, y: 0, floorLevel: floor };
    const snapped = Number.isFinite(offset) ? Math.round(offset * 10) / 10 : 0;
    const station = stationOnWall(room, { ...original, state: 'placed', floorLevel: floor,
        ...(height !== undefined ? { mountHeight: Number.isFinite(height) ? Math.round(height * 10) / 10 : stationMountHeight(original) } : {}) }, knownSide ? side : 'north', snapped);
    const invalid = (reason: string): WallStationCandidate => ({ station, valid: false, reason });
    if (!knownSide || !Number.isFinite(offset) || !validRoomSize(room.width, room.height)
        || !Number.isInteger(floor) || floor < 1 || floor > 3 || floor > (room.floors ?? 1)
        || !STATION_DEFINITIONS.some(entry => entry.id === stationId))
        return invalid(t('功能挂件的位置、楼层或朝向无效。'));
    if (height !== undefined && !Number.isFinite(height) || !validStationMountHeight(station.mountHeight))
        return invalid(t('挂件中心高度须为 {p0}～{p1} 米。', { p0: STATION_MIN_MOUNT_HEIGHT, p1: STATION_MAX_MOUNT_HEIGHT }));

    const horizontal = side === 'north' || side === 'south';
    const length = horizontal ? room.width : room.height;
    const rect = stationRect(station);
    // The half-metre end margin also clears the exterior corner posts.
    if (snapped < .5 || snapped > length - .5
        || rect.x < 0 || rect.y < 0 || rect.x + rect.width > room.width || rect.y + rect.depth > room.height)
        return invalid(t('请沿所选墙面放置挂件，并与墙角保留空间。'));

    const gap = .08;
    const halfWidth = STATION_DEFINITIONS.find(entry => entry.id === stationId)!.width / 2;
    if (getWindows(room).some(window => window.floorLevel === floor && window.side === side
        && window.sill < stationMountHeight(station) + STATION_HEIGHT / 2 + gap
        && window.sill + window.height > stationMountHeight(station) - STATION_HEIGHT / 2 - gap
        && window.offset - window.width / 2 < snapped + halfWidth + gap
        && window.offset + window.width / 2 > snapped - halfWidth - gap))
        return invalid(t('这里有窗户，请沿墙移动挂件。'));

    if (getStations(room, items).some(other => other.id !== stationId && other.state !== 'inventory'
        && wallStationsOverlap(station, other, gap)))
        return invalid(t('这里已有其他功能挂件，请沿墙移动。'));
    if (getWalls(room).some(wall => wall.floorLevel === floor
        && (wallSegments(wall).some(segment => rectsOverlap(rect, wallRect(segment)))
            || wall.door && rectsOverlap(rect, doorClearance(wall)))))
        return invalid(t('这里与隔墙或门洞冲突，请换个位置。'));
    if (stairsOnFloor(room, floor).some(stair => rectsOverlap(rect, stair)))
        return invalid(t('请留出楼梯和上下层平台的通道。'));
    return { station, valid: true };
}
