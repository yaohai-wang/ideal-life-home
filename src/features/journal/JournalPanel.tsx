import { translateError, t, localeTag } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../storage/db';
import { beginAiOperation, updateAiOperation } from '../../domain/ai-operations';
import { draftId, migrateLegacyDrafts, readDraft, saveDraft, type SavedDraft } from '../../domain/drafts';
import { confirmDailySelection, hasValidVision, localDay, previewDailySelection } from '../../domain/life-journal';
import { readJournalEntries, type readJournalEntry } from '../../domain/journal-history';
import { beginJournalCorrection, confirmJournalCorrection, previewJournalCorrection } from '../../domain/journal-corrections';
import { recoverAiTask, startAiTask } from '../../ai/task-coordinator';
import { useModuleBack } from '../../components/ModuleShell';
import './journal.css';
type JournalDraft = {
    text: string;
    day: string;
    view: 'input' | 'review' | 'history' | 'result';
    operationId?: string;
    selectedIds?: string[];
    lastAwarded?: number;
};
type Entry = Awaited<ReturnType<typeof readJournalEntry>>;
type CorrectionDraft = {
    entryId: string;
    description: string;
    mode: 'edit' | 'delete';
    operationId?: string;
};
function useDurableDraft<T>(kind: string, datasetId: string, chapterId: string, scopeId: string, initial: T) {
    const [value, setValue] = useState<T>(initial);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const valueRef = useRef(initial);
    const savedRef = useRef<SavedDraft<T> | undefined>(undefined);
    const queue = useRef<Promise<SavedDraft<T> | undefined>>(Promise.resolve(undefined));
    const identity = `${kind}:${datasetId}:${scopeId}`;
    const identityRef = useRef(identity);
    identityRef.current = identity;
    useEffect(() => {
        let active = true;
        setReady(false);
        void migrateLegacyDrafts(datasetId).then(() => readDraft<T>(kind, datasetId, scopeId)).then((record) => {
            if (!active)
                return;
            const next = record?.data ?? initial;
            valueRef.current = next;
            savedRef.current = record;
            setValue(next);
            setReady(true);
        }).catch((cause) => { if (active) {
            setError(cause.message);
            setReady(true);
        } });
        return () => { active = false; };
    }, [identity]);
    function patch(next: T) {
        valueRef.current = next;
        setValue(next);
        setError('');
        const key = identity;
        const task = queue.current.catch(() => undefined).then(() => saveDraft({ kind, datasetId, chapterId, scopeId, data: next }));
        queue.current = task;
        void task.then((record) => { if (identityRef.current === key)
            savedRef.current = record; }).catch((cause) => { if (identityRef.current === key)
            setError(t("草稿未保存：{p0}", { p0: cause.message })); });
        return task;
    }
    return { value, valueRef, setValue, savedRef, queue, ready, error, patch };
}
export interface JournalPanelProps {
    datasetId: string;
    chapterId: string;
    onOpenVision: () => void;
    onClose?: () => void;
    onSaved?: () => void;
    initialView?: 'input' | 'history';
    historyChapterId?: string;
}
export function JournalPanel({ datasetId, chapterId, onOpenVision, onClose, onSaved, initialView = 'input', historyChapterId }: JournalPanelProps) {
    const [day, setDay] = useState(localDay);
    const [history, setHistory] = useState(initialView === 'history');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [candidatePage, setCandidatePage] = useState(0);
    const [reviewScope, setReviewScope] = useState<string>();
    const scopeId = reviewScope ?? `${chapterId}:${day}`;
    const draft = useDurableDraft<JournalDraft>('journal', datasetId, chapterId, scopeId, { text: '', day, view: 'input' });
    const data = useLiveQuery(async () => {
        const [profile, goals, operations, entries, wallet, drafts] = await Promise.all([
            db.profiles.where('chapterId').equals(chapterId).first(), db.goals.where('chapterId').equals(chapterId).toArray(),
            db.aiOperations.where('chapterId').equals(chapterId).filter((row) => row.datasetId === datasetId && row.kind === 'daily').toArray(),
            readJournalEntries(datasetId, chapterId), db.wallets.get(datasetId),
            db.drafts.where('datasetId').equals(datasetId).filter((row) => row.kind === 'journal' && row.chapterId === chapterId).toArray(),
        ]);
        return { profile, goals: goals.filter((goal) => goal.status === 'active' && goal.horizonYears), operations, entries, wallet, drafts };
    }, [datasetId, chapterId]);
    const operation = data?.operations.find((row) => row.id === draft.value.operationId);
    const unresolved = data?.operations.filter((row) => ['pending', 'running', 'unknown', 'received'].includes(row.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) ?? [];
    const validVision = Boolean(data?.profile?.idealSummary?.trim() && data.goals.length);
    const preview = useLiveQuery(async () => {
        if (operation?.status !== 'received')
            return null;
        try {
            return { value: await previewDailySelection(operation.id, draft.value.selectedIds), error: '' };
        }
        catch (cause) {
            return { value: undefined, error: cause instanceof Error ? cause.message : t("结果暂时无法读取。") };
        }
    }, [operation?.id, operation?.status, JSON.stringify(draft.value.selectedIds)], null);
    useEffect(() => {
        const timer = setInterval(() => { if (draft.valueRef.current.view === 'input' && !draft.valueRef.current.operationId && !draft.valueRef.current.text.trim())
            setDay(localDay()); }, 30000);
        return () => clearInterval(timer);
    }, []);
    useEffect(() => {
        if (!draft.ready || operation?.status !== 'received' || draft.value.selectedIds !== undefined || !preview?.value)
            return;
        setCandidatePage(0);
        void draft.patch({ ...draft.valueRef.current, view: 'review', selectedIds: preview.value.candidates.filter((row) => !row.duplicate).map((row) => row.id) });
    }, [draft.ready, operation?.id, operation?.status, draft.value.selectedIds, preview?.value]);
    async function act(action: () => Promise<void>) {
        if (busy)
            return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await action();
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("暂时没有完成，请重试。"));
        }
        finally {
            setBusy(false);
        }
    }
    async function generate() {
        await act(async () => {
            if (!await hasValidVision(chapterId))
                throw new Error(t("先保存愿景，再整理今天的手记。"));
            if (!draft.valueRef.current.text.trim() || !data)
                return;
            const current = await draft.patch({ ...draft.valueRef.current, view: 'input' });
            const id = crypto.randomUUID();
            const payload = { text: current.data.text.trim(), day: current.data.day, profile: { idealSummary: data.profile?.idealSummary ?? '' },
                goals: data.goals.map(({ id, title, direction, importance }) => ({ id, title, direction, importance })),
                previousActions: data.entries.filter((entry) => entry.localDate === current.data.day).map((entry) => entry.description) };
            await beginAiOperation({ id, kind: 'daily', datasetId, chapterId, inputSnapshot: payload, draftId: current.id, draftRevision: current.revision, draftSessionId: current.sessionId });
            await draft.patch({ ...current.data, operationId: id, view: 'review', selectedIds: undefined });
            await startAiTask(id, '/api/daily/evaluate', { operationId: id, ...payload });
        });
    }
    async function saveSelected() {
        await act(async () => {
            if (!operation || !preview?.value)
                return;
            await draft.queue.current;
            const current = draft.savedRef.current;
            const result = await confirmDailySelection({ operationId: operation.id, selectedIds: draft.valueRef.current.selectedIds ?? [], expectedPreviewToken: preview.value.token,
                draftId: current?.id, draftRevision: current?.revision, draftSessionId: current?.sessionId });
            const remaining = await readDraft<JournalDraft>('journal', datasetId, scopeId);
            if (remaining) {
                setNotice(t("已保存，获得 {p0} 点；较新的草稿仍保留。", { p0: result.awarded }));
                draft.valueRef.current = remaining.data;
                draft.setValue(remaining.data);
            }
            else {
                const next: JournalDraft = { text: '', day, view: 'result', lastAwarded: result.awarded };
                draft.valueRef.current = next;
                draft.setValue(next);
                draft.savedRef.current = undefined;
            }
            onSaved?.();
        });
    }
    async function editAgain() {
        await act(async () => {
            if (operation && !['saved', 'abandoned'].includes(operation.status))
                await updateAiOperation(operation.id, 'abandoned');
            await draft.patch({ ...draft.valueRef.current, view: 'input', operationId: undefined, selectedIds: undefined });
        });
    }
    async function openPending(id: string) {
        const pending = unresolved.find((row) => row.id === id);
        if (!pending)
            return;
        const input = pending.inputSnapshot as {
            text?: string;
            day?: string;
        };
        const requestDay = input.day ?? day;
        const previous = await readDraft<JournalDraft>('journal', datasetId, `${chapterId}:${requestDay}`);
        const conflicts = Boolean(previous?.data.text.trim() && previous.data.operationId !== id);
        const targetScope = conflicts ? `${chapterId}:${requestDay}:request:${id}` : `${chapterId}:${requestDay}`;
        const matching = conflicts ? await readDraft<JournalDraft>('journal', datasetId, targetScope) : previous;
        const next: JournalDraft = { ...(matching?.data ?? { text: input.text ?? '', day: requestDay }), view: 'review', operationId: id, selectedIds: matching?.data.operationId === id ? matching.data.selectedIds : undefined };
        if (targetScope === scopeId)
            await draft.patch(next);
        else {
            await saveDraft({ kind: 'journal', datasetId, chapterId, scopeId: targetScope, data: next });
            setDay(requestDay);
            setReviewScope(conflicts ? targetScope : undefined);
        }
    }
    if (history)
        return <JournalHistory datasetId={datasetId} chapterId={chapterId} historyChapterId={historyChapterId} onBack={initialView === 'history' ? onClose : () => setHistory(false)}/>;
    if (!draft.ready || !data)
        return <p role="status">{t("正在打开手记…")}</p>;
    const selectedIds = draft.value.selectedIds ?? [];
    const candidatePages = Math.max(1, Math.ceil((preview?.value?.candidates.length ?? 0) / 3));
    const currentCandidatePage = Math.min(candidatePage, candidatePages - 1);
    const todayEntries = data.entries.filter((entry) => entry.localDate === day);
    const olderDrafts = data.drafts.filter((row) => { const value = row.data as JournalDraft; return row.scopeId !== scopeId && !row.scopeId?.includes(':request:') && value.text?.trim() && (!value.operationId || !unresolved.some((operation) => operation.id === value.operationId)); }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return <div className="journal-panel" aria-busy={busy}>
    <div className="journal-panel__top"><span>{day.replaceAll('-', ' / ')}</span><button type="button" className="journal-link" onClick={() => setHistory(true)}>{t("历史记录")}</button></div>
    {unresolved.some((row) => row.id !== operation?.id) && <div className="journal-task-list">{unresolved.filter((row) => row.id !== operation?.id).slice(0, 3).map((row) => <button key={row.id} onClick={() => void openPending(row.id)}>{(row.inputSnapshot as {
        day?: string;
    }).day} · {row.status === 'received' ? t("有待确认的手记") : t("查看上次整理")} →</button>)}</div>}
    {olderDrafts.length > 0 && draft.value.view === 'input' && <div className="journal-task-list">{olderDrafts.slice(0, 3).map((row) => <button key={row.id} onClick={() => { setReviewScope(undefined); setDay((row.data as JournalDraft).day); }}>{t("继续 {p0} 的草稿 →", { p0: (row.data as JournalDraft).day })}</button>)}</div>}
    {draft.value.view === 'result' ? <section className="journal-result"><span className="journal-result__mark">✓</span><h3>{t("记下这一小步")}</h3><strong>+{draft.value.lastAwarded ?? 0}<small>{t(" 点")}</small></strong><p>{t("确认后的行动已保存。")}</p><div className="journal-actions"><button className="home-button home-button--primary" onClick={() => { const next: JournalDraft = { text: '', day: localDay(), view: 'input' }; draft.valueRef.current = next; draft.setValue(next); setDay(localDay()); setReviewScope(undefined); }}>{t("继续记一笔")}</button><button className="home-button" onClick={() => setHistory(true)}>{t("看看记录")}</button></div></section>
            : draft.value.view === 'review' && operation ? <>
      <h3>{operation.status === 'received' ? t("留下你确认做过的事") : operation.status === 'failed' ? t("这次还没整理好") : operation.status === 'unknown' ? t("结果还未确认") : operation.status === 'saved' ? t("这份手记已保存") : t("正在整理你的手记")}</h3>
      {operation.status === 'received' && preview?.value ? <>
        <p className="journal-muted">{t("勾选后才会保存并计分。")}</p>
        <div className="journal-candidates">{preview.value.candidates.slice(currentCandidatePage * 3, currentCandidatePage * 3 + 3).map((candidate) => <label className="journal-candidate" key={candidate.id}>
          <input type="checkbox" checked={selectedIds.includes(candidate.id)} disabled={busy || candidate.duplicate} onChange={(event) => void draft.patch({ ...draft.valueRef.current, selectedIds: event.target.checked ? [...selectedIds, candidate.id] : selectedIds.filter((id) => id !== candidate.id) })}/>
          <div><strong>{candidate.action.title}</strong><small>{candidate.action.goalId ? data.goals.find((goal) => goal.id === candidate.action.goalId)?.title ?? t("原关联目标") : t("照顾自己的日常")}</small><details><summary>{t("积分说明")}</summary><p>{candidate.action.reason}</p></details></div>
          <span>{candidate.duplicate ? t("已记过") : `+${candidate.reward}`}</span>
        </label>)}</div>
        {candidatePages > 1 && <nav className="journal-pagination" aria-label={t("候选行动分页")}><button disabled={!currentCandidatePage} onClick={() => setCandidatePage(currentCandidatePage - 1)}>{t("上一组")}</button><span>{currentCandidatePage + 1} / {candidatePages}</span><button disabled={currentCandidatePage === candidatePages - 1} onClick={() => setCandidatePage(currentCandidatePage + 1)}>{t("下一组")}</button></nav>}
        {!preview.value.candidates.length && <p>{t("还没有识别到已完成的事情，补充具体行动后再整理。")}</p>}
        <footer className="journal-sticky-actions"><div><strong>{t("+{p0} 点", { p0: preview.value.awarded })}</strong><small>{t("已选 {p0} 项", { p0: selectedIds.length })}</small></div><button className="home-button home-button--primary" disabled={busy || !selectedIds.length} onClick={() => void saveSelected()}>{t("保存所选并计分")}</button></footer>
      </> : <div className="journal-processing"><p>{translateError(operation.error) || t("你可以先回房间，整理完成后回来确认。")}</p>{!['failed', 'saved'].includes(operation.status) && <button className="home-button" disabled={busy} onClick={() => void act(() => recoverAiTask(operation.id))}>{t("查询原结果")}</button>}{onClose && <button className="home-button" onClick={onClose}>{t("回房间")}</button>}</div>}
      <button className="journal-link" disabled={busy} onClick={() => void editAgain()}>{operation.status === 'saved' ? t("继续记录") : t("返回输入重新整理")}</button>
      {preview?.error && <p role="alert" className="journal-error">{preview.error}</p>}
    </> : <>
      <h3>{t("今天，做了哪些小事？")}</h3>
      <label className="journal-input"><span className="journal-muted">{t("直接写下来，整理后由你确认。")}</span><textarea aria-label={t("今天我做了这些事")} rows={6} maxLength={6000} value={draft.value.text} placeholder={t("比如：做了一页作品集，煮了晚饭，睡了个好觉。")} onChange={(event) => void draft.patch({ ...draft.valueRef.current, text: event.target.value, day, view: 'input' })}/></label>
      {!validVision ? <div className="journal-vision-prompt"><p>{t("先保存一份愿景，让这些行动有自己的方向。")}</p><button className="home-button home-button--primary" onClick={onOpenVision}>{t("完善愿景")}</button></div> : <button className="home-button home-button--primary home-button--full" disabled={busy || !draft.value.text.trim()} onClick={() => void generate()}>{busy ? t("正在提交…") : t("整理这段手记")}</button>}
      <div className="journal-compact-summary"><span>{t("今天已记 {p0} 件事", { p0: todayEntries.length })}</span><span>{t("+{p0} 点", { p0: todayEntries.reduce((sum, entry) => sum + entry.reward, 0) })}</span></div>
      {draft.value.text && <small className="journal-muted">{draft.error ? t("草稿暂未保存") : t("输入自动保留")}</small>}
    </>}
    {(error || draft.error) && <p className="journal-error" role="alert">{translateError(error || draft.error)}</p>}
    {notice && <p className="journal-notice" role="status">{notice}</p>}
  </div>;
}
export function JournalHistory({ datasetId, chapterId, historyChapterId = chapterId, onBack }: {
    datasetId: string;
    chapterId: string;
    historyChapterId?: string;
    onBack?: () => void;
}) {
    const entries = useLiveQuery(() => readJournalEntries(datasetId, historyChapterId), [datasetId, historyChapterId]);
    const [date, setDate] = useState('all');
    const [page, setPage] = useState(0);
    const [selected, setSelected] = useState<Entry>();
    const [mode, setMode] = useState<'edit' | 'delete'>('edit');
    useModuleBack(selected ? undefined : onBack);
    if (selected)
        return <JournalCorrectionEditor key={selected.id} datasetId={datasetId} chapterId={chapterId} entry={selected} initialMode={mode} onBack={() => setSelected(undefined)}/>;
    const visible = entries?.filter((row) => date === 'all' || row.localDate === date) ?? [];
    const pages = Math.max(1, Math.ceil(visible.length / 6));
    const activePage = Math.min(page, pages - 1);
    return <div className="journal-panel journal-history"><header className="journal-panel__top">{onBack ? <button className="journal-link" onClick={onBack}>{t("← 返回")}</button> : <span>{t("已确认的行动")}</span>}<select aria-label={t("记录日期")} value={date} onChange={(event) => { setDate(event.target.value); setPage(0); }}><option value="all">{t("全部日期")}</option>{[...new Set(entries?.map((entry) => entry.localDate))].map((day) => <option key={day}>{day}</option>)}</select></header>
    {!entries ? <p role="status">{t("正在读取记录…")}</p> : visible.length ? <div className="journal-history__list">{visible.slice(activePage * 6, activePage * 6 + 6).map((entry) => <article key={entry.id}><div><small>{entry.localDate} · {entry.goalSnapshot?.title ?? t("日常行动")}</small><h3>{entry.description}</h3>{entry.reason && <details><summary>{t("积分说明")}</summary><p>{entry.reason}</p></details>}<div className="journal-row-actions"><button className="journal-link" onClick={() => { setMode('edit'); setSelected(entry); }}>{t("更正描述")}</button><button className="journal-link" onClick={() => { setMode('delete'); setSelected(entry); }}>{t("删除")}</button></div></div><strong>+{entry.reward}</strong></article>)}</div> : <p className="journal-empty">{t("这里还没有已确认的行动。")}</p>}
    {pages > 1 && <nav className="journal-pagination" aria-label={t("手记记录分页")}><button disabled={!activePage} onClick={() => setPage(activePage - 1)}>{t("上一页")}</button><span>{activePage + 1} / {pages}</span><button disabled={activePage === pages - 1} onClick={() => setPage(activePage + 1)}>{t("下一页")}</button></nav>}
  </div>;
}
function JournalCorrectionEditor({ datasetId, chapterId, entry, initialMode, onBack }: {
    datasetId: string;
    chapterId: string;
    entry: Entry;
    initialMode: 'edit' | 'delete';
    onBack: () => void;
}) {
    useModuleBack(onBack);
    const scope = `${entry.chapterId}:${entry.id}:${initialMode}`;
    const draft = useDurableDraft<CorrectionDraft>('journal-correction', datasetId, chapterId, scope, { entryId: entry.id, description: entry.description, mode: initialMode });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const operation = useLiveQuery(() => draft.value.operationId ? db.aiOperations.get(draft.value.operationId) : undefined, [draft.value.operationId]);
    const preview = useLiveQuery(async () => {
        if (operation?.status !== 'received')
            return null;
        try {
            return { value: await previewJournalCorrection(operation.id), error: '' };
        }
        catch (cause) {
            return { value: undefined, error: cause instanceof Error ? cause.message : t("无法读取复评。") };
        }
    }, [operation?.id, operation?.status], null);
    const changes = useLiveQuery(() => db.journalCorrections.where('completionId').equals(entry.id).toArray(), [entry.id]) ?? [];
    async function act(action: () => Promise<void>) { if (busy)
        return; setBusy(true); setError(''); try {
        await action();
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("更正尚未保存。"));
    }
    finally {
        setBusy(false);
    } }
    async function prepare() {
        await act(async () => {
            const current = await draft.patch(draft.valueRef.current);
            const id = crypto.randomUUID();
            const op = await beginJournalCorrection({ id, datasetId, chapterId, entryId: entry.id, description: current.data.description, mode: current.data.mode });
            await draft.patch({ ...current.data, operationId: id });
            if (current.data.mode === 'edit') {
                const input = op.inputSnapshot as {
                    description: string;
                    day: string;
                    goal: unknown;
                };
                await startAiTask(id, '/api/daily/re-evaluate', { operationId: id, description: input.description, day: input.day, goal: input.goal });
            }
        });
    }
    async function confirm() {
        await act(async () => {
            if (!operation || !preview?.value)
                return;
            await draft.queue.current;
            const current = draft.savedRef.current;
            await confirmJournalCorrection({ operationId: operation.id, expectedPreviewToken: preview.value.token, draftId: current?.id, draftRevision: current?.revision, draftSessionId: current?.sessionId });
            onBack();
        });
    }
    async function backToEdit() {
        await act(async () => {
            if (operation && !['saved', 'abandoned'].includes(operation.status))
                await updateAiOperation(operation.id, 'abandoned');
            await draft.patch({ ...draft.valueRef.current, operationId: undefined });
        });
    }
    if (!draft.ready)
        return <p role="status">{t("正在打开更正…")}</p>;
    return <div className="journal-panel"><button className="journal-link" onClick={onBack}>{t("← 返回记录")}</button><h3>{draft.value.mode === 'delete' ? t("删除这条行动") : t("更正行动描述")}</h3><p className="journal-muted">{entry.localDate} · {entry.goalSnapshot?.title ?? t("日常行动")}<br />{t("日期、目标和原篇章保持不变。")}</p>
    {!operation ? <>{draft.value.mode === 'edit' ? <label className="journal-input">{t("行动描述")}<textarea aria-label={t("更正行动描述")} value={draft.value.description} maxLength={160} rows={4} onChange={(event) => void draft.patch({ ...draft.valueRef.current, description: event.target.value })}/></label> : <p>{entry.description}</p>}<p>{t("当前记录：{p0} 点", { p0: entry.reward })}</p><button className="home-button home-button--primary" disabled={busy || !draft.value.description.trim()} onClick={() => void prepare()}>{draft.value.mode === 'delete' ? t("查看扣回积分") : t("复评这条行动")}</button></>
            : preview?.value ? <><div className="journal-correction-summary"><span>{t("原积分 ")}<b>{entry.reward}</b></span><span>{t("新积分 ")}<b>{preview.value.reward}</b></span><span>{t("差额 ")}<b>{preview.value.delta > 0 ? '+' : ''}{preview.value.delta}</b></span></div><p>{preview.value.action?.reason ?? (draft.value.mode === 'delete' ? t("确认后删除行动，并扣回当前有效积分。") : t("修订内容没有可计分的已完成行动。"))}</p>{!preview.value.affordable && <p className="journal-error" role="alert">{t("需要扣回 {p0} 点，现有 {p1} 点。原记录保持不变。", { p0: -preview.value.delta, p1: preview.value.balance })}</p>}<button className="home-button home-button--primary" disabled={busy || !preview.value.affordable} onClick={() => void confirm()}>{draft.value.mode === 'delete' ? t("确认删除并扣回") : t("确认更正与差额")}</button><button className="journal-link" disabled={busy} onClick={() => void backToEdit()}>{t("返回修改")}</button></>
                : <div className="journal-processing"><p>{operation.status === 'failed' ? translateError(operation.error) || t("复评失败，描述已保留。") : operation.status === 'abandoned' ? t("这次任务已停止采用，描述仍保留。") : translateError(operation.error) || t("正在复评，可以先返回，结果会保留。")}</p>{['pending', 'running', 'unknown'].includes(operation.status) && <button className="home-button" disabled={busy} onClick={() => void act(() => recoverAiTask(operation.id))}>{t("查询原结果")}</button>}<button className="journal-link" disabled={busy} onClick={() => void backToEdit()}>{t("返回修改")}</button></div>}
    {(error || preview?.error || draft.error) && <p role="alert" className="journal-error">{translateError(error || preview?.error || draft.error)}</p>}
    {changes.length > 0 && <details className="journal-correction-log"><summary>{t("查看 {p0} 次更正记录", { p0: changes.length })}</summary>{changes.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((change) => <p key={change.id}>{t("{p0} · {p1} → {p2} 点", { p0: new Date(change.createdAt).toLocaleString(localeTag()), p1: change.before.reward, p2: change.after.reward })}</p>)}</details>}
  </div>;
}
