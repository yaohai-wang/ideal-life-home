import { t } from '../i18n';
import { ApiRequestError, acknowledgeOperation, awaitOperation, blobToDataUrl, getOperation, submitOperation, type ServerOperation } from '../ai/client';
import { beginAiOperation, updateAiOperation } from './ai-operations';
import { db } from '../storage/db';
export interface RoomAnalysisResult {
    summary: string;
    lifestyleSignals: string[];
}
export async function analyzeRoomSnapshot(snapshotId: string) {
    const database = db;
    const requireCurrent = () => { if (database !== db) throw new Error(t("任务状态已经改变，请读取现有结果。")); };
    const meta = await database.meta.get('singleton');
    const snapshot = await database.snapshots.get(snapshotId);
    if (!meta || !snapshot || snapshot.datasetId !== meta.activeDatasetId || snapshot.chapterId !== meta.currentChapterId)
        throw new Error(t("房间快照已不属于当前章节。"));
    const image = await database.images.get(snapshot.imageId);
    if (!image)
        throw new Error(t("房间图片不存在。"));
    const goals = (await database.goals.where('chapterId').equals(snapshot.chapterId).toArray()).map(({ title, direction, status, importance, urgency, difficulty }) => ({ title, direction, status, importance, urgency, difficulty }));
    const id = snapshot.id;
    requireCurrent();
    const previous = await beginAiOperation({ id, kind: 'room', inputSnapshot: { snapshotId, goals } }, database);
    requireCurrent();
    if (previous.kind !== 'room')
        throw new Error(t("AI 操作编号冲突。"));
    if (previous.status === 'received' || previous.status === 'saved')
        return previous.result as RoomAnalysisResult;
    let operation: ServerOperation<RoomAnalysisResult>;
    try {
        if (previous.recoveryId || previous.status !== 'pending') operation = await getOperation<RoomAnalysisResult>(previous.recoveryId ?? id);
        else {
            const imageDataUrl = await blobToDataUrl(image.blob);
            requireCurrent();
            operation = await submitOperation<RoomAnalysisResult>('/api/rooms/analyze', { operationId: id, snapshot, goals, imageDataUrl });
        }
        requireCurrent();
        await updateAiOperation(id, 'running', {}, database);
        operation = await awaitOperation(previous.recoveryId ?? id, operation, 120_000, () => database === db);
        requireCurrent();
        if (operation.status === 'failed') {
            await updateAiOperation(id, 'failed', { error: operation.error }, database);
            throw new Error(operation.error || t("房间分析失败。"));
        }
        if (!operation.result || typeof operation.result.summary !== 'string')
            throw new Error(t("房间分析结果无效。"));
        await updateAiOperation(id, 'received', { result: operation.result }, database);
        requireCurrent();
        await acknowledgeOperation(previous.recoveryId ?? id);
        return operation.result;
    }
    catch (cause) {
        if (database !== db) throw cause;
        const current = await database.aiOperations.get(id);
        if (current?.status !== 'failed')
            await updateAiOperation(id, cause instanceof ApiRequestError && cause.status !== 404 ? 'failed' : 'unknown', { error: cause instanceof Error ? cause.message : t("房间分析状态未知。") }, database).catch(() => undefined);
        throw cause;
    }
}
