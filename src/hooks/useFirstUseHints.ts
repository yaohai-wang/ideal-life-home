import { t } from '../i18n';
import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type LifeDB, type PreferenceRecord } from '../storage/db';
import { RuleError } from '../domain/actions';
export const hintNames = ['points', 'prices', 'models'] as const;
export type HintName = typeof hintNames[number];
type HintChanges = Partial<Record<HintName | 'enabled', boolean>>;
const legacyKey = (datasetId: string) => `ideal-life:seen-hints:${datasetId}`;
const browserStorage = () => { try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
}
catch {
    return undefined;
} };
/** Existing restored preferences win over old localStorage, including explicit resets. */
export async function migrateFirstUseHints(datasetId: string, database: LifeDB = db, storage: Storage | undefined = browserStorage()) {
    if (!storage)
        return;
    const key = legacyKey(datasetId);
    let raw: string | null;
    try {
        raw = storage.getItem(key);
    }
    catch {
        return;
    }
    if (raw === null)
        return;
    let old: Record<string, unknown>;
    try {
        const value = JSON.parse(raw);
        if (!value || typeof value !== 'object' || Array.isArray(value))
            return;
        old = value;
    }
    catch {
        return;
    }
    const legacy = Object.fromEntries(hintNames.filter(name => typeof old[name] === 'boolean').map(name => [name, old[name]])) as HintChanges;
    await database.transaction('rw', database.meta, database.preferences, async () => {
        const meta = await database.meta.get('singleton');
        if (!meta || meta.activeDatasetId !== datasetId)
            throw new RuleError(t("记录已切换，首次提示未迁入其他记录。"));
        const previous = await database.preferences.get(datasetId);
        const hints = { enabled: true, ...legacy, ...previous?.hints };
        if (previous?.hints && JSON.stringify(hints) === JSON.stringify(previous.hints))
            return;
        const updatedAt = new Date().toISOString();
        await database.preferences.put({ id: datasetId, datasetId, quality: 'auto', ...previous, hints, updatedAt });
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt });
    });
    try {
        if (storage.getItem(key) === raw)
            storage.removeItem(key);
    }
    catch { /* Durable preferences remain authoritative on the next visit. */ }
}
/** Merge individual dismissals atomically so two open modules cannot erase each other. */
export async function updateFirstUseHints(datasetId: string, changes: HintChanges, database: LifeDB = db) {
    if (Object.entries(changes).some(([name, value]) => ![...hintNames, 'enabled'].includes(name) || typeof value !== 'boolean'))
        throw new RuleError(t("首次提示设置无效。"));
    return database.transaction('rw', database.meta, database.preferences, async () => {
        const meta = await database.meta.get('singleton');
        if (!meta || meta.activeDatasetId !== datasetId)
            throw new RuleError(t("记录已切换，请重新打开设置。"));
        const previous = await database.preferences.get(datasetId);
        const updatedAt = new Date().toISOString();
        const preference: PreferenceRecord = { id: datasetId, datasetId, quality: 'auto', ...previous, hints: { enabled: true, ...previous?.hints, ...changes }, updatedAt };
        await database.preferences.put(preference);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt });
        return preference;
    });
}
export function useFirstUseHints(datasetId: string) {
    const [migrated, setMigrated] = useState('');
    const [error, setError] = useState('');
    useEffect(() => {
        let active = true;
        setError('');
        void migrateFirstUseHints(datasetId).then(() => { if (active)
            setMigrated(datasetId); }).catch(cause => { if (active) {
            setError(cause instanceof Error ? cause.message : t("首次提示偏好暂未读取。"));
            setMigrated(datasetId);
        } });
        return () => { active = false; };
    }, [datasetId]);
    const preferences = useLiveQuery(async () => migrated === datasetId ? await db.preferences.get(datasetId) ?? null : undefined, [datasetId, migrated]);
    const ready = migrated === datasetId && preferences !== undefined;
    const enabled = preferences?.hints?.enabled !== false;
    const seen = Object.fromEntries(hintNames.map(name => [name, !ready || !enabled || preferences?.hints?.[name] === true])) as Record<HintName, boolean>;
    const dismiss = useCallback((name: HintName) => {
        void updateFirstUseHints(datasetId, { [name]: true }).catch(cause => setError(cause instanceof Error ? cause.message : t("首次提示暂未保存。")));
    }, [datasetId]);
    return { seen, dismiss, enabled, ready, error };
}
