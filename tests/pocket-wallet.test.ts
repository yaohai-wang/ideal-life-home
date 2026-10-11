import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LifeDB, ensureInitialized } from "../src/storage/db";
import { addPocketEntry, moneyToCents, removePocketEntry, savePocketGoal, summarizePocket } from "../src/domain/pocket-wallet";
import { exportBackup, inspectBackup, restoreBackup, validateBackupData } from "../src/domain/backup";
import { startNewChapter } from "../src/domain/chapters";
import { verifyLedger } from "../src/domain/actions";

let database: LifeDB;
let datasetId: string;
beforeEach(async () => {
  database = new LifeDB(`pocket-${crypto.randomUUID()}`);
  datasetId = (await ensureInitialized(database)).activeDatasetId;
});
afterEach(async () => { await database.delete(); });
const entry = (amount = "100.10", operationId: string = crypto.randomUUID()) => ({ database, datasetId, type: "income" as const, category: "兼职", note: "周末兼职", amount, date: "2026-10-07", operationId });

describe("真实零钱包", () => {
  it("已有 v1 数据库升级 v2 不改变原章节、房间、家具和积分", async () => {
    const name = database.name;
    await database.delete();
    const old = new Dexie(name);
    old.version(1).stores({
      meta: "id", datasets: "id", chapters: "id,datasetId,[datasetId+status]", profiles: "id,datasetId,chapterId",
      goals: "id,datasetId,chapterId,sourceId", tasks: "id,datasetId,chapterId,goalId,sourceId",
      completions: "id,datasetId,chapterId,&dedupeKey,taskId,sourceId", ledger: "id,datasetId,chapterId,&operationId",
      wallets: "id,datasetId", items: "id,datasetId,chapterId,catalogId,state", rooms: "id,datasetId,&chapterId",
      snapshots: "id,datasetId,chapterId", images: "id,datasetId,kind", futures: "id,datasetId,chapterId,snapshotId",
      aiOperations: "id,datasetId,chapterId,kind", drafts: "id,datasetId,kind", transitions: "id,datasetId,fromChapterId,toChapterId",
    });
    const chapterId = "my-original-chapter";
    const now = new Date().toISOString();
    const room = { id: "my-original-room", datasetId, chapterId, width: 12, height: 10, floors: 2, revision: 7, updatedAt: now };
    const furniture = { id: "my-original-bed", datasetId, chapterId, catalogId: "bed", purchaseOperationId: "buy-bed", state: "placed", x: 3, y: 2, floorLevel: 2, acquiredAt: now };
    await old.table("meta").add({ id: "singleton", activeDatasetId: datasetId, currentChapterId: chapterId, onboardingStep: 0, onboardingDone: true, revision: 9, updatedAt: now });
    await old.table("datasets").add({ id: datasetId, createdAt: now, schemaVersion: 1 });
    await old.table("chapters").add({ id: chapterId, datasetId, title: "我的生活", startedAt: now, status: "current" });
    await old.table("wallets").add({ id: datasetId, datasetId, lifetimeGrowth: 0, spendable: 200, revision: 2 });
    await old.table("ledger").bulkAdd([
      { id: "starter", datasetId, chapterId, operationId: "starter", type: "starter", amount: 300, referenceId: datasetId, createdAt: now },
      { id: "buy", datasetId, chapterId, operationId: "buy-bed", type: "purchase", amount: -100, referenceId: furniture.id, createdAt: now },
    ]);
    await old.table("rooms").add(room);
    await old.table("items").add(furniture);
    old.close();
    database = new LifeDB(name);
    const meta = await ensureInitialized(database);
    expect(meta).toMatchObject({ currentChapterId: chapterId, revision: 9, onboardingDone: true });
    expect(await database.rooms.get(room.id)).toMatchObject(room);
    expect((await database.rooms.get(room.id))?.regions).toHaveLength(2);
    expect(await database.items.get(furniture.id)).toMatchObject(furniture);
    expect(await verifyLedger(database)).toEqual({ valid: true, growth: 0, spendable: 200 });
    expect(await database.pocketEntries.count()).toBe(0);
    expect(await database.pocketGoals.count()).toBe(0);
    await addPocketEntry(entry("12.34"));
    expect(await database.pocketEntries.count()).toBe(1);
    expect(await verifyLedger(database)).toEqual({ valid: true, growth: 0, spendable: 200 });
  });

  it("金额按整数分保存，小数计算精确，拒绝无效金额和日历日期", async () => {
    expect(moneyToCents("0.10") + moneyToCents("0.20")).toBe(30);
    expect(moneyToCents("99999999.99")).toBe(9_999_999_999);
    expect(moneyToCents("0", true)).toBe(0);
    for (const value of ["0", "-1", "1.001", "1e4", "Infinity", "100000000", ""]) expect(() => moneyToCents(value)).toThrow();
    await expect(addPocketEntry({ ...entry(), date: "2026-02-30" })).rejects.toThrow("日期");
    await expect(addPocketEntry({ ...entry(), category: "餐饮" })).rejects.toThrow("分类");
    expect(await database.pocketEntries.count()).toBe(0);
  });

  it("并发重复提交只记一笔，真实收支与成长积分完全隔离", async () => {
    const input = entry("100.10", "same-entry");
    const results = await Promise.all([addPocketEntry(input), addPocketEntry(input)]);
    expect(results.map((result) => result.alreadyAdded).sort()).toEqual([false, true]);
    await addPocketEntry({ ...entry("20.20"), type: "expense", category: "餐饮" });
    expect(await database.pocketEntries.count()).toBe(2);
    expect(summarizePocket(await database.pocketEntries.toArray())).toEqual({ income: 10010, expense: 2020, balance: 7990 });
    expect(await verifyLedger(database)).toEqual({ valid: true, growth: 0, spendable: 0 });
    await expect(addPocketEntry({ ...input, amount: "200" })).rejects.toThrow("另一笔");
  });

  it("交易写入失败整体回滚，陈旧的数据集不能写入钱包", async () => {
    const before = (await database.meta.get("singleton"))!;
    database.meta.hook("updating", () => { throw new Error("模拟写入失败"); });
    await expect(addPocketEntry(entry())).rejects.toThrow("模拟写入失败");
    expect(await database.pocketEntries.count()).toBe(0);
    expect((await database.meta.get("singleton"))!.revision).toBe(before.revision);
    await expect(addPocketEntry({ ...entry(), datasetId: "other-dataset" })).rejects.toThrow("钱包已切换");
  });

  it("记错了可移除一笔，重复移除安全，余额从现有记录重新计算", async () => {
    const { entry: saved } = await addPocketEntry(entry());
    await removePocketEntry({ datasetId, entryId: saved.id, database });
    await removePocketEntry({ datasetId, entryId: saved.id, database });
    expect(summarizePocket(await database.pocketEntries.toArray()).balance).toBe(0);
    expect(await verifyLedger(database)).toMatchObject({ valid: true });
  });

  it("手动存钱进度不重复记收入，切章和重开仍保留现实钱包", async () => {
    await addPocketEntry(entry());
    await savePocketGoal({ database, datasetId, title: "旅行", target: "5000", saved: "800.50" });
    expect(summarizePocket(await database.pocketEntries.toArray()).balance).toBe(10010);
    const meta = (await database.meta.get("singleton"))!;
    await startNewChapter({ database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 0, operationId: "new-chapter", selectedItemIds: [], selectedGoalIds: [], title: "第二章", directions: [], description: "", roomImage: new Blob([new Uint8Array(300)], { type: "image/png" }) });
    const name = database.name;
    database.close();
    database = new LifeDB(name);
    expect(await database.pocketGoals.get(datasetId)).toMatchObject({ title: "旅行", targetCents: 500000, savedCents: 80050 });
    expect(await database.pocketEntries.where("datasetId").equals(datasetId).count()).toBe(1);
    expect(await verifyLedger(database)).toEqual({ valid: true, growth: 0, spendable: 0 });
  });

  it("真实零钱收支和愿望随备份恢复，重新映射数据集且清理旧记录", async () => {
    const { entry: original } = await addPocketEntry(entry());
    await savePocketGoal({ database, datasetId, title: "旅行", target: "5000", saved: "800.50" });
    const preview = await inspectBackup((await exportBackup(database)).blob);
    expect(preview.data.pocketEntries).toHaveLength(1);
    const revision = (await database.meta.get("singleton"))!.revision;
    await restoreBackup(preview, revision, database);
    const newDatasetId = (await database.meta.get("singleton"))!.activeDatasetId;
    expect(newDatasetId).not.toBe(datasetId);
    const restored = (await database.pocketEntries.toArray())[0];
    expect(restored).toMatchObject({ datasetId: newDatasetId, amountCents: 10010, type: "income", note: "周末兼职" });
    expect(restored.operationId).not.toBe(original.operationId);
    expect(await database.pocketGoals.get(newDatasetId)).toMatchObject({ id: newDatasetId, savedCents: 80050 });
    expect(await database.pocketEntries.where("datasetId").equals(datasetId).count()).toBe(0);
    expect(await database.pocketGoals.where("datasetId").equals(datasetId).count()).toBe(0);
    expect(await verifyLedger(database)).toMatchObject({ valid: true });
  });

  it("旧版无零钱包备份仍可恢复，备份中分值无效时拒绝导入", async () => {
    const preview = await inspectBackup((await exportBackup(database)).blob);
    delete preview.data.pocketEntries;
    delete preview.data.pocketGoals;
    expect(() => validateBackupData(preview.data, [])).not.toThrow();
    const revision = (await database.meta.get("singleton"))!.revision;
    await restoreBackup(preview, revision, database);
    datasetId = (await database.meta.get("singleton"))!.activeDatasetId;
    expect(await database.pocketEntries.count()).toBe(0);
    await addPocketEntry(entry());
    const invalid = await inspectBackup((await exportBackup(database)).blob);
    invalid.data.pocketEntries![0].amountCents = 1.23;
    expect(() => validateBackupData(invalid.data, [])).toThrow("零钱包账目");
  });

  it("恢复零钱包中途失败不会切换数据集或丢失原账本", async () => {
    await addPocketEntry(entry());
    const preview = await inspectBackup((await exportBackup(database)).blob);
    const revision = (await database.meta.get("singleton"))!.revision;
    await expect(restoreBackup(preview, revision, database, { onStagedTable(name) { if (name === "pocketEntries") throw new Error("模拟零钱包恢复失败"); } })).rejects.toThrow("模拟零钱包恢复失败");
    expect((await database.meta.get("singleton"))!.activeDatasetId).toBe(datasetId);
    expect(await database.pocketEntries.count()).toBe(1);
    expect(await database.datasets.count()).toBe(1);
  });
});
