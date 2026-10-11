import { t } from '../i18n';
import { db, type LifeDB, type RoomRecord, type ItemRecord } from '../storage/db';
import { RuleError, validateHouseLayout } from './actions';
import { getStations } from '../room/house-layout';
import { catalogById } from '../config/catalog';
import type { RoomChangePlan } from './room-change-plan';
export interface EditSnapshot {
    room: RoomRecord;
    items: ItemRecord[];
}
export interface EditReceipt {
    before: EditSnapshot;
    after: EditSnapshot;
}
export async function saveRoomEdit(input: {
    chapterId: string;
    expectedRevision: number;
    candidate: EditSnapshot;
    database?: LifeDB;
}): Promise<EditReceipt> {
    const database = input.database ?? db;
    return database.transaction('rw', [database.meta, database.rooms, database.items], async () => {
        const meta = await database.meta.get('singleton');
        const current = await database.rooms.where('chapterId').equals(input.chapterId).first();
        if (!meta || !current || meta.currentChapterId !== input.chapterId || current.datasetId !== meta.activeDatasetId)
            throw new RuleError(t("当前房间已改变，请重新打开。"));
        if (current.revision !== input.expectedRevision)
            throw new RuleError(t("房间已在其他页面修改，请重新查看后应用。"));
        const owned = await database.items.where('chapterId').equals(input.chapterId).toArray();
        const updates = new Map(input.candidate.items.map(item => [item.id, item]));
        if (input.candidate.items.some(item => !owned.some(old => old.id === item.id && old.catalogId === item.catalogId)))
            throw new RuleError(t("物品已变化，请重新打开布置。"));
        const items = owned.map(item => {
            const update = updates.get(item.id);
            return update ? { ...item, state: update.state, x: update.x, y: update.y, floorLevel: update.floorLevel, rotation: update.rotation ?? 0, interaction: update.interaction } : item;
        });
        const room = { ...input.candidate.room, id: current.id, datasetId: current.datasetId, chapterId: current.chapterId, revision: current.revision + 1, updatedAt: new Date().toISOString(), completedAt: undefined };
        room.stations = getStations(room, items);
        validateHouseLayout(room, room.walls ?? [], room.stations, items);
        const usedWall = new Set<string>(), usedFloor = new Set<string>();
        for (const region of room.regions ?? []) {
            for (const [id, category, used] of [[region.wallItemId, 'wallpaper', usedWall], [region.floorItemId, 'floor', usedFloor]] as const) {
                if (!id)
                    continue;
                const item = items.find(item => item.id === id);
                if (!item || catalogById.get(item.catalogId)?.category !== category)
                    throw new RuleError(t("房间使用了未持有的材质。"));
                used.add(id);
            }
            region.wallCatalogId = items.find(item => item.id === region.wallItemId)?.catalogId;
            region.floorCatalogId = items.find(item => item.id === region.floorItemId)?.catalogId;
        }
        if (room.regions?.length) {
            for (const item of items) {
                const category = catalogById.get(item.catalogId)?.category;
                if (category === 'wallpaper')
                    item.state = usedWall.has(item.id) ? 'wall' : 'inventory';
                if (category === 'floor')
                    item.state = usedFloor.has(item.id) ? 'floor' : 'inventory';
            }
            room.wallItemId = undefined;
            room.floorItemId = undefined;
        }
        await database.items.bulkPut(items);
        await database.rooms.put(room);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: room.updatedAt });
        return { before: { room: current, items: owned }, after: { room, items } };
    });
}
export async function applyRoomChange(plan: RoomChangePlan, expectedRevision: number, database?: LifeDB) {
    if (plan.errors.length)
        throw new RuleError(plan.errors.join(' '));
    if (plan.merges.length)
        throw new RuleError(t("请先选择合并房间使用的材质。"));
    return saveRoomEdit({ chapterId: plan.room.chapterId, expectedRevision, candidate: plan, database });
}
/** Only changed item placements are reverted; later purchases remain in inventory. */
export function inverseRoomEdit(receipt: EditReceipt, current: EditSnapshot): EditSnapshot {
    const changes = new Set(receipt.before.items.filter(before => JSON.stringify(before) !== JSON.stringify(receipt.after.items.find(after => after.id === before.id))).map(item => item.id));
    return { room: { ...receipt.before.room, revision: current.room.revision }, items: current.items.map(item => changes.has(item.id) ? { ...item, ...receipt.before.items.find(before => before.id === item.id)! } : item) };
}
