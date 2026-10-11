import { t } from '../i18n';
import { db, type LifeDB, type RoomRecord } from "../storage/db";
import { changeRoomShape, RuleError } from "./actions";
import { validRoomSize } from "../room/house-layout";
export const defaultFloorNames = ["日常小屋", "自由工作室", "梦想阁楼"];
export function floorName(room: Pick<RoomRecord, "floorNames">, floor: number) {
    return room.floorNames?.[floor - 1] || t(defaultFloorNames[floor - 1] ?? "") || t("{p0} 层", { p0: floor });
}
export async function saveRoomSettings(input: {
    chapterId: string;
    expectedRevision: number;
    width: number;
    height: number;
    floors: number;
    floorNames: string[];
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    if (!validRoomSize(input.width, input.height) || !Number.isInteger(input.floors) || input.floors < 1 || input.floors > 3)
        throw new RuleError(t("房屋宽度和进深须为 6～30 米（每次 0.5 米），楼层为 1～3 层。"));
    if (!Array.isArray(input.floorNames))
        throw new RuleError(t("楼层名字格式无效。"));
    const names = Array.from({ length: input.floors }, (_, index) => (input.floorNames[index] || defaultFloorNames[index] || "").trim());
    if (names.some((name) => !name || name.length > 20))
        throw new RuleError(t("每层的名字请填写 1～20 个字。"));
    return database.transaction("rw", database.meta, database.rooms, database.items, async () => {
        const room = await changeRoomShape({ ...input, database });
        const updated = { ...room, floorNames: names };
        await database.rooms.put(updated);
        return updated;
    });
}
