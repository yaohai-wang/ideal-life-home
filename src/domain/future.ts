import { t } from '../i18n';
import { db, type LifeDB, type LifeProfile, type FutureHomeRecord } from '../storage/db';
import { RuleError } from './actions';
interface FutureInput {
    snapshotId: string;
    sourcePhotoId?: string;
    style: string;
    futureDegree: string;
    currentProfile?: LifeProfile | null;
}
interface FutureOutput {
    base64: string;
    mimeType: string;
    responseId?: string;
}
export async function saveFutureResult(input: {
    operationId: string;
    snapshotId: string;
    image: Blob;
    responseId?: string;
}, database: LifeDB = db) {
    if (input.image.type !== 'image/png' || input.image.size < 1000 || input.image.size > 30000000)
        throw new RuleError(t("生成图片无效或超过本地保存上限。"));
    const magic = new Uint8Array(await input.image.slice(0, 8).arrayBuffer());
    if (magic.some((byte, index) => byte !== [137, 80, 78, 71, 13, 10, 26, 10][index]))
        throw new RuleError(t("生成图片不是有效的 PNG 文件。"));
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const estimate = await navigator.storage.estimate();
        if (estimate.quota && estimate.usage && estimate.usage + input.image.size > estimate.quota * .9)
            throw new RuleError(t("浏览器剩余空间不足，请先导出备份并清理存储空间。"));
    }
    return database.transaction('rw', [database.meta, database.aiOperations, database.snapshots, database.layoutSnapshots, database.roomPhotos, database.images, database.futures], async () => {
        const meta = await database.meta.get('singleton');
        const operation = await database.aiOperations.get(input.operationId);
        const snapshot = await database.layoutSnapshots.get(input.snapshotId) ?? await database.snapshots.get(input.snapshotId);
        if (!meta || !operation || !snapshot || operation.kind !== 'future' || operation.chapterId !== meta.currentChapterId || operation.datasetId !== meta.activeDatasetId || snapshot.datasetId !== meta.activeDatasetId)
            throw new RuleError(t("生成结果已不属于当前章节。"));
        const existing = await database.futures.get(input.operationId);
        if (existing)
            return { future: existing, alreadySaved: true };
        const settings = operation.inputSnapshot as FutureInput;
        if (operation.status !== 'received' || settings?.snapshotId !== input.snapshotId)
            throw new RuleError(t("当前没有可以保存的生成结果。"));
        if (settings.sourcePhotoId) {
            const source = await database.roomPhotos.get(settings.sourcePhotoId);
            if (!source || source.datasetId !== meta.activeDatasetId || source.layoutSnapshotId !== input.snapshotId)
                throw new RuleError(t("生成结果的来源照片不完整。"));
        }
        const current = await database.futures.where('chapterId').equals(meta.currentChapterId).toArray();
        const version = Math.max(0, ...current.map(item => item.version)) + 1;
        const now = new Date().toISOString(), imageId = crypto.randomUUID();
        await database.images.add({ id: imageId, datasetId: meta.activeDatasetId, kind: 'future', mimeType: 'image/png', blob: input.image, size: input.image.size, createdAt: now });
        const future: FutureHomeRecord = { id: input.operationId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, snapshotId: input.snapshotId, sourcePhotoId: settings.sourcePhotoId, profileSnapshot: settings.currentProfile, imageId, version, style: settings.style, futureDegree: settings.futureDegree, reflection: '', createdAt: now };
        await database.futures.add(future);
        await database.aiOperations.put({ ...operation, status: 'saved', result: undefined, providerResponseId: input.responseId ?? operation.providerResponseId, updatedAt: now });
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return { future, alreadySaved: false };
    });
}
/** Save a received response without issuing another paid generation request. */
export async function saveReceivedFutureOperation(operationId: string, database: LifeDB = db) {
    const existing = await database.futures.get(operationId);
    if (existing)
        return { future: existing, alreadySaved: true };
    const operation = await database.aiOperations.get(operationId);
    const result = operation?.result as FutureOutput | undefined;
    const input = operation?.inputSnapshot as FutureInput | undefined;
    if (operation?.status !== 'received' || !input?.snapshotId || result?.mimeType !== 'image/png' || !result.base64 || result.base64.length > 40000000 || !/^[A-Za-z0-9+/=]+$/.test(result.base64))
        throw new RuleError(t("当前没有可以保存的图片结果。"));
    const bytes = Uint8Array.from(atob(result.base64), character => character.charCodeAt(0));
    return saveFutureResult({ operationId, snapshotId: input.snapshotId, image: new Blob([bytes], { type: 'image/png' }), responseId: result.responseId }, database);
}
export async function saveFutureReflection(futureId: string, reflection: string, database: LifeDB = db, draftVersion?: {
    revision?: number;
    sessionId?: string;
}) {
    if (reflection.length > 3000)
        throw new RuleError(t("反思文字请控制在 3000 字以内。"));
    return database.transaction('rw', [database.meta, database.futures, database.drafts], async () => {
        const meta = await database.meta.get('singleton');
        const future = await database.futures.get(futureId);
        if (!meta || !future || future.datasetId !== meta.activeDatasetId || future.chapterId !== meta.currentChapterId)
            throw new RuleError(t("当前章节找不到这份作品。"));
        await database.futures.put({ ...future, reflection });
        const draftId = `future-reflection:${future.datasetId}:${future.id}`;
        const draft = await database.drafts.get(draftId);
        if (draftVersion && draft && draft.revision === draftVersion.revision && draft.sessionId === draftVersion.sessionId)
            await database.drafts.delete(draftId);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
    });
}
