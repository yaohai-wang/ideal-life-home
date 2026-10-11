import { t } from '../i18n';
import { db, type LifeDB } from '../storage/db';
import { RuleError } from './actions';
import { readDraft, saveDraft } from './drafts';
export async function toggleFavorite(datasetId: string, exampleId: string, database: LifeDB = db) {
    return database.transaction('rw', database.meta, database.favorites, async () => {
        const meta = await database.meta.get('singleton');
        if (!meta || meta.activeDatasetId !== datasetId)
            throw new RuleError(t("记录已切换，请重新打开灵感小屋。"));
        const id = `${datasetId}:${exampleId}`, previous = await database.favorites.get(id), now = new Date().toISOString();
        if (previous)
            await database.favorites.delete(id);
        else
            await database.favorites.put({ id, datasetId, exampleId, createdAt: now });
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return !previous;
    });
}
export async function saveInspirationDraft(input: {
    datasetId: string;
    chapterId: string;
    exampleId: string;
    text: string;
}, database: LifeDB = db) {
    if (!input.text.trim())
        throw new RuleError(t("先留下一句想带走的灵感。"));
    const previous = await readDraft<{
        chapterId: string;
        exampleId: string;
        text: string;
    }>('inspiration', input.datasetId, input.chapterId, database);
    const text = previous && previous.data.text !== input.text.trim() ? `${previous.data.text}\n\n${input.text.trim()}` : input.text.trim();
    return saveDraft({ kind: 'inspiration', datasetId: input.datasetId, chapterId: input.chapterId, scopeId: input.chapterId, expectedRevision: previous?.revision ?? 0, data: { chapterId: input.chapterId, exampleId: input.exampleId, text, createdAt: new Date().toISOString() } }, database);
}
