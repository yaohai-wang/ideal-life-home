import { t } from '../i18n';
import { itemFootprint, itemRect, doorClearance, validRotation, doorWidth } from "../room/placement-geometry";
import { furniturePrice } from "./economy";
import { catalogById } from "../config/catalog";
import { doorCenter, doorOffsetBounds, getEnvironment, getStations, getWalls, getWindows, rectsOverlap, staircase, stairsOnFloor, stairsRect, stationRect, STATION_DEFINITIONS, validRoomSize, validStationMountHeight, wallStationsOverlap, STATION_MIN_MOUNT_HEIGHT, STATION_MAX_MOUNT_HEIGHT, WALL_HEIGHT, wallRect, wallSegments, type PlanRect } from "../room/house-layout";
import { db, type CompletionRecord, type ItemRecord, type ItemState, type LifeDB, type RoomRecord, type TaskRecord, type InteriorWall, type StationPlacement, type WindowPlacement, type StaircaseSettings, type HouseEnvironment, } from "../storage/db";
export class RuleError extends Error {
    name = "RuleError";
}
function localDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}
function assertReward(reward: number) {
    if (!Number.isInteger(reward) || reward < 0 || reward > 100)
        throw new RuleError(t("任务积分需要是 0 到 100 的整数。"));
}
export async function completeTask(input: {
    taskId: string;
    operationId: string;
    at?: Date;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    const at = input.at ?? new Date();
    const day = localDate(at);
    return database.transaction("rw", [
        database.meta,
        database.tasks,
        database.goals,
        database.completions,
        database.ledger,
        database.wallets,
    ], async () => {
        const meta = await database.meta.get("singleton");
        const task = await database.tasks.get(input.taskId);
        if (!meta ||
            !task ||
            task.datasetId !== meta.activeDatasetId ||
            task.chapterId !== meta.currentChapterId)
            throw new RuleError(t("当前章节找不到这项行动。"));
        assertReward(task.reward);
        const dedupeKey = `${meta.activeDatasetId}:${task.kind === "daily" ? `daily:${task.sourceId}:${day}` : `once:${task.sourceId}`}`;
        const existing = await database.completions
            .where("dedupeKey")
            .equals(dedupeKey)
            .first();
        if (existing)
            return { completion: existing, awarded: 0, alreadyCompleted: true };
        if (task.status === "completed")
            throw new RuleError(t("这项行动已经完成。"));
        const wallet = await database.wallets.get(meta.activeDatasetId);
        if (!wallet)
            throw new RuleError(t("积分记录不完整。"));
        const now = at.toISOString();
        const completion: CompletionRecord = {
            id: crypto.randomUUID(),
            datasetId: meta.activeDatasetId,
            chapterId: meta.currentChapterId,
            taskId: task.id,
            sourceId: task.sourceId,
            dedupeKey,
            completedAt: now,
            localDate: day,
            reward: task.reward,
            operationId: input.operationId,
        };
        await database.completions.add(completion);
        await database.ledger.add({
            id: crypto.randomUUID(),
            datasetId: meta.activeDatasetId,
            chapterId: meta.currentChapterId,
            operationId: input.operationId,
            type: "reward",
            amount: task.reward,
            referenceId: completion.id,
            createdAt: now,
        });
        await database.wallets.put({
            ...wallet,
            lifetimeGrowth: wallet.lifetimeGrowth + task.reward,
            spendable: wallet.spendable + task.reward,
            revision: wallet.revision + 1,
        });
        if (task.kind === "once") {
            await database.tasks.put({ ...task, status: "completed" });
            const siblings = await database.tasks
                .where("goalId")
                .equals(task.goalId)
                .toArray();
            if (siblings.length &&
                siblings.every((sibling) => sibling.kind === "once" &&
                    (sibling.id === task.id || sibling.status === "completed"))) {
                const goal = await database.goals.get(task.goalId);
                if (goal)
                    await database.goals.put({ ...goal, status: "completed" });
            }
        }
        await database.meta.put({
            ...meta,
            revision: meta.revision + 1,
            updatedAt: now,
        });
        return { completion, awarded: task.reward, alreadyCompleted: false };
    });
}
export async function purchaseItem(input: {
    catalogId: string;
    operationId: string;
    expectedDatasetId?: string;
    expectedChapterId?: string;
    expectedPrice?: number;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    const catalogItem = catalogById.get(input.catalogId);
    if (!catalogItem)
        throw new RuleError(t("找不到这件物品。"));
    return database.transaction("rw", database.meta, database.wallets, database.ledger, database.items, database.goals, async () => {
        const meta = await database.meta.get("singleton");
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        if (input.expectedDatasetId && input.expectedDatasetId !== meta.activeDatasetId || input.expectedChapterId && input.expectedChapterId !== meta.currentChapterId)
            throw new RuleError(t("购买来源已变化，请重新打开商店。"));
        const oldPurchase = await database.ledger
            .where("operationId")
            .equals(input.operationId)
            .first();
        if (oldPurchase) {
            if (oldPurchase.type !== "purchase" || oldPurchase.referenceId === "")
                throw new RuleError(t("操作标识已用于其他操作。"));
            const oldItem = await database.items.get(oldPurchase.referenceId);
            if (!oldItem)
                throw new RuleError(t("购买记录与库存不一致。"));
            return { item: oldItem, spent: 0, alreadyPurchased: true };
        }
        const wallet = await database.wallets.get(meta.activeDatasetId);
        if (!wallet)
            throw new RuleError(t("积分记录不完整。"));
        const goals = await database.goals
            .where("chapterId")
            .equals(meta.currentChapterId)
            .filter((goal) => goal.status === "active" && Boolean(goal.horizonYears))
            .toArray();
        const price = furniturePrice(catalogItem, goals.map((goal) => goal.importance));
        if (input.expectedPrice !== undefined && input.expectedPrice !== price)
            throw new RuleError(t("家具价格已变化，请刷新后购买。"));
        if (wallet.spendable < price)
            throw new RuleError(t("可用积分不足，暂时不能购买。"));
        const now = new Date().toISOString();
        const item: ItemRecord = {
            id: crypto.randomUUID(),
            datasetId: meta.activeDatasetId,
            chapterId: meta.currentChapterId,
            catalogId: catalogItem.id,
            purchaseOperationId: input.operationId,
            state: "inventory",
            acquiredAt: now,
        };
        await database.ledger.add({
            id: crypto.randomUUID(),
            datasetId: meta.activeDatasetId,
            chapterId: meta.currentChapterId,
            operationId: input.operationId,
            type: "purchase",
            amount: -price,
            referenceId: item.id,
            createdAt: now,
        });
        await database.wallets.put({
            ...wallet,
            spendable: wallet.spendable - price,
            revision: wallet.revision + 1,
        });
        await database.items.add(item);
        await database.meta.put({
            ...meta,
            revision: meta.revision + 1,
            updatedAt: now,
        });
        return { item, spent: price, alreadyPurchased: false };
    });
}
export interface ItemPlacement {
    itemId: string;
    state: ItemState;
    x?: number;
    y?: number;
    floorLevel?: number;
    rotation?: 0 | 90 | 180 | 270;
}
function overlap(a: ItemPlacement, b: ItemPlacement, aWidth: number, aHeight: number, bWidth: number, bHeight: number) {
    return (a.x! < b.x! + bWidth &&
        a.x! + aWidth > b.x! &&
        a.y! < b.y! + bHeight &&
        a.y! + aHeight > b.y!);
}
export function validatePlacements(room: RoomRecord, items: ItemRecord[], placements: ItemPlacement[]): void {
    if (placements.length !== items.length ||
        new Set(placements.map((entry) => entry.itemId)).size !== items.length)
        throw new RuleError(t("布置清单与当前持有物品不一致，请重新打开房间。"));
    const byId = new Map(items.map((item) => [item.id, item]));
    const placed: ItemPlacement[] = [];
    let wallCount = 0;
    let floorCount = 0;
    for (const placement of placements) {
        const owned = byId.get(placement.itemId);
        if (!owned)
            throw new RuleError(t("布置清单包含不属于当前章节的物品。"));
        const definition = catalogById.get(owned.catalogId);
        if (!definition)
            throw new RuleError(t("物品目录不完整。"));
        if (placement.state === "wall") {
            if (definition.category !== "wallpaper" || (++wallCount > 1 && !room.regions?.length))
                throw new RuleError(t("一间房只能使用一种已购买墙纸。"));
        }
        else if (placement.state === "floor") {
            if (definition.category !== "floor" || (++floorCount > 1 && !room.regions?.length))
                throw new RuleError(t("一间房只能使用一种已购买地板。"));
        }
        else if (placement.state === "placed") {
            if (definition.category === "wallpaper" ||
                definition.category === "floor")
                throw new RuleError(t("墙纸和地板只能用于对应位置。"));
            if (!validRotation(placement.rotation ?? owned.rotation ?? 0))
                throw new RuleError(t("家具只能旋转 0、90、180 或 270 度。"));
            if (!Number.isInteger(placement.floorLevel ?? 1) ||
                (placement.floorLevel ?? 1) < 1 ||
                (placement.floorLevel ?? 1) > (room.floors ?? 1))
                throw new RuleError(t("物品所在楼层无效。"));
            if (!Number.isInteger(placement.x) ||
                !Number.isInteger(placement.y) ||
                placement.x! < 0 ||
                placement.y! < 0 ||
                placement.x! + itemFootprint({ ...owned, ...placement }).width > room.width ||
                placement.y! + itemFootprint({ ...owned, ...placement }).depth > room.height)
                throw new RuleError(t("物品超出了房间边界。"));
            for (const other of placed) {
                const otherDefinition = catalogById.get(byId.get(other.itemId)!.catalogId)!;
                if ((placement.floorLevel ?? 1) === (other.floorLevel ?? 1) &&
                    overlap(placement, other, itemFootprint({ ...owned, ...placement }).width, itemFootprint({ ...owned, ...placement }).depth, itemFootprint({ ...byId.get(other.itemId)!, ...other }).width, itemFootprint({ ...byId.get(other.itemId)!, ...other }).depth))
                    throw new RuleError(t("这个位置已有其他物品。"));
            }
            placed.push(placement);
        }
        else if (placement.state !== "inventory")
            throw new RuleError(t("未知的物品位置。"));
    }
    const placedItems = placements.filter((entry) => entry.state === "placed").map((entry) => ({
        ...byId.get(entry.itemId)!, ...entry,
    }));
    validateHouseLayout(room, getWalls(room), getStations(room, items), placedItems);
}
/** Validates imported plans as well as editor writes, before any data is changed. */
export function validateHouseLayout(room: Pick<RoomRecord, "width" | "height" | "floors" | "windows" | "stairs" | "environment">, walls: InteriorWall[], stations: StationPlacement[], items: Pick<ItemRecord, "catalogId" | "state" | "x" | "y" | "floorLevel" | "rotation">[] = []) {
    if (!validRoomSize(room.width, room.height) || !Number.isInteger(room.floors ?? 1) || (room.floors ?? 1) < 1 || (room.floors ?? 1) > 3)
        throw new RuleError(t("房屋宽度和进深须为 6～30 米（每次 0.5 米），楼层为 1～3 层。"));
    validateHouseFeatures(room);
    if (!Array.isArray(walls) || walls.length > 100 || walls.some((wall) => !wall || typeof wall.id !== "string" || !wall.id.trim()) || new Set(walls.map((wall) => wall.id)).size !== walls.length)
        throw new RuleError(t("墙体清单无效，最多可放置 100 段且不能有重复编号。"));
    const validFloor = (floor: number) => Number.isInteger(floor) && floor >= 1 && floor <= (room.floors ?? 1);
    const snapped = (value: number) => Number.isFinite(value) && Number.isInteger(value * 2);
    for (const wall of walls) {
        if (![wall.x1, wall.x2, wall.y1, wall.y2].every(snapped) || !validFloor(wall.floorLevel) ||
            (wall.x1 !== wall.x2 && wall.y1 !== wall.y2) || (wall.x1 === wall.x2 && wall.y1 === wall.y2) ||
            [wall.x1, wall.x2].some((x) => x < 0 || x > room.width) || [wall.y1, wall.y2].some((y) => y < 0 || y > room.height) ||
            (wall.door !== undefined && typeof wall.door !== "boolean"))
            throw new RuleError(t("墙体须在房屋内沿网格横向或纵向绘制，长度至少 0.5 米，楼层必须存在。"));
        const length = Math.abs(wall.x1 - wall.x2) + Math.abs(wall.y1 - wall.y2);
        if (!Number.isFinite(doorWidth(wall)) || doorWidth(wall) < .6 || doorWidth(wall) > 3 || Math.abs(doorWidth(wall) * 10 - Math.round(doorWidth(wall) * 10)) > 1e-7)
            throw new RuleError(t("门宽须为 0.6～3 米，按 0.1 米调整。"));
        if ((wall.door || wall.doorOffset !== undefined) && length < doorWidth(wall) + .5)
            throw new RuleError(t("墙体长度至少需要容纳门洞宽度和两端各 0.25 米端墙。"));
        if (wall.doorOffset !== undefined) {
            const bounds = doorOffsetBounds(wall);
            if (!Number.isFinite(wall.doorOffset) || Math.abs(wall.doorOffset * 10 - Math.round(wall.doorOffset * 10)) > 1e-7 || wall.doorOffset < bounds.min - 1e-7 || wall.doorOffset > bounds.max + 1e-7)
                throw new RuleError(t("门的位置须按 0.1 米调整，并在墙体两端各保留至少 0.25 米的墙面。"));
        }
        if (stairsOnFloor(room, wall.floorLevel).some((rect) => rectsOverlap(rect, wallRect(wall))))
            throw new RuleError(t("墙体占用了楼梯或平台，请保留上下楼通道。"));
    }
    const doorRect = doorClearance;
    for (let i = 0; i < walls.length; i++) {
        for (let j = i + 1; j < walls.length; j++) {
            const a = walls[i], b = walls[j];
            if (a.floorLevel !== b.floorLevel)
                continue;
            const sameLine = a.x1 === a.x2 && b.x1 === b.x2 && a.x1 === b.x1 || a.y1 === a.y2 && b.y1 === b.y2 && a.y1 === b.y1;
            const overlapLength = a.x1 === a.x2
                ? Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2)) - Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2))
                : Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2)) - Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2));
            if (sameLine && overlapLength > 0)
                throw new RuleError(t("两段墙体重叠，请调整端点。"));
            if (a.door && wallSegments(b).some((segment) => rectsOverlap(doorRect(a), wallRect(segment))) || b.door && wallSegments(a).some((segment) => rectsOverlap(doorRect(b), wallRect(segment))))
                throw new RuleError(t("墙体挡住了另一段墙的门洞，请保留通行空间。"));
        }
    }
    if (!Array.isArray(stations) || stations.length !== STATION_DEFINITIONS.length || stations.some((station) => !station || !STATION_DEFINITIONS.some((entry) => entry.id === station.id)) || new Set(stations.map((station) => station.id)).size !== STATION_DEFINITIONS.length)
        throw new RuleError(t("基础家具清单不完整，请保留全部 7 件功能家具。"));
    const obstacles: {
        rect: PlanRect;
        floor: number;
        label: string;
    }[] = [];
    for (const station of stations) {
        if (station.state !== undefined && station.state !== "placed" && station.state !== "inventory")
            throw new RuleError(t("功能家具状态无效。"));
        if (![station.x, station.y].every(value => Number.isFinite(value) && value >= 0 && value <= 30) || !Number.isInteger(station.floorLevel)
            || station.floorLevel < 1 || station.floorLevel > 3
            || station.state !== "inventory" && !validFloor(station.floorLevel)
            || ![0, 90, 180, 270].includes(station.rotation ?? 0))
            throw new RuleError(t("功能挂件的位置、楼层或朝向无效。"));
        if (!validStationMountHeight(station.mountHeight))
            throw new RuleError(t("挂件中心高度须为 {p0}～{p1} 米。", { p0: STATION_MIN_MOUNT_HEIGHT, p1: STATION_MAX_MOUNT_HEIGHT }));
    }
    // Legacy floor positions are accepted and resolved onto the facade. Wall plaques
    // occupy their own height band, so they do not consume floor furniture space.
    const mounted = getStations({ ...room, walls, stations }).filter(station => station.state !== "inventory");
    for (let index = 0; index < mounted.length; index++) {
        const station = mounted[index], rect = stationRect(station);
        if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > room.width || rect.y + rect.depth > room.height)
            throw new RuleError(t("功能挂件的位置、楼层或朝向无效。"));
        if (mounted.slice(0, index).some(other => wallStationsOverlap(station, other)))
            throw new RuleError(t("功能挂件的位置、楼层或朝向无效。"));
    }
    for (const item of items) {
        if (item.state !== "placed")
            continue;
        const definition = catalogById.get(item.catalogId);
        if (!validRotation(item.rotation ?? 0) || !definition || !Number.isInteger(item.x) || !Number.isInteger(item.y) || !validFloor(item.floorLevel ?? 1))
            throw new RuleError(t("现有家具的位置或楼层无效。"));
        obstacles.push({ rect: itemRect(item), floor: item.floorLevel ?? 1, label: definition.name });
    }
    for (let i = 0; i < obstacles.length; i++) {
        const { rect, floor, label } = obstacles[i];
        if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > room.width || rect.y + rect.depth > room.height)
            throw new RuleError(t("{p0} 超出了房间边界，请先移到房屋内。", { p0: label }));
        if (stairsOnFloor(room, floor).some((stair) => rectsOverlap(rect, stair)))
            throw new RuleError(t("{p0} 占用了楼梯或平台，请保留上下楼通道。", { p0: label }));
        if (walls.some((wall) => wall.floorLevel === floor && (wallSegments(wall).some((segment) => rectsOverlap(rect, wallRect(segment))) || wall.door && rectsOverlap(rect, doorRect(wall)))))
            throw new RuleError(t("{p0} 与墙体或门洞冲突，请保留通行空间。", { p0: label }));
        for (let j = 0; j < i; j++) {
            if (floor === obstacles[j].floor && rectsOverlap(rect, obstacles[j].rect))
                throw new RuleError(t("{p0} 的位置已有其他物品（{p1}）。", { p0: label, p1: obstacles[j].label }));
        }
    }
}
/** Window openings are measured on the facade; stair landings belong to the usable footprint. */
export function validateHouseFeatures(room: Pick<RoomRecord, "width" | "height" | "floors" | "windows" | "stairs" | "environment">) {
    if (!validRoomSize(room.width, room.height) || !Number.isInteger(room.floors ?? 1) || (room.floors ?? 1) < 1 || (room.floors ?? 1) > 3)
        throw new RuleError(t("房屋宽度和进深须为 6～30 米（每次 0.5 米），楼层为 1～3 层。"));
    const tenth = (value: number) => Number.isFinite(value) && Math.abs(value * 10 - Math.round(value * 10)) < 1e-7;
    if (room.stairs !== undefined && (!room.stairs || typeof room.stairs !== "object" || Array.isArray(room.stairs)))
        throw new RuleError(t("楼梯设置格式无效。"));
    const stair = staircase(room);
    if (![stair.x, stair.y].every(Number.isFinite) || !tenth(stair.width) || stair.width < 0.9 || stair.width > 2.5 ||
        !Number.isFinite(stair.run) || !Number.isInteger(stair.run * 2) || stair.run < 3 || stair.run > 7 ||
        ![0, 90, 180, 270].includes(stair.rotation) || !["oak", "stone", "concrete", "steel"].includes(stair.material))
        throw new RuleError(t("楼梯宽度须为 0.9～2.5 米（每次 0.1 米），进深为 3～7 米（每次 0.5 米），旋转和材质须为可用选项。"));
    const footprint = stairsRect(room);
    if ((room.floors ?? 1) > 1 && (footprint.x < -1e-7 || footprint.y < -1e-7 || footprint.x + footprint.width > room.width + 1e-7 || footprint.y + footprint.depth > room.height + 1e-7))
        throw new RuleError(t("楼梯或上下端平台超出了房间边界，请留出每端 0.65 米的平台。"));
    if (room.windows !== undefined && !Array.isArray(room.windows))
        throw new RuleError(t("窗户清单格式无效。"));
    if (room.windows && room.windows.length > 120)
        throw new RuleError(t("窗户清单无效，最多可添加 120 扇且编号不能重复。"));
    // Validate saved windows on disabled floors too; getWindows only exposes the
    // active floors to the editor and renderer.
    const windows = room.windows ?? getWindows(room);
    if (windows.length > 120 || windows.some((window) => !window || typeof window.id !== "string" || !window.id.trim()) || new Set(windows.map((window) => window.id)).size !== windows.length)
        throw new RuleError(t("窗户清单无效，最多可添加 120 扇且编号不能重复。"));
    for (let index = 0; index < windows.length; index++) {
        const window = windows[index];
        if (window.frameStyle !== undefined && !["slim", "classic"].includes(window.frameStyle) || window.frameMaterial !== undefined && !["oak", "white", "dark"].includes(window.frameMaterial) || window.glass !== undefined && !["clear", "frosted"].includes(window.glass) || !["north", "east", "south", "west"].includes(window.side) || typeof window.open !== "boolean" ||
            !Number.isInteger(window.floorLevel) || window.floorLevel < 1 || window.floorLevel > 3 ||
            ![window.offset, window.width, window.height, window.sill].every(tenth) || window.width < 0.5 || window.width > 4 ||
            window.height < 0.5 || window.height > 2.4 || window.sill < 0.2 || window.sill > 1.8 || window.sill + window.height > WALL_HEIGHT + 1e-7)
            throw new RuleError(t("窗户尺寸、楼层或开关无效：宽 0.5～4 米、高 0.5～2.4 米、窗台 0.2～1.8 米，顶部不得超过 2.8 米，按 0.1 米调整。"));
        // A disabled floor may retain windows from a larger previous footprint.
        // They must still fit the largest supported wall, and are checked against
        // the current footprint as soon as the floor is enabled again.
        const length = window.floorLevel > (room.floors ?? 1) ? 30 : window.side === "north" || window.side === "south" ? room.width : room.height;
        if (window.offset - window.width / 2 < -1e-7 || window.offset + window.width / 2 > length + 1e-7)
            throw new RuleError(t("窗户超出了外墙边界，请调整位置或宽度。"));
        for (let otherIndex = 0; otherIndex < index; otherIndex++) {
            const other = windows[otherIndex];
            if (window.side === other.side && window.floorLevel === other.floorLevel &&
                window.offset - window.width / 2 < other.offset + other.width / 2 - 1e-7 && window.offset + window.width / 2 > other.offset - other.width / 2 + 1e-7 &&
                window.sill < other.sill + other.height - 1e-7 && window.sill + window.height > other.sill + 1e-7)
                throw new RuleError(t("同一层外墙上的窗户重叠，请移开或调整尺寸。"));
        }
    }
    if (room.environment !== undefined && (!room.environment || typeof room.environment !== "object" || Array.isArray(room.environment)))
        throw new RuleError(t("四季日照设置格式无效。"));
    const environment = getEnvironment(room);
    if (environment.timeMode !== undefined && !["auto", "manual"].includes(environment.timeMode) || !["auto", "spring", "summer", "autumn", "winter"].includes(environment.season) || !Number.isFinite(environment.hour) || environment.hour < 0 || environment.hour > 23.99)
        throw new RuleError(t("请选择可用季节，日照时间须在 0～23.99 点之间。"));
}
export async function saveHouseLayout(input: {
    chapterId: string;
    expectedRevision: number;
    walls: InteriorWall[];
    stations: StationPlacement[];
    windows?: WindowPlacement[];
    stairs?: StaircaseSettings;
    environment?: HouseEnvironment;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    return database.transaction("rw", database.meta, database.rooms, database.items, async () => {
        const meta = await database.meta.get("singleton");
        const room = await database.rooms.where("chapterId").equals(input.chapterId).first();
        if (!meta || !room || meta.currentChapterId !== input.chapterId || room.datasetId !== meta.activeDatasetId)
            throw new RuleError(t("当前房间已改变，请重新打开。"));
        if (room.revision !== input.expectedRevision)
            throw new RuleError(t("房间已在其他页面修改，请重新打开后再保存。"));
        const items = await database.items.where("chapterId").equals(input.chapterId).toArray();
        let windows = room.windows;
        if (input.windows !== undefined) {
            if (!Array.isArray(input.windows) || input.windows.some((window) => !window || typeof window !== "object" || Array.isArray(window)))
                throw new RuleError(t("窗户清单格式无效。"));
            if (input.windows.some((window) => !Number.isInteger(window.floorLevel) || window.floorLevel < 1 || window.floorLevel > (room.floors ?? 1)))
                throw new RuleError(t("窗户只能保存到已启用的楼层，请先开启对应楼层。"));
            if (room.windows !== undefined && (!Array.isArray(room.windows) || room.windows.some((window) => !window || typeof window !== "object" || Array.isArray(window))))
                throw new RuleError(t("窗户清单格式无效。"));
            // Editor submissions contain active floors only. Keep disabled floors'
            // windows verbatim; validating the combined list also catches duplicate IDs.
            const inactiveWindows = (room.windows ?? []).filter((window) => window.floorLevel > (room.floors ?? 1));
            windows = [...input.windows, ...inactiveWindows];
        }
        const candidate: RoomRecord = {
            ...room,
            ...(input.windows !== undefined ? { windows } : {}),
            ...(input.stairs !== undefined ? { stairs: input.stairs } : {}),
            ...(input.environment !== undefined ? { environment: input.environment } : {}),
        };
        validateHouseLayout(candidate, input.walls, input.stations, items);
        const now = new Date().toISOString();
        const updated: RoomRecord = { ...candidate, walls: input.walls.map((wall) => ({ ...wall })), stations: getStations({ ...candidate, walls: input.walls, stations: input.stations }, items), windows: candidate.windows?.map((window) => ({ ...window })), stairs: candidate.stairs ? { ...candidate.stairs } : undefined, environment: candidate.environment ? { ...candidate.environment } : undefined, revision: room.revision + 1, completedAt: undefined, updatedAt: now };
        await database.rooms.put(updated);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return updated;
    });
}
export async function saveRoomLayout(input: {
    chapterId: string;
    expectedRevision: number;
    placements: ItemPlacement[];
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    return database.transaction("rw", database.meta, database.rooms, database.items, async () => {
        const meta = await database.meta.get("singleton");
        const room = await database.rooms
            .where("chapterId")
            .equals(input.chapterId)
            .first();
        if (!meta ||
            !room ||
            meta.currentChapterId !== input.chapterId ||
            room.datasetId !== meta.activeDatasetId)
            throw new RuleError(t("当前房间已改变，请重新打开。"));
        if (room.revision !== input.expectedRevision)
            throw new RuleError(t("房间已在其他页面修改，请重新打开后再保存。"));
        const items = await database.items
            .where("chapterId")
            .equals(input.chapterId)
            .toArray();
        validatePlacements(room, items, input.placements);
        const byId = new Map(items.map((item) => [item.id, item]));
        for (const placement of input.placements) {
            await database.items.put({
                ...byId.get(placement.itemId)!,
                state: placement.state,
                rotation: placement.rotation ?? byId.get(placement.itemId)!.rotation ?? 0,
                x: placement.state === "placed" ? placement.x : undefined,
                y: placement.state === "placed" ? placement.y : undefined,
                floorLevel: placement.state === "placed"
                    ? (placement.floorLevel ?? 1)
                    : undefined,
            });
        }
        const now = new Date().toISOString();
        const updated = {
            ...room,
            stations: getStations(room, items),
            revision: room.revision + 1,
            updatedAt: now,
            wallItemId: input.placements.find((entry) => entry.state === "wall")
                ?.itemId,
            floorItemId: input.placements.find((entry) => entry.state === "floor")
                ?.itemId,
        };
        await database.rooms.put(updated);
        await database.meta.put({
            ...meta,
            revision: meta.revision + 1,
            updatedAt: now,
        });
        return updated;
    });
}
export async function changeRoomShape(input: {
    chapterId: string;
    expectedRevision: number;
    width: number;
    height: number;
    floors: number;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    if (!validRoomSize(input.width, input.height) ||
        !Number.isInteger(input.floors) ||
        input.floors < 1 ||
        input.floors > 3)
        throw new RuleError(t("房屋宽度和进深须为 6～30 米（每次 0.5 米），楼层为 1～3 层。"));
    return database.transaction("rw", database.meta, database.rooms, database.items, async () => {
        const meta = await database.meta.get("singleton");
        const room = await database.rooms
            .where("chapterId")
            .equals(input.chapterId)
            .first();
        if (!meta ||
            !room ||
            meta.currentChapterId !== input.chapterId ||
            room.datasetId !== meta.activeDatasetId)
            throw new RuleError(t("当前房间已改变，请重新打开。"));
        if (room.revision !== input.expectedRevision)
            throw new RuleError(t("房间已在其他页面修改，请重新打开后再保存。"));
        const items = await database.items
            .where("chapterId")
            .equals(input.chapterId)
            .toArray();
        const placements = items.map((item) => ({
            itemId: item.id,
            state: item.state,
            x: item.x,
            y: item.y,
            floorLevel: item.floorLevel,
            rotation: item.rotation,
        }));
        // Closing every upper floor removes its connecting staircase. Validate all
        // remaining content before persisting, so a failed closure loses nothing.
        const stairs = input.floors === 1 && (room.floors ?? 1) > 1 ? undefined : room.stairs;
        try {
            validatePlacements({
                ...room,
                width: input.width,
                height: input.height,
                floors: input.floors,
                stairs,
            }, items, placements);
        }
        catch (cause) {
            throw new RuleError(t("现有家具无法放进所选房间：{p0}", { p0: cause instanceof Error ? cause.message : t("请先调整布置。") }));
        }
        const now = new Date().toISOString();
        const updated = {
            ...room,
            width: input.width,
            height: input.height,
            floors: input.floors,
            stairs,
            stations: getStations({ ...room, width: input.width, height: input.height, floors: input.floors, stairs }, items),
            revision: room.revision + 1,
            completedAt: undefined,
            updatedAt: now,
        };
        await database.rooms.put(updated);
        await database.meta.put({
            ...meta,
            revision: meta.revision + 1,
            updatedAt: now,
        });
        return updated;
    });
}
export function inheritanceLimit(itemCount: number): number {
    if (!Number.isSafeInteger(itemCount) || itemCount < 0)
        throw new RuleError(t("物品件数无效。"));
    return Math.floor(itemCount * 0.1);
}
export async function verifyLedger(database: LifeDB = db) {
    const meta = await database.meta.get("singleton");
    if (!meta)
        throw new RuleError(t("本地记录尚未初始化。"));
    const wallet = await database.wallets.get(meta.activeDatasetId);
    const entries = await database.ledger
        .where("datasetId")
        .equals(meta.activeDatasetId)
        .toArray();
    if (!wallet)
        throw new RuleError(t("积分记录不完整。"));
    const growth = entries
        .filter((entry) => entry.type === "reward" || entry.type === "reward_adjustment")
        .reduce((sum, entry) => sum + entry.amount, 0);
    const spendable = entries.reduce((sum, entry) => sum + entry.amount, 0);
    return {
        valid: wallet.lifetimeGrowth === growth && wallet.spendable === spendable,
        growth,
        spendable,
    };
}
