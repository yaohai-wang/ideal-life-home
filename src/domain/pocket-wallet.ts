import { t } from '../i18n';
import { db, type LifeDB, type PocketEntryRecord, type PocketGoalRecord } from "../storage/db";
import { RuleError } from "./actions";
export type PocketEntryType = "income" | "expense";
export const pocketCategories: Record<PocketEntryType, string[]> = {
    expense: ["餐饮", "交通", "购物", "居住", "学习", "健康", "娱乐", "其他支出"],
    income: ["工资", "兼职", "礼物", "退款", "期初余额", "其他收入"],
};
export const MAX_MONEY_CENTS = 9999999999;
/** Parse decimal text without storing floating point currency. */
export function moneyToCents(text: string, allowZero = false): number {
    const value = text.trim();
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value))
        throw new RuleError(t("金额请填写数字，最多保留两位小数。"));
    const [whole, decimal = ""] = value.split(".");
    const cents = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
    if (!Number.isSafeInteger(cents) || cents < (allowZero ? 0 : 1) || cents > MAX_MONEY_CENTS)
        throw new RuleError(allowZero ? t("金额需要在 0 到 99,999,999.99 元之间。") : t("金额需要大于 0，且不超过 99,999,999.99 元。"));
    return cents;
}
export function validPocketDate(date: unknown): date is string {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))
        return false;
    const parsed = new Date(`${date}T12:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
export function validPocketEntry(entry: PocketEntryRecord): boolean {
    return Boolean(entry && ["income", "expense"].includes(entry.type) &&
        Number.isSafeInteger(entry.amountCents) && entry.amountCents > 0 && entry.amountCents <= MAX_MONEY_CENTS &&
        entry.currency === "CNY" && typeof entry.category === "string" &&
        pocketCategories[entry.type]?.includes(entry.category) &&
        typeof entry.note === "string" && entry.note.length <= 160 &&
        typeof entry.operationId === "string" && entry.operationId.trim().length > 0 &&
        validPocketDate(entry.date) && typeof entry.createdAt === "string" && Number.isFinite(Date.parse(entry.createdAt)));
}
export function validPocketGoal(goal: PocketGoalRecord): boolean {
    return Boolean(goal && typeof goal.title === "string" && goal.title.trim().length > 0 && goal.title.length <= 60 &&
        goal.currency === "CNY" && Number.isSafeInteger(goal.targetCents) && goal.targetCents > 0 && goal.targetCents <= MAX_MONEY_CENTS &&
        Number.isSafeInteger(goal.savedCents) && goal.savedCents >= 0 && goal.savedCents <= MAX_MONEY_CENTS &&
        typeof goal.updatedAt === "string" && Number.isFinite(Date.parse(goal.updatedAt)));
}
export async function addPocketEntry(input: {
    datasetId: string;
    type: PocketEntryType;
    amount: string;
    category: string;
    note: string;
    date: string;
    operationId: string;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    const amountCents = moneyToCents(input.amount);
    const entry: PocketEntryRecord = {
        id: crypto.randomUUID(), datasetId: input.datasetId, operationId: input.operationId,
        type: input.type, amountCents, currency: "CNY", category: input.category,
        note: input.note.trim(), date: input.date, createdAt: new Date().toISOString(),
    };
    if (!validPocketEntry(entry))
        throw new RuleError(t("请检查收支类型、分类、日期和备注（最多 160 字）。"));
    return database.transaction("rw", database.meta, database.pocketEntries, async () => {
        const meta = await database.meta.get("singleton");
        if (!meta || meta.activeDatasetId !== input.datasetId)
            throw new RuleError(t("钱包已切换，请重新打开零钱包。"));
        const existing = await database.pocketEntries.where("operationId").equals(input.operationId).first();
        if (existing) {
            if (existing.datasetId !== input.datasetId || existing.type !== input.type || existing.amountCents !== amountCents ||
                existing.category !== input.category || existing.note !== entry.note || existing.date !== input.date)
                throw new RuleError(t("操作标识已用于另一笔账目。"));
            return { entry: existing, alreadyAdded: true };
        }
        const entries = await database.pocketEntries.where("datasetId").equals(input.datasetId).toArray();
        const total = entries.reduce((sum, row) => sum + row.amountCents, amountCents);
        if (!Number.isSafeInteger(total))
            throw new RuleError(t("账本累计金额超出范围。"));
        await database.pocketEntries.add(entry);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: entry.createdAt });
        return { entry, alreadyAdded: false };
    });
}
export async function removePocketEntry(input: {
    datasetId: string;
    entryId: string;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    return database.transaction("rw", database.meta, database.pocketEntries, async () => {
        const meta = await database.meta.get("singleton");
        if (!meta || meta.activeDatasetId !== input.datasetId)
            throw new RuleError(t("钱包已切换，请重新打开零钱包。"));
        const entry = await database.pocketEntries.get(input.entryId);
        if (!entry)
            return;
        if (entry.datasetId !== input.datasetId)
            throw new RuleError(t("这笔账目不属于当前钱包。"));
        await database.pocketEntries.delete(input.entryId);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
    });
}
/** Update a single real-money record; game points are deliberately outside this transaction. */
export async function updatePocketEntry(input: {
    datasetId: string;
    entryId: string;
    type: PocketEntryType;
    amount: string;
    category: string;
    note: string;
    date: string;
    expectedUpdatedAt: string;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    return database.transaction('rw', database.meta, database.pocketEntries, async () => {
        const meta = await database.meta.get('singleton');
        if (!meta || meta.activeDatasetId !== input.datasetId)
            throw new RuleError(t("钱包已切换，请重新打开。"));
        const original = await database.pocketEntries.get(input.entryId);
        if (!original || original.datasetId !== input.datasetId)
            throw new RuleError(t("这笔账目已不存在。"));
        if ((original.updatedAt ?? original.createdAt) !== input.expectedUpdatedAt)
            throw new RuleError(t("这笔账目已在别处修改，请返回列表重新打开。"));
        const updatedAt = new Date(Math.max(Date.now(), Date.parse(input.expectedUpdatedAt) + 1)).toISOString();
        const entry: PocketEntryRecord = { ...original, type: input.type, amountCents: moneyToCents(input.amount), category: input.category, note: input.note.trim(), date: input.date, updatedAt };
        if (!validPocketEntry(entry))
            throw new RuleError(t("请检查收支类型、分类、日期和备注。"));
        const all = await database.pocketEntries.where('datasetId').equals(input.datasetId).toArray();
        if (!Number.isSafeInteger(all.reduce((sum, row) => sum + (row.id === entry.id ? entry.amountCents : row.amountCents), 0)))
            throw new RuleError(t("账本累计金额超出范围。"));
        await database.pocketEntries.put(entry);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt });
        return entry;
    });
}
export async function savePocketGoal(input: {
    datasetId: string;
    title: string;
    target: string;
    saved: string;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    const goal: PocketGoalRecord = {
        id: input.datasetId, datasetId: input.datasetId, title: input.title.trim(), currency: "CNY",
        targetCents: moneyToCents(input.target), savedCents: moneyToCents(input.saved, true), updatedAt: new Date().toISOString(),
    };
    if (!validPocketGoal(goal))
        throw new RuleError(t("请填写 1 到 60 字的存钱愿望和有效金额。"));
    return database.transaction("rw", database.meta, database.pocketGoals, async () => {
        const meta = await database.meta.get("singleton");
        if (!meta || meta.activeDatasetId !== input.datasetId)
            throw new RuleError(t("钱包已切换，请重新打开零钱包。"));
        await database.pocketGoals.put(goal);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: goal.updatedAt });
        return goal;
    });
}
export function summarizePocket(entries: PocketEntryRecord[]) {
    const income = entries.filter((entry) => entry.type === "income").reduce((sum, entry) => sum + entry.amountCents, 0);
    const expense = entries.filter((entry) => entry.type === "expense").reduce((sum, entry) => sum + entry.amountCents, 0);
    return { income, expense, balance: income - expense };
}
