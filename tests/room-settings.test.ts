import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LifeDB, ensureInitialized } from "../src/storage/db";
import { floorName, saveRoomSettings } from "../src/domain/room-settings";
import { saveRoomLayout } from "../src/domain/actions";

let database: LifeDB;
beforeEach(async () => {
  database = new LifeDB(`floor-settings-${crypto.randomUUID()}`);
  await ensureInitialized(database);
});
afterEach(async () => { await database.delete(); });

it("楼层规划与名字一起保存，旧房间拥有默认名称", async () => {
  const meta = (await database.meta.get("singleton"))!;
  expect(floorName({}, 1)).toBe("日常小屋");
  const updated = await saveRoomSettings({ database, chapterId: meta.currentChapterId, expectedRevision: 0, width: 12, height: 10, floors: 3, floorNames: ["  我的小家 ", "画室", "阅读阁楼"] });
  expect(updated).toMatchObject({ floors: 3, floorNames: ["我的小家", "画室", "阅读阁楼"], revision: 1 });
  expect((await database.items.toArray())).toHaveLength(0);
});

it("不会因改名字和缩小楼层而丢失已布置家具，失败整体回滚", async () => {
  const meta = (await database.meta.get("singleton"))!;
  const input = { database, chapterId: meta.currentChapterId, width: 12, height: 10, floors: 3, floorNames: ["一层", "二层", "三层"] };
  await saveRoomSettings({ ...input, expectedRevision: 0 });
  const id = crypto.randomUUID();
  await database.items.add({ id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, catalogId: "fern", state: "inventory", purchaseOperationId: crypto.randomUUID(), acquiredAt: new Date().toISOString() });
  await saveRoomLayout({ database, chapterId: meta.currentChapterId, expectedRevision: 1, placements: [{ itemId: id, state: "placed", x: 2, y: 2, floorLevel: 3 }] });
  await expect(saveRoomSettings({ ...input, expectedRevision: 2, floors: 1, floorNames: ["新名字"] })).rejects.toThrow("现有家具无法放进所选房间");
  expect(await database.rooms.where("chapterId").equals(meta.currentChapterId).first()).toMatchObject({ floors: 3, floorNames: input.floorNames, revision: 2 });
  await expect(saveRoomSettings({ ...input, expectedRevision: 1 })).rejects.toThrow("其他页面修改");
});
