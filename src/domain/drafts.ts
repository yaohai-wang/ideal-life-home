import { t } from '../i18n';
import { db, type DraftRecord, type LifeDB } from '../storage/db';
import { RuleError } from './actions';
export interface SavedDraft<T = unknown> extends DraftRecord {
    chapterId?: string;
    scopeId: string;
    revision: number;
    sessionId: string;
    data: T;
}
export const draftId = (kind: string, datasetId: string, scopeId: string) => `${kind}:${datasetId}:${scopeId}`;
export async function readDraft<T>(kind: string, datasetId: string, scopeId: string, database: LifeDB = db) {
    return await database.drafts.get(draftId(kind, datasetId, scopeId)) as SavedDraft<T> | undefined;
}
export async function saveDraft<T>(input: {
    kind: string;
    datasetId: string;
    chapterId?: string;
    scopeId: string;
    data: T;
    sessionId?: string;
    expectedRevision?: number;
}, database: LifeDB = db): Promise<SavedDraft<T>> {
    return database.transaction('rw', database.meta, database.drafts, async () => {
        const meta = await database.meta.get('singleton');
        if (!meta || meta.activeDatasetId !== input.datasetId)
            throw new RuleError(t("当前记录已更换，草稿没有覆盖新的记录。"));
        const id = draftId(input.kind, input.datasetId, input.scopeId);
        const previous = await database.drafts.get(id) as SavedDraft | undefined;
        if (input.expectedRevision !== undefined && (previous?.revision ?? 0) !== input.expectedRevision)
            throw new RuleError(t("草稿已在另一处更新，请重新打开后继续。"));
        const record: SavedDraft<T> = {
            id, datasetId: input.datasetId, chapterId: input.chapterId, kind: input.kind,
            scopeId: input.scopeId, sessionId: input.sessionId ?? previous?.sessionId ?? crypto.randomUUID(),
            revision: (previous?.revision ?? 0) + 1, data: input.data, updatedAt: new Date().toISOString(),
        };
        await database.drafts.put(record);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: record.updatedAt });
        return record;
    });
}
/** Clear only the submitted version: a late response must not erase new typing. */
export async function clearDraftVersion(id: string, revision: number, sessionId?: string, database: LifeDB = db) {
    return database.transaction('rw', database.meta, database.drafts, async () => {
        const current = await database.drafts.get(id) as SavedDraft | undefined;
        if (!current || current.revision !== revision || (sessionId && current.sessionId !== sessionId))
            return false;
        await database.drafts.delete(id);
        const meta = await database.meta.get('singleton');
        if (meta)
            await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
        return true;
    });
}
/** Keep the old key until the new durable write succeeds. Safe to run repeatedly. */
export async function migrateLegacyDrafts(datasetId: string, database: LifeDB = db, storage: Storage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage) {
    if (!storage)
        return;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => Boolean(key));
    for (const key of keys) {
        const visionPrefix = `life-vision:${datasetId}:`;
        const journalPrefix = `life-journal:${datasetId}:`;
        if (!key.startsWith(visionPrefix) && !key.startsWith(journalPrefix))
            continue;
        const raw = storage.getItem(key);
        if (raw === null)
            continue;
        const vision = key.startsWith(visionPrefix);
        const suffix = key.slice((vision ? visionPrefix : journalPrefix).length);
        const chapterId = vision ? suffix : suffix.slice(0, suffix.lastIndexOf(':'));
        const chapter = await database.chapters.get(chapterId);
        if (!chapter || chapter.datasetId !== datasetId)
            continue;
        let data: unknown;
        try {
            data = vision ? JSON.parse(raw) : { text: raw, day: suffix.slice(suffix.lastIndexOf(':') + 1), view: 'input', selectedIds: [] };
        }
        catch {
            continue;
        }
        if (!await readDraft(vision ? 'vision' : 'journal', datasetId, suffix, database)) {
            await saveDraft({ kind: vision ? 'vision' : 'journal', datasetId, chapterId, scopeId: suffix, data }, database);
        }
        if (storage.getItem(key) === raw)
            storage.removeItem(key);
    }
}
