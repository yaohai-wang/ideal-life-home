import { t } from '../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '../storage/db';
import { saveDraft, clearDraftVersion, type SavedDraft } from '../domain/drafts';
/** Form drafts are separate from committed records and survive module navigation. */
export function useModuleDraft<T>(datasetId: string, kind: string, scope: string, initial: T) {
    const id = `${kind}:${datasetId}:${scope}`;
    const [value, setValue] = useState<T>(initial);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const current = useRef(initial);
    const queue = useRef(Promise.resolve());
    const activeId = useRef(id);
    const saved = useRef<SavedDraft<T> | undefined>(undefined);
    const persistenceError = useRef<Error | undefined>(undefined);
    useEffect(() => {
        let active = true;
        activeId.current = id;
        setReady(false);
        db.drafts.get(id).then(row => {
            if (!active)
                return;
            current.current = row ? row.data as T : initial;
            saved.current = row as SavedDraft<T> | undefined;
            setValue(current.current);
            setReady(true);
        }).catch(() => { if (active) {
            setError(t("草稿暂时无法读取。"));
            setReady(true);
        } });
        return () => { active = false; };
    }, [id]);
    const update = useCallback((next: T | ((before: T) => T)) => {
        const data = typeof next === 'function' ? (next as (before: T) => T)(current.current) : next;
        current.current = data;
        setValue(data);
        setError('');
        queue.current = queue.current.catch(() => undefined).then(async () => {
            saved.current = await saveDraft({ kind, datasetId, scopeId: scope, data, expectedRevision: saved.current?.revision ?? 0, sessionId: saved.current?.sessionId, chapterId: (data as {
                    chapterId?: string;
                }).chapterId });
            persistenceError.current = undefined;
        }).catch((cause: unknown) => { persistenceError.current = cause instanceof Error ? cause : new Error(t("草稿未保存。")); if (activeId.current === id)
            setError(t("草稿暂时没有保存，请保持页面打开后重试。")); });
    }, [id, datasetId, kind]);
    const clear = useCallback(async () => { await queue.current; const record = saved.current; if (record)
        await clearDraftVersion(id, record.revision, record.sessionId); saved.current = undefined; }, [id]);
    const flush = useCallback(async () => { await queue.current; if (persistenceError.current)
        throw persistenceError.current; return saved.current; }, []);
    const reset = useCallback((next: T) => { current.current = next; setValue(next); }, []);
    return { value, update, ready, error, clear, flush, reset, id };
}
