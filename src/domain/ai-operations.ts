import { t } from '../i18n';
import { db, type AiOperationRecord, type LifeDB } from '../storage/db';
import { RuleError } from './actions';
export async function beginAiOperation(input: {
    id: string;
    kind: AiOperationRecord['kind'];
    inputSnapshot: unknown;
    datasetId?: string;
    chapterId?: string;
    draftId?: string;
    draftRevision?: number;
    draftSessionId?: string;
    targetRecordId?: string;
    targetChapterId?: string;
    targetRevision?: number;
}, database: LifeDB = db) {
    return database.transaction('rw', [database.meta, database.aiOperations], async () => {
        const meta = await database.meta.get('singleton');
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        if ((input.datasetId && input.datasetId !== meta.activeDatasetId) || (input.chapterId && input.chapterId !== meta.currentChapterId))
            throw new RuleError(t("当前章节已改变，未提交这次请求。"));
        const previous = await database.aiOperations.get(input.id);
        if (previous) {
            if (previous.datasetId !== meta.activeDatasetId || previous.chapterId !== meta.currentChapterId || previous.kind !== input.kind)
                throw new RuleError(t("该操作编号属于另一份请求。"));
            return previous;
        }
        const now = new Date().toISOString();
        const operation: AiOperationRecord = { id: input.id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, kind: input.kind, status: 'pending', inputSnapshot: input.inputSnapshot, createdAt: now, updatedAt: now,
            draftId: input.draftId, draftRevision: input.draftRevision, draftSessionId: input.draftSessionId,
            targetRecordId: input.targetRecordId, targetChapterId: input.targetChapterId, targetRevision: input.targetRevision };
        await database.aiOperations.add(operation);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return operation;
    });
}
export async function updateAiOperation(id: string, status: AiOperationRecord['status'], data: {
    result?: unknown;
    error?: string;
    providerResponseId?: string;
} = {}, database: LifeDB = db) {
    return database.transaction('rw', database.meta, database.aiOperations, async () => {
        const meta = await database.meta.get('singleton');
        const operation = await database.aiOperations.get(id);
        if (!meta || !operation || operation.datasetId !== meta.activeDatasetId || operation.chapterId !== meta.currentChapterId)
            throw new RuleError(t("这次 AI 操作已不属于当前章节。"));
        // Terminal operations cannot be resurrected by an older network response.
        if (operation.status === 'saved' || operation.status === 'abandoned')
            return operation;
        if (operation.status === status && Object.keys(data).length === 0)
            return operation;
        const allowed: Record<AiOperationRecord['status'], AiOperationRecord['status'][]> = {
            pending: ['pending', 'running', 'received', 'unknown', 'failed', 'abandoned'],
            running: ['running', 'received', 'unknown', 'failed', 'abandoned'],
            unknown: ['unknown', 'running', 'received', 'failed', 'abandoned'],
            received: ['received', 'saved', 'failed', 'abandoned'],
            failed: ['failed', 'abandoned'], saved: [], abandoned: [],
        };
        if (!allowed[operation.status].includes(status))
            throw new RuleError(t("任务状态已经改变，请读取现有结果。"));
        const next: AiOperationRecord = { ...operation, ...data, status, updatedAt: new Date().toISOString() };
        if (['abandoned', 'failed'].includes(status) && ['daily', 'daily-correction'].includes(operation.kind)) {
            const input = operation.inputSnapshot as {
                day?: string;
                targetRecordId?: string;
                targetChapterId?: string;
            };
            next.inputSnapshot = { day: input.day, targetRecordId: input.targetRecordId, targetChapterId: input.targetChapterId };
            next.result = undefined;
        }
        await database.aiOperations.put(next);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: next.updatedAt });
        return next;
    });
}
