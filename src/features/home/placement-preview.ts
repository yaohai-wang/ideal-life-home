import { t } from '../../i18n';
import { itemFootprint, itemRect, doorClearance } from "../../room/placement-geometry";
import { catalogById } from "../../config/catalog";
import type { ItemRecord, RoomRecord } from "../../storage/db";
import { getWalls, wallSegments, wallRect, stairsOnFloor, rectsOverlap } from "../../room/house-layout";
/** Snap the centre of a dragged model to the same cells used by saved layouts. */
export function placementAtPoint(room: RoomRecord, items: ItemRecord[], itemId: string, floorLevel: number, worldX: number, worldZ: number) {
    const item = items.find((entry) => entry.id === itemId);
    const definition = item && catalogById.get(item.catalogId);
    if (!definition || definition.width === 0 || definition.height === 0)
        return { x: 0, y: 0, valid: false, reason: t("这件物品不能摆放在地面上。") };
    const footprint = itemFootprint(item!);
    const x = Math.round(worldX + room.width / 2 - footprint.width / 2);
    const y = Math.round(worldZ + room.height / 2 - footprint.depth / 2);
    if (!Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isInteger(floorLevel) ||
        floorLevel < 1 ||
        floorLevel > (room.floors ?? 1) ||
        x < 0 ||
        y < 0 ||
        x + footprint.width > room.width ||
        y + footprint.depth > room.height)
        return {
            x,
            y,
            valid: false,
            reason: t("再往房间里挪一点，家具要完整放在地板上。"),
        };
    const candidate = { x, y, width: footprint.width, depth: footprint.depth };
    if (stairsOnFloor(room, floorLevel).some((rect) => rectsOverlap(candidate, rect)))
        return { x, y, valid: false, reason: t("请留出楼梯和上下层平台的通道。") };
    if (getWalls(room).some((wall) => wall.floorLevel === floorLevel && (wallSegments(wall).some((segment) => rectsOverlap(candidate, wallRect(segment))) || wall.door && rectsOverlap(candidate, doorClearance(wall)))))
        return { x, y, valid: false, reason: t("家具不能穿过墙壁，请换个位置。") };
    const collision = items.some((other) => {
        if (other.id === itemId ||
            other.state !== "placed" ||
            (other.floorLevel ?? 1) !== floorLevel)
            return false;
        const otherDefinition = catalogById.get(other.catalogId);
        return Boolean(otherDefinition &&
            x < (other.x ?? 0) + itemFootprint(other).width &&
            x + footprint.width > (other.x ?? 0) &&
            y < (other.y ?? 0) + itemFootprint(other).depth &&
            y + footprint.depth > (other.y ?? 0));
    });
    return collision
        ? { x, y, valid: false, reason: t("这里已经有家具了，挪到旁边试试。") }
        : { x, y, valid: true, reason: undefined };
}
