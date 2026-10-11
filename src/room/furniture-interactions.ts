import { t } from '../i18n';
import type { ItemRecord, RoomRecord } from '../storage/db';
import { catalogById } from '../config/catalog';
import { itemRect } from './placement-geometry';
import { getWalls, getWindows, wallSegments, wallRect } from './house-layout';
import { intersectsWall } from './station-proximity';
export type FurnitureAction = {
    id: string;
    kind: 'sit' | 'lie' | 'door' | 'light' | 'window';
    label: string;
    distance: number;
    item?: ItemRecord;
};
export function nearbyFurnitureAction(room: RoomRecord, items: ItemRecord[], floor: number, position: {
    x: number;
    z: number;
}): FurnitureAction | null {
    const point = { x: position.x + room.width / 2, y: position.z + room.height / 2 };
    const walls = getWalls(room).filter(wall => wall.floorLevel === floor).flatMap(wallSegments).map(wallRect);
    const actions: FurnitureAction[] = [];
    const reachable = (x: number, y: number) => !walls.some(wall => intersectsWall(point, { x, y }, wall));
    for (const item of items) {
        if (item.state !== 'placed' || (item.floorLevel ?? 1) !== floor)
            continue;
        const definition = catalogById.get(item.catalogId), model = definition?.model ?? item.catalogId;
        const kind = ['sofa', 'chair', 'armchair', 'corner', 'director', 'office', 'stool', 'barstool', 'pouf', 'deckchair', 'bench', 'booth'].includes(model) ? 'sit' : ['bed', 'bunk', 'tatami'].includes(model) ? 'lie' : ['cabinet', 'wardrobe'].includes(model) && !['open', 'glass'].includes(definition?.variant ?? '') ? 'door' : ['lamp', 'lantern'].includes(model) ? 'light' : null;
        if (!kind)
            continue;
        const rect = itemRect(item), x = Math.max(rect.x, Math.min(rect.x + rect.width, point.x)), y = Math.max(rect.y, Math.min(rect.y + rect.depth, point.y));
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance > 1.35 || !reachable(x, y))
            continue;
        const action = kind === 'sit' ? t("坐下") : kind === 'lie' ? t("躺下") : kind === 'door' ? item.interaction?.doorOpen ? t("关闭柜门") : t("打开柜门") : item.interaction?.lightOn === false ? t("开灯") : t("关灯");
        actions.push({ id: item.id, kind, label: `${action} · ${definition?.name}`, distance, item });
    }
    for (const window of getWindows(room).filter(window => window.floorLevel === floor)) {
        const x = window.side === 'west' ? 0 : window.side === 'east' ? room.width : window.offset;
        const y = window.side === 'north' ? 0 : window.side === 'south' ? room.height : window.offset;
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance <= 1.6 && reachable(x, y))
            actions.push({ id: window.id, kind: 'window', label: window.open ? t("关闭窗户") : t("打开窗户"), distance });
    }
    return actions.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))[0] ?? null;
}
/** Reserve the cabinet leaves' sweep before opening, including the person's body. */
export function cabinetOpeningBlocked(room: RoomRecord, items: ItemRecord[], item: ItemRecord, person: {
    x: number;
    z: number;
}): boolean {
    const rect = itemRect(item), definition = catalogById.get(item.catalogId)!;
    const depth = definition.width * .46, angle = -(item.rotation ?? 0) * Math.PI / 180;
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.depth / 2 };
    const points = [-definition.width / 2, definition.width / 2].flatMap(x => [definition.height / 2, definition.height / 2 + depth].map(y => ({ x: center.x + x * Math.cos(angle) + y * Math.sin(angle), y: center.y - x * Math.sin(angle) + y * Math.cos(angle) })));
    const minX = Math.min(...points.map(p => p.x)), minY = Math.min(...points.map(p => p.y));
    const sweep = { x: minX, y: minY, width: Math.max(...points.map(p => p.x)) - minX, depth: Math.max(...points.map(p => p.y)) - minY };
    const overlaps = (r: typeof sweep) => sweep.x < r.x + r.width - 1e-6 && sweep.x + sweep.width > r.x + 1e-6 && sweep.y < r.y + r.depth - 1e-6 && sweep.y + sweep.depth > r.y + 1e-6;
    const floor = item.floorLevel ?? 1;
    return sweep.x < 0 || sweep.y < 0 || sweep.x + sweep.width > room.width || sweep.y + sweep.depth > room.height
        || getWalls(room).filter(w => w.floorLevel === floor).flatMap(wallSegments).map(wallRect).some(overlaps)
        || items.some(other => other.id !== item.id && other.state === 'placed' && (other.floorLevel ?? 1) === floor && overlaps(itemRect(other)))
        || overlaps({ x: person.x + room.width / 2 - .18, y: person.z + room.height / 2 - .18, width: .36, depth: .36 });
}
/** Pose coordinates share the model's +Z front and the placement system's clockwise quarter turns. */
export function furniturePose(item: ItemRecord, kind: 'sit' | 'lie', person?: {
    x: number;
    y: number;
}) {
    const definition = catalogById.get(item.catalogId)!;
    const model = definition.model ?? item.catalogId, rect = itemRect(item);
    const angle = -(item.rotation ?? 0) * Math.PI / 180, width = definition.width * .9, depth = definition.height * .9;
    let x = 0, z = .05, facing = 0, height = .57;
    if (kind === 'lie') {
        height = model === 'tatami' ? .31 : .63;
        z = Math.min(.55, depth * .28);
    }
    else if (model === 'chair' || model === 'director')
        height = .685;
    else if (model === 'office') {
        height = .625;
        z = .02;
    }
    else if (model === 'stool') {
        height = .555;
        z = 0;
    }
    else if (model === 'barstool') {
        height = .975;
        z = 0;
    }
    else if (model === 'pouf') {
        height = .36;
        z = 0;
    }
    else if (model === 'deckchair') {
        height = .45;
        z = depth * .16;
    }
    else if (model === 'bench') {
        height = .65;
        z = .03;
    }
    else if (model === 'booth') {
        const dx = (person?.x ?? rect.x) - (rect.x + rect.width / 2), dz = (person?.y ?? rect.y) - (rect.y + rect.depth / 2);
        const side = dx * Math.cos(angle) - dz * Math.sin(angle) <= 0 ? -1 : 1;
        x = side * width * .365;
        z = 0;
        height = .515;
        facing = -side * Math.PI / 2;
    }
    else if (definition.variant === 'rattan')
        height = .515;
    else if (model === 'corner')
        z -= depth * .23;
    return {
        x: rect.x + rect.width / 2 + x * Math.cos(angle) + z * Math.sin(angle),
        y: kind === 'lie' ? height : height - .53,
        z: rect.y + rect.depth / 2 - x * Math.sin(angle) + z * Math.cos(angle),
        angle: angle + facing,
    };
}
