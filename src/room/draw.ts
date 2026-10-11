import { t } from '../i18n';
import { catalogById } from '../config/catalog';
import type { ItemRecord, RoomRecord } from '../storage/db';
import type { ItemPlacement } from '../domain/actions';
export const TILE = 48;
const ISO_X = 27;
const ISO_Y = 13;
const WALL_HEIGHT = 116;
const MARGIN = 105;
export function roomMetrics(room: RoomRecord) {
    const floors = room.floors ?? 1;
    const depth = (room.width + room.height) * ISO_Y;
    const floorStep = depth + 65;
    return { width: (room.width + room.height) * ISO_X + MARGIN * 2, height: WALL_HEIGHT + depth + MARGIN + (floors - 1) * floorStep + 36, originX: MARGIN + room.height * ISO_X, firstTopY: WALL_HEIGHT + 48, floorStep };
}
export function roomPoint(room: RoomRecord, x: number, y: number, floorLevel = 1) {
    const metrics = roomMetrics(room);
    const topY = metrics.firstTopY + ((room.floors ?? 1) - floorLevel) * metrics.floorStep;
    return { x: metrics.originX + (x - y) * ISO_X, y: topY + (x + y) * ISO_Y };
}
export function roomCellAt(room: RoomRecord, px: number, py: number, floorLevel = 1) {
    const top = roomPoint(room, 0, 0, floorLevel);
    const dx = (px - top.x) / ISO_X;
    const dy = (py - top.y) / ISO_Y;
    const x = Math.floor((dx + dy) / 2);
    const y = Math.floor((dy - dx) / 2);
    return { x, y };
}
function polygon(ctx: CanvasRenderingContext2D, points: {
    x: number;
    y: number;
}[], fill: string, stroke?: string) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1))
        ctx.lineTo(point.x, point.y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2;
        ctx.stroke();
    }
}
export function drawSprite(ctx: CanvasRenderingContext2D, id: string, x: number, y: number, width: number, height: number) {
    const item = catalogById.get(id);
    if (!item)
        return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width / 48, height / 48);
    const block = (color: string, left: number, top: number, w: number, h: number) => { ctx.fillStyle = color; ctx.fillRect(left, top, w, h); };
    const base = item.accent;
    const main = item.color;
    const light = '#fff7e6';
    block('rgba(23,59,72,.20)', 7, 41, 36, 4);
    switch (id) {
        case 'sofa':
            block(base, 4, 13, 40, 29);
            block(main, 9, 8, 30, 22);
            block(light, 12, 13, 10, 5);
            block(light, 26, 13, 10, 5);
            block(main, 8, 29, 32, 9);
            break;
        case 'desk':
            block(base, 5, 17, 38, 8);
            block(main, 8, 11, 32, 8);
            block(base, 8, 25, 5, 17);
            block(base, 35, 25, 5, 17);
            block('#e7caa2', 16, 7, 14, 4);
            break;
        case 'bed':
            block(base, 5, 4, 38, 40);
            block(main, 8, 8, 32, 32);
            block(light, 12, 10, 24, 10);
            block('#d5e7ed', 11, 24, 26, 13);
            break;
        case 'bookshelf':
            block(base, 8, 3, 32, 42);
            block(main, 12, 7, 24, 36);
            for (const top of [10, 22, 34]) {
                block(base, 12, top + 8, 24, 4);
                block('#e5b77e', 15, top, 4, 8);
                block('#7ea4a2', 21, top + 1, 5, 7);
                block('#f2d28d', 28, top + 2, 5, 6);
            }
            break;
        case 'chair':
            block(base, 10, 7, 7, 35);
            block(main, 16, 10, 20, 16);
            block(base, 12, 27, 27, 8);
            block(base, 16, 35, 5, 8);
            block(base, 32, 35, 5, 8);
            break;
        case 'table':
            block(base, 5, 13, 38, 24);
            block(main, 8, 10, 32, 24);
            block(light, 15, 17, 18, 5);
            block(base, 12, 37, 5, 6);
            block(base, 31, 37, 5, 6);
            break;
        case 'lamp':
            block(base, 21, 24, 6, 19);
            block(base, 13, 40, 22, 4);
            block(main, 14, 7, 20, 18);
            block(light, 19, 10, 10, 4);
            break;
        case 'cabinet':
            block(base, 5, 13, 38, 29);
            block(main, 8, 17, 32, 19);
            block(base, 23, 17, 2, 19);
            block(light, 17, 25, 3, 4);
            block(light, 29, 25, 3, 4);
            break;
        case 'fern':
        case 'monstera':
        case 'cactus':
        case 'flower':
            block('#b77e5f', 14, 29, 20, 12);
            block('#dba88a', 17, 29, 14, 4);
            block(base, 22, 15, 4, 18);
            if (id === 'cactus') {
                block(main, 17, 9, 12, 22);
                block(main, 10, 19, 8, 5);
                block(main, 29, 15, 8, 5);
                block(main, 10, 16, 4, 5);
                block(main, 33, 12, 4, 5);
            }
            else if (id === 'flower') {
                block(main, 19, 14, 10, 13);
                block('#e6a0a1', 15, 6, 7, 8);
                block('#e6a0a1', 26, 6, 7, 8);
                block('#f3cf84', 21, 10, 7, 7);
            }
            else {
                for (const [lx, ly] of [[11, 11], [28, 10], [8, 19], [29, 20], [16, 4]])
                    block(main, lx, ly, id === 'fern' ? 11 : 14, 8);
            }
            break;
        case 'clock':
            block(base, 8, 8, 32, 32);
            block(light, 13, 13, 22, 22);
            block(base, 22, 17, 4, 10);
            block(base, 24, 24, 8, 3);
            break;
        case 'rug':
            block(base, 4, 12, 40, 27);
            block(main, 8, 16, 32, 19);
            block(light, 15, 20, 18, 3);
            block(light, 15, 28, 18, 3);
            break;
        case 'painting':
            block(base, 7, 8, 34, 32);
            block(light, 11, 12, 26, 24);
            block(main, 14, 14, 20, 12);
            block('#77a481', 13, 25, 23, 8);
            block('#e7c16b', 26, 16, 5, 5);
            break;
        case 'cushion':
            block(base, 8, 14, 32, 27);
            block(main, 12, 17, 24, 19);
            block(light, 22, 19, 4, 16);
            block(light, 17, 25, 14, 4);
            break;
    }
    ctx.restore();
}
export function drawRoom(canvas: HTMLCanvasElement, room: RoomRecord, items: ItemRecord[], placements: ItemPlacement[], selectedId?: string, showGrid = false, activeFloor = 1) {
    const metrics = roomMetrics(room);
    const scale = window.devicePixelRatio || 1;
    canvas.width = metrics.width * scale;
    canvas.height = metrics.height * scale;
    canvas.style.aspectRatio = `${metrics.width} / ${metrics.height}`;
    const ctx = canvas.getContext('2d');
    if (!ctx)
        throw new Error(t("当前浏览器无法绘制房间。"));
    ctx.scale(scale, scale);
    ctx.imageSmoothingEnabled = false;
    const background = ctx.createLinearGradient(0, 0, 0, metrics.height);
    background.addColorStop(0, '#30232d');
    background.addColorStop(.55, '#493238');
    background.addColorStop(1, '#241b26');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, metrics.width, metrics.height);
    for (let i = 0; i < 28; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(20,11,20,.09)' : 'rgba(246,205,156,.04)';
        ctx.fillRect((i * 79) % metrics.width, 0, 12 + (i % 4) * 7, metrics.height);
    }
    const byId = new Map(items.map((item) => [item.id, item]));
    const wall = placements.find((entry) => entry.state === 'wall');
    const floor = placements.find((entry) => entry.state === 'floor');
    const wallColor = wall ? catalogById.get(byId.get(wall.itemId)?.catalogId ?? '')?.color ?? '#d7b791' : '#d7b791';
    const floorColor = floor ? catalogById.get(byId.get(floor.itemId)?.catalogId ?? '')?.color ?? '#b57d50' : '#b57d50';
    for (let level = room.floors ?? 1; level >= 1; level--) {
        const rear = roomPoint(room, 0, 0, level);
        const right = roomPoint(room, room.width, 0, level);
        const front = roomPoint(room, room.width, room.height, level);
        const left = roomPoint(room, 0, room.height, level);
        const upper = (point: {
            x: number;
            y: number;
        }) => ({ x: point.x, y: point.y - WALL_HEIGHT });
        polygon(ctx, [upper(rear), upper(left), left, rear], wallColor, '#6c4436');
        polygon(ctx, [upper(rear), upper(right), right, rear], '#e8cba2', '#6c4436');
        for (let band = 1; band < 4; band++) {
            const a = { x: rear.x + (right.x - rear.x) * band / 4, y: rear.y + (right.y - rear.y) * band / 4 };
            ctx.strokeStyle = 'rgba(101,62,48,.25)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y - WALL_HEIGHT);
            ctx.lineTo(a.x, a.y);
            ctx.stroke();
        }
        const windowX = rear.x + (right.x - rear.x) * .62;
        const windowY = rear.y + (right.y - rear.y) * .62 - WALL_HEIGHT + 17;
        polygon(ctx, [{ x: windowX - 25, y: windowY }, { x: windowX + 21, y: windowY + 21 }, { x: windowX + 21, y: windowY + 72 }, { x: windowX - 25, y: windowY + 51 }], '#704a37', '#4c3029');
        polygon(ctx, [{ x: windowX - 20, y: windowY + 6 }, { x: windowX + 16, y: windowY + 22 }, { x: windowX + 16, y: windowY + 64 }, { x: windowX - 20, y: windowY + 48 }], '#9cd4d5');
        ctx.strokeStyle = '#664332';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(windowX - 2, windowY + 13);
        ctx.lineTo(windowX - 2, windowY + 56);
        ctx.stroke();
        polygon(ctx, [rear, right, front, left], floorColor, '#603b30');
        polygon(ctx, [left, front, { x: front.x, y: front.y + 24 }, { x: left.x, y: left.y + 24 }], '#805038', '#56342e');
        polygon(ctx, [right, front, { x: front.x, y: front.y + 24 }, { x: right.x, y: right.y + 24 }], '#9a6240', '#56342e');
        for (let row = 0; row <= room.height; row++) {
            const a = roomPoint(room, 0, row, level);
            const b = roomPoint(room, room.width, row, level);
            ctx.strokeStyle = showGrid && level === activeFloor ? 'rgba(255,244,205,.50)' : 'rgba(83,48,31,.25)';
            ctx.lineWidth = showGrid && level === activeFloor ? 1.6 : 1;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
        }
        for (let column = 0; column <= room.width; column++) {
            const a = roomPoint(room, column, 0, level);
            const b = roomPoint(room, column, room.height, level);
            ctx.strokeStyle = showGrid && level === activeFloor ? 'rgba(255,244,205,.50)' : 'rgba(83,48,31,.17)';
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
        }
        const active = placements.filter((entry) => entry.state === 'placed' && (entry.floorLevel ?? 1) === level).sort((a, b) => (a.x ?? 0) + (a.y ?? 0) - (b.x ?? 0) - (b.y ?? 0));
        for (const placement of active) {
            const definition = catalogById.get(byId.get(placement.itemId)?.catalogId ?? '');
            if (!definition)
                continue;
            const center = roomPoint(room, placement.x! + definition.width / 2, placement.y! + definition.height / 2, level);
            const spriteWidth = Math.max(44, definition.width * 40);
            const spriteHeight = Math.max(48, definition.height * 38);
            ctx.fillStyle = 'rgba(46,30,21,.28)';
            ctx.beginPath();
            ctx.ellipse(center.x, center.y + 3, spriteWidth * .42, 9, 0, 0, Math.PI * 2);
            ctx.fill();
            drawSprite(ctx, definition.id, center.x - spriteWidth / 2, center.y - spriteHeight + 9, spriteWidth, spriteHeight);
            if (placement.itemId === selectedId) {
                const a = roomPoint(room, placement.x!, placement.y!, level);
                const b = roomPoint(room, placement.x! + definition.width, placement.y!, level);
                const c = roomPoint(room, placement.x! + definition.width, placement.y! + definition.height, level);
                const d = roomPoint(room, placement.x!, placement.y! + definition.height, level);
                polygon(ctx, [a, b, c, d], 'rgba(255,202,69,.22)', '#ffdf78');
            }
        }
        if (showGrid && level === activeFloor) {
            ctx.fillStyle = '#fff5cf';
            ctx.fillRect(25, rear.y - WALL_HEIGHT + 7, 58, 27);
            ctx.fillStyle = '#5c3d2b';
            ctx.font = 'bold 15px sans-serif';
            ctx.fillText(`${level}F`, 43, rear.y - WALL_HEIGHT + 26);
        }
    }
    for (let level = 2; level <= (room.floors ?? 1); level++) {
        for (const corner of [[0, room.height], [room.width, 0]] as const) {
            const upper = roomPoint(room, corner[0], corner[1], level);
            const lower = roomPoint(room, corner[0], corner[1], level - 1);
            const beamTop = upper.y + 24;
            const beamBottom = lower.y - WALL_HEIGHT + 11;
            if (beamBottom > beamTop) {
                polygon(ctx, [{ x: upper.x - 6, y: beamTop }, { x: upper.x + 7, y: beamTop }, { x: upper.x + 7, y: beamBottom }, { x: upper.x - 6, y: beamBottom }], '#8a593b', '#4d3029');
                ctx.fillStyle = '#ba8251';
                ctx.fillRect(upper.x - 4, beamTop + 2, 3, beamBottom - beamTop - 4);
            }
        }
    }
}
export async function roomPng(room: RoomRecord, items: ItemRecord[], placements: ItemPlacement[]) {
    const canvas = document.createElement('canvas');
    drawRoom(canvas, room, items, placements);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error(t("房间图片生成失败。"))), 'image/png'));
    return blob;
}
