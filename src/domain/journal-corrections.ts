import { t } from '../i18n';
import { db, type CompletionRecord, type LifeDB } from '../storage/db';
import { RuleError } from './actions';
import { beginAiOperation, updateAiOperation } from './ai-operations';
import { actionPoints, DAILY_POINT_CAP, WELLBEING_POINT_CAP, type EvaluatedAction } from './economy';
import { dailyActionKey, wellbeingCategory } from './life-journal';
import { validateDailyActions } from './life-schemas';
import { readJournalEntry } from './journal-history';
export interface CorrectionInput {
    mode: 'edit' | 'delete';
    description: string;
    day: string;
    goal: {
        id: string;
        title: string;
        direction: string;
        importance: number;
    } | null;
    targetRecordId: string;
    targetChapterId: string;
    targetRevision: number;
}
export async function beginJournalCorrection(input: {
    id: string;
    datasetId: string;
    chapterId: string;
    entryId: string;
    description?: string;
    mode: 'edit' | 'delete';
}, database: LifeDB = db) {
    const entry = await readJournalEntry(input.entryId, input.datasetId, database);
    const description = input.mode === 'delete' ? entry.description : input.description?.trim() ?? '';
    if (!description || description.length > 160)
        throw new RuleError(t("行动描述需为 1–160 字。"));
    const snapshot: CorrectionInput = { mode: input.mode, description, day: entry.localDate, goal: entry.goalSnapshot,
        targetRecordId: entry.id, targetChapterId: entry.chapterId, targetRevision: entry.revision };
    const operation = await beginAiOperation({ id: input.id, kind: 'daily-correction', inputSnapshot: snapshot, datasetId: input.datasetId, chapterId: input.chapterId,
        targetRecordId: entry.id, targetChapterId: entry.chapterId, targetRevision: entry.revision }, database);
    if (input.mode === 'delete')
        return updateAiOperation(operation.id, 'received', { result: { action: null } }, database);
    return operation;
}
const beforeOf = (entry: CompletionRecord, description: string) => ({ description, reward: entry.reward, revision: entry.revision ?? 0, status: entry.status ?? 'active' as const });
export async function previewJournalCorrection(operationId: string, database: LifeDB = db) {
    const operation = await database.aiOperations.get(operationId);
    const meta = await database.meta.get('singleton');
    if (!meta || !operation || operation.kind !== 'daily-correction' || operation.datasetId !== meta.activeDatasetId || operation.chapterId !== meta.currentChapterId || operation.status !== 'received')
        throw new RuleError(t("更正任务已改变，请重新打开记录。"));
    const input = operation.inputSnapshot as CorrectionInput;
    if (operation.targetRecordId !== input.targetRecordId || operation.targetChapterId !== input.targetChapterId || operation.targetRevision !== input.targetRevision)
        throw new RuleError(t("更正目标与原请求不一致，请重新打开记录。"));
    const entry = await readJournalEntry(input.targetRecordId, meta.activeDatasetId, database);
    if (entry.chapterId !== input.targetChapterId || entry.revision !== input.targetRevision || entry.localDate !== input.day || (entry.goalSnapshot?.id ?? null) !== (input.goal?.id ?? null))
        throw new RuleError(t("记录已在另一处更改，请读取最新版本再更正。"));
    const result = operation.result as {
        action: EvaluatedAction | null;
    } | undefined;
    if (!result || !Object.hasOwn(result, 'action'))
        throw new RuleError(t("复评结果不完整。"));
    let action: EvaluatedAction | null = null;
    if (input.mode !== 'delete' && result.action) {
        action = validateDailyActions({ actions: [result.action] }, input.goal ? [input.goal] : [])[0];
        if (action.goalId !== (input.goal?.id ?? null))
            throw new RuleError(t("复评不能改变原目标。"));
        action = { ...action, title: input.description };
    }
    const entries = await database.completions.where('datasetId').equals(meta.activeDatasetId).filter((row) => row.id !== entry.id && row.localDate === entry.localDate && row.status !== 'deleted').toArray();
    const tasks = await database.tasks.where('datasetId').equals(meta.activeDatasetId).toArray();
    const total = entries.reduce((sum, row) => sum + row.reward, 0);
    const wellbeing = entries.reduce((sum, row) => sum + (wellbeingCategory(row.evaluation?.category ?? tasks.find((task) => task.id === row.taskId)?.evaluationCategory) ? row.reward : 0), 0);
    if (action && entries.some((row) => row.dedupeKey === dailyActionKey(meta.activeDatasetId, entry.localDate, action) || ((row.description ?? tasks.find((task) => task.id === row.taskId)?.title) === input.description)))
        throw new RuleError(t("这件事在同一天已有记录，不能重复计分。"));
    const reward = action ? Math.max(0, Math.min(actionPoints(action), DAILY_POINT_CAP - total, wellbeingCategory(action.category) ? WELLBEING_POINT_CAP - wellbeing : DAILY_POINT_CAP)) : 0;
    const wallet = await database.wallets.get(meta.activeDatasetId);
    if (!wallet)
        throw new RuleError(t("积分记录不完整。"));
    const delta = reward - entry.reward;
    return { operationId, input, entry, action, reward, delta, affordable: wallet.spendable + delta >= 0, balance: wallet.spendable,
        token: JSON.stringify([entry.id, entry.revision, entry.reward, wallet.revision, entries.map((row) => [row.id, row.reward, row.revision ?? 0]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))), reward]) };
}
export async function confirmJournalCorrection(input: {
    operationId: string;
    expectedPreviewToken: string;
    draftId?: string;
    draftRevision?: number;
    draftSessionId?: string;
}, database: LifeDB = db) {
    return database.transaction('rw', [database.meta, database.aiOperations, database.completions, database.tasks, database.goals, database.wallets, database.ledger, database.journalCorrections, database.drafts], async () => {
        const previous = await database.journalCorrections.where('operationId').equals(input.operationId).first();
        if (previous)
            return { ...previous, alreadySaved: true };
        const preview = await previewJournalCorrection(input.operationId, database);
        if (preview.token !== input.expectedPreviewToken)
            throw new RuleError(t("积分或记录已更新，请查看新的差额后再确认。"));
        if (!preview.affordable)
            throw new RuleError(t("需要扣回 {p0} 点，当前只有 {p1} 点。原记录和积分均未改变。", { p0: -preview.delta, p1: preview.balance }));
        const meta = (await database.meta.get('singleton'))!;
        const operation = (await database.aiOperations.get(input.operationId))!;
        const wallet = (await database.wallets.get(meta.activeDatasetId))!;
        const now = new Date().toISOString();
        const before = beforeOf(preview.entry, preview.entry.description);
        const after = { description: preview.input.description, reward: preview.reward, status: preview.input.mode === 'delete' ? 'deleted' as const : 'active' as const, revision: before.revision + 1 };
        const next: CompletionRecord = { ...preview.entry, ...after, updatedAt: now,
            evaluation: preview.action ? { category: preview.action.category, importance: preview.action.importance, effort: preview.action.effort, reason: preview.action.reason, ruleVersion: 1 } : { category: 'other', importance: 1, effort: 1, reason: preview.input.mode === 'delete' ? t("记录已删除。") : t("本次描述没有可计分的已完成行动。"), ruleVersion: 1 } };
        await database.completions.put(next);
        const correction = { id: input.operationId, datasetId: meta.activeDatasetId, chapterId: preview.entry.chapterId, completionId: preview.entry.id, operationId: input.operationId, before, after, delta: preview.delta, createdAt: now };
        await database.journalCorrections.add(correction);
        await database.ledger.add({ id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: preview.entry.chapterId, operationId: input.operationId, type: 'reward_adjustment', amount: preview.delta, referenceId: preview.entry.id, createdAt: now });
        await database.wallets.put({ ...wallet, spendable: wallet.spendable + preview.delta, lifetimeGrowth: wallet.lifetimeGrowth + preview.delta, revision: wallet.revision + 1 });
        await database.aiOperations.put({ ...operation, status: 'saved', inputSnapshot: { targetRecordId: preview.entry.id, targetChapterId: preview.entry.chapterId, day: preview.entry.localDate }, result: undefined, updatedAt: now });
        if (input.draftId && input.draftRevision !== undefined) {
            const draft = await database.drafts.get(input.draftId);
            if (draft?.datasetId === meta.activeDatasetId && draft.revision === input.draftRevision && (!input.draftSessionId || draft.sessionId === input.draftSessionId) && (draft.data as {
                operationId?: string;
            }).operationId === operation.id)
                await database.drafts.delete(input.draftId);
        }
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return { ...correction, alreadySaved: false };
    });
}
