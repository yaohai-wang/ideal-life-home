import { t, translateError } from '../i18n';
import { useEffect } from 'react';
import { db, type AiOperationRecord, type LifeDB } from '../storage/db';
import { updateAiOperation } from '../domain/ai-operations';
import { migrateLegacyDrafts } from '../domain/drafts';
import { saveReceivedFutureOperation } from '../domain/future';
import { acknowledgeOperation, ApiRequestError, getOperation, submitOperation, type ServerOperation } from './client';
const inFlight = new Map<string, Promise<void>>();
const acknowledged = new Set<string>();
const acknowledging = new Set<string>();
const ackAfter = new Map<string, number>();
const checkAfter = new Map<string, number>();
let mounts = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let ticking = false;
const scopeKey = (database: LifeDB, id: string) => `${database.name}\u0000${id}`;
async function scopedOperation(database: LifeDB, id: string) {
    if (database !== db) return undefined;
    const [meta, operation] = await Promise.all([database.meta.get('singleton'), database.aiOperations.get(id)]);
    return database === db && meta && operation && operation.datasetId === meta.activeDatasetId && operation.chapterId === meta.currentChapterId && !['saved', 'abandoned', 'failed'].includes(operation.status) ? operation : undefined;
}
async function acceptResponse(database: LifeDB, id: string, response: ServerOperation<unknown>) {
    const operation = await scopedOperation(database, id);
    if (!operation || database !== db)
        return;
    if (response.id !== (operation.recoveryId ?? id) || response.kind !== operation.kind)
        throw new Error(t("任务返回的身份不匹配。"));
    if (response.status === 'failed') {
        await updateAiOperation(id, 'failed', { error: translateError(response.error || "这次处理未完成。") }, database);
        return;
    }
    if (response.status === 'unknown') {
        await updateAiOperation(id, 'unknown', { error: response.error ? translateError(response.error) : undefined }, database);
        return;
    }
    if (response.status === 'completed') {
        if (response.result === undefined)
            throw new Error(t("服务端没有可恢复的结果，草稿仍保留。"));
        await updateAiOperation(id, 'received', { result: remapRecoveredResult(response.result, operation.referenceMap), error: undefined }, database);
        if (operation.kind === 'future' && database === db)
            await saveReceivedFutureOperation(id, database);
        return;
    }
    if (operation.status !== 'received')
        await updateAiOperation(id, 'running', {}, database);
}
async function markUnknown(database: LifeDB, id: string, cause: unknown, submitting: boolean) {
    const operation = await scopedOperation(database, id);
    if (!operation || database !== db || operation.status === 'received')
        return;
    const rejected = submitting && cause instanceof ApiRequestError && [400, 401, 403, 409, 413, 422, 429, 503].includes(cause.status);
    await updateAiOperation(id, rejected ? 'failed' : 'unknown', { error: cause instanceof Error ? translateError(cause.message) : t("连接中断，原请求状态尚未确认。") }, database);
}
function once(database: LifeDB, id: string, work: () => Promise<void>) {
    const key = scopeKey(database, id);
    const existing = inFlight.get(key);
    if (existing)
        return existing;
    const promise = work().finally(() => { inFlight.delete(key); checkAfter.set(key, Date.now() + 3000); });
    inFlight.set(key, promise);
    return promise;
}
/** One POST per explicit submission. Navigation never owns this promise. */
export function startAiTask(id: string, path: string, payload: unknown) {
    const database = db;
    return once(database, id, async () => {
        const operation = await scopedOperation(database, id);
        if (!operation || database !== db)
            return;
        // Restored or previously submitted work is query-only, even if called twice.
        if (operation.recoveryId || operation.status !== 'pending') {
            if (operation.status !== 'received')
                await acceptResponse(database, id, await getOperation(operation.recoveryId ?? id));
            else if (operation.kind === 'future')
                await saveReceivedFutureOperation(id, database);
            return;
        }
        await updateAiOperation(id, 'running', {}, database);
        try {
            if (database !== db) return;
            await acceptResponse(database, id, await submitOperation(path, payload));
        }
        catch (cause) {
            await markUnknown(database, id, cause, true);
            throw cause;
        }
    });
}
/** Recovery queries the original id, or saves an already received image. */
export function recoverAiTask(id: string, database: LifeDB = db) {
    return once(database, id, async () => {
        const operation = await scopedOperation(database, id);
        if (!operation || database !== db)
            return;
        if (operation.status === 'received') {
            if (operation.kind === 'future')
                await saveReceivedFutureOperation(id, database);
            return;
        }
        try {
            await acceptResponse(database, id, await getOperation(operation.recoveryId ?? id));
        }
        catch (cause) {
            await markUnknown(database, id, cause, false);
            throw cause;
        }
    });
}
async function tick() {
    if (ticking)
        return;
    ticking = true;
    const database = db;
    try {
        const meta = await database.meta.get('singleton');
        if (!meta || database !== db)
            return;
        const operations = await database.aiOperations.where('datasetId').equals(meta.activeDatasetId).toArray();
        for (const operation of operations) {
            if (database !== db) return;
            const key = scopeKey(database, operation.id);
            if (['saved', 'abandoned'].includes(operation.status) && !acknowledged.has(key) && !acknowledging.has(key) && (ackAfter.get(key) ?? 0) <= Date.now()) {
                acknowledging.add(key);
                void acknowledgeOperation(operation.recoveryId ?? operation.id, operation.status === 'abandoned').then((ok) => {
                    if (ok)
                        acknowledged.add(key);
                    else
                        ackAfter.set(key, Date.now() + 15000);
                }).finally(() => acknowledging.delete(key));
            }
            if (operation.chapterId !== meta.currentChapterId)
                continue;
            if (!['pending', 'running', 'unknown', 'received'].includes(operation.status))
                continue;
            if (operation.status === 'received' && operation.kind !== 'future')
                continue;
            if (Date.now() - Date.parse(operation.createdAt) < 1800 || (checkAfter.get(key) ?? 0) > Date.now())
                continue;
            void recoverAiTask(operation.id, database).catch(() => { checkAfter.set(key, Date.now() + 15000); });
        }
    }
    finally {
        ticking = false;
    }
}
export function remapRecoveredResult(value: unknown, references?: Record<string, string>, key = ''): unknown {
    if (!references)
        return value;
    const isReference = key !== 'sourceId' && (key === 'id' || /Ids?$/.test(key));
    if (typeof value === 'string')
        return isReference ? references[value] ?? value : value;
    if (Array.isArray(value))
        return value.map((entry) => remapRecoveredResult(entry, references, key));
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, remapRecoveredResult(entry, references, name)]));
    return value;
}
export function useAiTaskCoordinator() {
    useEffect(() => {
        mounts++;
        const database = db;
        void database.meta.get('singleton').then((meta) => { if (meta && database === db) return migrateLegacyDrafts(meta.activeDatasetId, database); }).catch(() => undefined);
        if (!timer)
            timer = setInterval(() => { void tick().catch(() => undefined); }, 2000);
        void tick().catch(() => undefined);
        return () => { mounts--; if (!mounts && timer) {
            clearInterval(timer);
            timer = undefined;
        } };
    }, []);
}
export function operationLabel(operation: AiOperationRecord) {
    const subject = ({ life: t("愿景"), daily: t("手记"), 'daily-correction': t("行动更正"), future: t("未来图片"), goal: t("目标"), room: t("房间") })[operation.kind];
    return t("{p0} · {p1}", { p0: subject, p1: operation.status === 'received' ? operation.kind === 'future' ? t("等待保存") : t("待确认") : operation.status === 'unknown' ? t("待查询") : t("处理中") });
}
