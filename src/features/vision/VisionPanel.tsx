import { t, translateError } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAccount } from '../../account/AccountProvider';
import { VisionModelHint } from '../settings/AISettings';
import { acknowledgeOperation } from '../../ai/client';
import { beginAiOperation, updateAiOperation } from '../../domain/ai-operations';
import { saveLifePlan } from '../../domain/life-journal';
import { validateLifePlan, type LifePlan } from '../../domain/life-schemas';
import { db, type AiOperationRecord } from '../../storage/db';
import { draftFromOperation, draftInput, matchVisionGoalIds, newVisionDraft, restoreVisionDraft, visionDraftKey, visionInputKey, type VisionDraft, type VisionSnapshot } from './vision-draft';
import { clearDraftVersion, migrateLegacyDrafts, readDraft, saveDraft, type SavedDraft } from '../../domain/drafts';
import { recoverAiTask, startAiTask } from '../../ai/task-coordinator';
import { useModuleBack } from '../../components/ModuleShell';
import { acknowledgeVisionCheckpoint, recoverVisionCheckpoint, stageVisionCheckpoint } from './vision-checkpoint';
import './vision.css';
interface VisionPanelProps {
    datasetId: string;
    chapterId: string;
    onClose: () => void;
    onSaved?: () => void;
}
const unfinished = (operation?: AiOperationRecord) => Boolean(operation && ['pending', 'running', 'unknown'].includes(operation.status));
export function VisionPanel({ datasetId, chapterId, onClose, onSaved }: VisionPanelProps) {
    const key = visionDraftKey(datasetId, chapterId);
    const { configured: accountConfigured, user, signOut } = useAccount();
    const needsLogin = accountConfigured && !user;
    const data = useLiveQuery(async () => {
        const [profile, goals, operations] = await Promise.all([
            db.profiles.where('chapterId').equals(chapterId).filter((row) => row.datasetId === datasetId).first(),
            db.goals.where('chapterId').equals(chapterId).filter((row) => row.datasetId === datasetId && row.status === 'active' && Boolean(row.horizonYears)).toArray(),
            db.aiOperations.where('chapterId').equals(chapterId).filter((row) => row.datasetId === datasetId && row.kind === 'life').toArray(),
        ]);
        goals.sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
        operations.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return { profile, goals, operations };
    }, [datasetId, chapterId]);
    const [draft, setDraft] = useState<VisionDraft | null>(null);
    const [reading, setReading] = useState(false);
    const [readPage, setReadPage] = useState(0);
    const [fullSummary, setFullSummary] = useState(false);
    const [summaryPage, setSummaryPage] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [storageSaved, setStorageSaved] = useState(false);
    const [notice, setNotice] = useState('');
    const initialized = useRef('');
    const persistQueue = useRef<Promise<unknown>>(Promise.resolve());
    const storedRef = useRef<SavedDraft<VisionDraft> | undefined>(undefined);
    const persistSequence = useRef(0);
    const inspiration = useLiveQuery(() => db.drafts.get(`inspiration:${datasetId}:${chapterId}`), [datasetId, chapterId]);
    const draftRef = useRef<VisionDraft | null>(null);
    const busyRef = useRef(false);
    const mounted = useRef(true);
    const heading = useRef<HTMLHeadingElement>(null);
    const operation = data?.operations.find((entry) => entry.id === draft?.operationId);
    const locked = busy || unfinished(operation);
    useModuleBack(draft && !reading && !locked ? back : onClose);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    function persist(next: VisionDraft, markChanged = false) {
        const value = { ...(markChanged ? { ...next, revision: next.revision + 1, editToken: crypto.randomUUID() } : next), writeToken: crypto.randomUUID() };
        let checkpointId: string | undefined;
        try {
            checkpointId = stageVisionCheckpoint(datasetId, chapterId, value, storedRef.current);
        }
        catch {
            if (mounted.current)
                setError(t("刷新保护暂时不可用，请看到草稿已保存后再刷新。"));
        }
        draftRef.current = value;
        if (mounted.current)
            setDraft(value);
        const sequence = ++persistSequence.current;
        if (mounted.current)
            setStorageSaved(false);
        const pending = persistQueue.current.catch(() => undefined).then(() => saveDraft({ kind: 'vision', datasetId, chapterId, scopeId: chapterId, data: value }));
        persistQueue.current = pending;
        void pending.then((record) => {
            try {
                acknowledgeVisionCheckpoint(datasetId, chapterId, checkpointId, record);
            }
            catch { /* The durable draft already exists; a stale checkpoint is version checked on reload. */ }
            if (mounted.current && sequence === persistSequence.current) {
                storedRef.current = record;
                setStorageSaved(true);
                setError(current => current === t("刷新保护暂时不可用，请看到草稿已保存后再刷新。") ? '' : current);
            }
        }).catch(() => { if (mounted.current) {
            setStorageSaved(false);
            setError(t("草稿暂时无法保存，请保持此窗口打开。"));
        } });
        return value;
    }
    function patch(changes: Partial<VisionDraft>, contentChanged = false) {
        const current = draftRef.current;
        if (!current || busyRef.current || unfinished(operation))
            return;
        setError('');
        setNotice('');
        persist({ ...current, ...changes }, contentChanged);
    }
    useEffect(() => {
        if (!data || initialized.current === key)
            return;
        initialized.current = key;
        void (async () => {
            await migrateLegacyDrafts(datasetId);
            const recovery = await recoverVisionCheckpoint(datasetId, chapterId);
            const saved = await readDraft<VisionDraft>('vision', datasetId, chapterId);
            if (!mounted.current || initialized.current !== key)
                return;
            storedRef.current = saved;
            if (recovery === 'conflict')
                setNotice(t("已有较新的草稿，刷新前的编辑没有覆盖它。"));
            let existing = saved ? restoreVisionDraft(saved.data, data.profile) : null;
            const latest = data.operations.find((entry) => ['pending', 'running', 'unknown', 'received'].includes(entry.status) && (!data.profile || entry.createdAt >= data.profile.updatedAt));
            if (existing?.operationId && data.operations.find((entry) => entry.id === existing?.operationId)?.status === 'saved')
                existing = null;
            if (!existing && latest)
                existing = draftFromOperation(latest, data.profile);
            if (existing) {
                draftRef.current = existing;
                setDraft(existing);
                setStorageSaved(Boolean(saved));
                setReading(false);
            }
            else {
                const fresh = newVisionDraft(data.profile, data.goals);
                draftRef.current = fresh;
                setDraft(fresh);
                setReading(Boolean(data.profile?.idealSummary));
            }
        })().catch(() => { if (mounted.current) {
            setError(t("草稿暂时无法读取。"));
            const fresh = newVisionDraft(data.profile, data.goals);
            draftRef.current = fresh;
            setDraft(fresh);
        } });
    }, [data, key]);
    async function installResult(record: AiOperationRecord, result: LifePlan) {
        const current = draftRef.current;
        if (!mounted.current || record.status !== 'received' || record.datasetId !== datasetId || record.chapterId !== chapterId || !current || current.operationId !== record.id || current.plan)
            return;
        const snapshot = record.inputSnapshot as VisionSnapshot;
        // Never replace text changed in this or another window since submission.
        await persistQueue.current;
        const saved = await readDraft<VisionDraft>('vision', datasetId, chapterId);
        const stored = saved ? restoreVisionDraft(saved.data, data?.profile) : null;
        if (draftRef.current !== current)
            return;
        if (stored && (stored.sessionId !== current.sessionId || stored.revision !== current.revision || stored.editToken !== current.editToken || stored.writeToken !== current.writeToken)) {
            if (mounted.current)
                setNotice(t("结果已保留。当前草稿有更新。"));
            return;
        }
        if (visionInputKey(draftInput(current)) !== visionInputKey(snapshot))
            return;
        const goalIds = matchVisionGoalIds(result, snapshot.goalSnapshot ?? data?.goals ?? []);
        persist({ ...current, step: 3, plan: result, goalIds, selected: result.goals.map(() => true), page: 0 });
        if (mounted.current) {
            setReading(false);
            setError('');
        }
    }
    useEffect(() => {
        if (operation?.status !== 'received' || !operation.result || draft?.plan)
            return;
        try {
            void installResult(operation, validateLifePlan(operation.result)).catch(() => setError(t("结果已保留，草稿暂时无法更新。")));
        }
        catch {
            setError(t("这次结果无法读取，可以重新整理。"));
            void updateAiOperation(operation.id, 'failed', { error: t("结果格式不完整。") }).catch(() => undefined);
        }
    }, [operation?.id, operation?.status, draft?.operationId]);
    useEffect(() => {
        if (draft && !reading)
            heading.current?.focus({ preventScroll: true });
    }, [draft?.step, draft?.page, reading]);
    async function action(run: () => Promise<void>) {
        if (busyRef.current)
            return;
        busyRef.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await run();
        }
        catch (cause) {
            if (mounted.current)
                setError(cause instanceof Error ? cause.message : t("暂时未完成，请再试一次。"));
        }
        finally {
            busyRef.current = false;
            if (mounted.current)
                setBusy(false);
        }
    }
    async function generate() {
        if (needsLogin) { setError(t("登录 Google 账户后即可使用 AI，本地草稿会保留。")); return; }
        if (unfinished(operation))
            return recover();
        await action(async () => {
            const current = draftRef.current;
            if (!current || !current.goalsText.trim())
                throw new Error(t("先写下一件想做成的事。"));
            const input = draftInput(current);
            const records = await db.aiOperations.where('chapterId').equals(chapterId).filter((row) => row.datasetId === datasetId && row.kind === 'life').toArray();
            const matching = records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).find((row) => {
                if (!['received', 'pending', 'running', 'unknown'].includes(row.status))
                    return false;
                const snapshot = row.inputSnapshot as VisionSnapshot;
                return !snapshot.manual && visionInputKey(snapshot) === visionInputKey(input) && (snapshot.expectedProfileUpdatedAt ?? null) === (data?.profile?.updatedAt ?? null);
            });
            if (matching) {
                const next = persist({ ...current, operationId: matching.id, plan: undefined, step: 2, expectedProfileUpdatedAt: (matching.inputSnapshot as VisionSnapshot).expectedProfileUpdatedAt ?? null });
                if (matching.status === 'received')
                    await installResult(matching, validateLifePlan(matching.result));
                else {
                    await recoverAiTask(next.operationId!);
                    const recovered = await db.aiOperations.get(next.operationId!);
                    if (recovered?.status === 'received')
                        await installResult(recovered, validateLifePlan(recovered.result));
                }
                return;
            }
            const id = crypto.randomUUID();
            const next = persist({ ...current, operationId: id, plan: undefined, step: 2, manual: false, expectedProfileUpdatedAt: data?.profile?.updatedAt ?? null });
            const snapshot: VisionSnapshot = { ...input, expectedProfileUpdatedAt: next.expectedProfileUpdatedAt, draftRevision: next.revision, draftSessionId: next.sessionId, goalSnapshot: data?.goals.map(({ id, title }) => ({ id, title })) ?? [] };
            await persistQueue.current;
            const saved = storedRef.current;
            await beginAiOperation({ id, kind: 'life', datasetId, chapterId, inputSnapshot: snapshot, draftId: saved?.id, draftRevision: saved?.revision, draftSessionId: saved?.sessionId });
            await startAiTask(id, '/api/life/plan', { operationId: id, ...input });
            const received = await db.aiOperations.get(id);
            if (received?.status === 'received')
                await installResult(received, validateLifePlan(received.result));
        });
    }
    async function recover() {
        if (!operation)
            return;
        await action(async () => {
            if (operation.status === 'received') {
                await installResult(operation, validateLifePlan(operation.result));
                return;
            }
            try {
                await recoverAiTask(operation.id);
                const recovered = await db.aiOperations.get(operation.id);
                if (recovered?.status === 'received')
                    await installResult(recovered, validateLifePlan(recovered.result));
                else if (recovered?.status === 'unknown' || recovered?.status === 'failed')
                    throw new Error(translateError(recovered.error) || t("原结果还未确认，文字仍保留。"));
            }
            catch (cause) {
                throw new Error(cause instanceof Error ? cause.message : t("结果还未确认。稍后再查看，文字会保留。"));
            }
        });
    }
    async function editSaved() {
        if (!data?.profile?.idealSummary || !data.goals.length) {
            restart();
            return;
        }
        if (draftRef.current?.plan && operation?.status === 'received') {
            setReading(false);
            setFullSummary(false);
            return;
        }
        await action(async () => {
            const fresh = newVisionDraft(data.profile, data.goals);
            const plan: LifePlan = { summary: data.profile!.idealSummary!, goals: data.goals.slice(0, 8).map((goal) => ({ title: goal.title, direction: goal.direction, importance: goal.importance, reason: goal.aiReason || t("保留你的目标。") })) };
            const id = crypto.randomUUID();
            const next: VisionDraft = { ...fresh, step: 3, plan, operationId: id, manual: true, selected: plan.goals.map(() => true), goalIds: data.goals.slice(0, 8).map((goal) => goal.id) };
            const snapshot: VisionSnapshot = { ...draftInput(next), expectedProfileUpdatedAt: next.expectedProfileUpdatedAt, draftRevision: next.revision, draftSessionId: next.sessionId, goalSnapshot: data.goals.map(({ id, title }) => ({ id, title })), manual: true };
            await beginAiOperation({ id, kind: 'life', datasetId, chapterId, inputSnapshot: snapshot });
            await updateAiOperation(id, 'received', { result: plan });
            persist(next);
            setFullSummary(false);
            setReading(false);
        });
    }
    function restart() {
        if (busyRef.current)
            return;
        const fresh = newVisionDraft(data?.profile, data?.goals);
        persist(fresh);
        setError('');
        setNotice('');
        setFullSummary(false);
        setReading(false);
    }
    async function complete() {
        await action(async () => {
            const current = draftRef.current;
            if (!current?.plan || !current.operationId)
                return;
            const selected = current.plan.goals.map((goal, index) => ({ goal, index })).filter(({ index }) => current.selected[index]);
            if (!selected.length)
                throw new Error(t("至少留下一项目标。"));
            if (selected.some(({ goal }) => !goal.title.trim()))
                throw new Error(t("给留下的目标写一个名称。"));
            const plan = validateLifePlan({ summary: current.plan.summary.trim(), goals: selected.map(({ goal }) => ({ ...goal, title: goal.title.trim() })) });
            await persistQueue.current;
            await saveLifePlan(current.operationId, db, { plan, goalIds: selected.map(({ index }) => current.goalIds[index]), expectedProfileUpdatedAt: current.expectedProfileUpdatedAt });
            let hasNewerDraft = false;
            try {
                const saved = await readDraft<VisionDraft>('vision', datasetId, chapterId);
                const stored = saved?.data;
                hasNewerDraft = Boolean(stored && (stored.sessionId !== current.sessionId || stored.revision !== current.revision || stored.editToken !== current.editToken || stored.writeToken !== current.writeToken));
                if (!hasNewerDraft && saved)
                    await clearDraftVersion(saved.id, saved.revision, saved.sessionId);
            }
            catch { /* The committed operation status also protects against replay. */ }
            if (mounted.current) {
                setReading(true);
                setFullSummary(false);
                setReadPage(0);
                setStorageSaved(false);
                setNotice(hasNewerDraft ? t("愿景已保存，较新的草稿仍保留。") : t("已保存"));
                onSaved?.();
            }
            // A local edit has no remote request to acknowledge.
            if (!current.manual)
                void acknowledgeOperation(operation?.recoveryId ?? current.operationId);
        });
    }
    function updateGoal(index: number, title: string) {
        if (!draft?.plan)
            return;
        patch({ plan: { ...draft.plan, goals: draft.plan.goals.map((goal, i) => i === index ? { ...goal, title } : goal) } }, true);
    }
    if (!data || !draft)
        return <div className="vision-panel vision-loading" role="status">{t("正在打开…")}</div>;
    const selectedCount = draft.selected.filter(Boolean).length;
    const pageCount = Math.max(1, Math.ceil((draft.plan?.goals.length ?? 0) / 3));
    const readPageCount = Math.max(1, Math.ceil(data.goals.length / 3));
    const activeReadPage = Math.min(readPage, readPageCount - 1);
    const summaryCharacters = Array.from(data.profile?.idealSummary ?? '');
    const summaryPageCount = Math.max(1, Math.ceil(summaryCharacters.length / 180));
    const currentSummaryPage = Math.min(summaryPage, summaryPageCount - 1);
    const finalPage = draft.page >= pageCount - 1;
    const currentPageGoals = draft.plan?.goals.slice(draft.page * 3, draft.page * 3 + 3) ?? [];
    const errorText = error || (operation?.status === 'failed' && !draft.plan && !reading ? translateError(operation.error) || t("暂时没能整理好，文字已保留。") : '');
    function back() {
        if (draft!.step === 4 && draft!.page > 0)
            patch({ page: draft!.page - 1 });
        else if (draft!.step === 3 && draft!.manual)
            setReading(true);
        else if (draft!.step === 1) {
            if (data?.profile?.idealSummary)
                setReading(true);
            else
                onClose();
        }
        else
            patch({ step: (draft!.step - 1) as 1 | 2 | 3, page: 0 });
    }
    function next() {
        if (draft!.step === 1) {
            if (!draft!.goalsText.trim()) {
                setError(t("先写下一件想做成的事。"));
                return;
            }
            patch({ step: 2 });
        }
        else if (draft!.step === 2) {
            if (draft!.plan)
                patch({ step: 3 });
            else
                void generate();
        }
        else if (draft!.step === 3) {
            if (!draft!.plan?.summary.trim()) {
                setError(t("留下一句你向往的生活。"));
                return;
            }
            patch({ step: 4, page: 0 });
        }
        else if (!finalPage)
            patch({ page: draft!.page + 1 });
        else
            void complete();
    }
    return <div className="vision-panel" aria-busy={busy}>
    <div className="vision-content">
      {inspiration && <div className="vision-inspiration"><p>{String((inspiration.data as {
            text?: string;
        }).text ?? t("一份新的生活灵感"))}</p><button type="button" className="vision-text-button" disabled={locked} onClick={() => {
                void action(async () => {
                    const addition = String((inspiration.data as {
                        text?: string;
                    }).text ?? '').trim();
                    if (!addition)
                        return;
                    const current = draftRef.current ?? newVisionDraft(data.profile, data.goals);
                    const combined = [current.goalsText, addition].filter(Boolean).join('\n');
                    if (combined.length > 4000)
                        throw new Error(t("加入后超过 4000 字。请先精简愿景文字，这份灵感会继续保留。"));
                    persist({ ...current, goalsText: combined, step: 1, plan: undefined, operationId: undefined, selected: [], goalIds: [], page: 0 }, true);
                    await persistQueue.current;
                    await db.transaction('rw', db.drafts, async () => { const existing = await db.drafts.get(inspiration.id); if (existing?.updatedAt === inspiration.updatedAt)
                        await db.drafts.delete(inspiration.id); });
                    setReading(false);
                });
            }}>{locked ? t("整理结束后可以加入灵感") : t("把这份灵感加入草稿")}</button></div>}

      {reading ? <>
        <p className="vision-overline">{t("{p0} 年后", { p0: data.profile?.horizonYears ?? 1 })}</p>
        <h3 className="vision-title" ref={heading} tabIndex={-1}>{t("你向往的生活")}</h3>
        <p className="vision-summary">{fullSummary ? summaryCharacters.slice(currentSummaryPage * 180, currentSummaryPage * 180 + 180).join('') : summaryCharacters.slice(0, 140).join('')}{!fullSummary && summaryCharacters.length > 140 ? '…' : ''}</p>
        {!fullSummary && summaryCharacters.length > 140 && <button type="button" className="vision-text-button vision-expand-summary" onClick={() => { setFullSummary(true); setSummaryPage(0); }}>{t("查看全文")}</button>}
        {fullSummary ? <nav className="vision-pagination" aria-label={t("愿景全文分页")}><button type="button" className="vision-text-button" disabled={currentSummaryPage === 0} onClick={() => setSummaryPage(currentSummaryPage - 1)}>{t("上一页")}</button><span>{currentSummaryPage + 1} / {summaryPageCount}</span><button type="button" className="vision-text-button" disabled={currentSummaryPage === summaryPageCount - 1} onClick={() => setSummaryPage(currentSummaryPage + 1)}>{t("下一页")}</button></nav> : <div className="vision-read-goals" aria-label={t("已确认目标")}>
          {data.goals.slice(activeReadPage * 3, activeReadPage * 3 + 3).map((goal) => <div className="vision-read-goal" key={goal.id}><span aria-hidden="true" className="vision-goal-dot"/><span>{goal.title}</span></div>)}
        </div>}
        {!fullSummary && readPageCount > 1 && <nav className="vision-pagination" aria-label={t("目标分页")}><button type="button" className="vision-text-button" disabled={activeReadPage === 0} onClick={() => setReadPage(activeReadPage - 1)} aria-label={t("上一页目标")}>{t("上一页")}</button><span>{activeReadPage + 1} / {readPageCount}</span><button type="button" className="vision-text-button" disabled={activeReadPage === readPageCount - 1} onClick={() => setReadPage(activeReadPage + 1)} aria-label={t("下一页目标")}>{t("下一页")}</button></nav>}
      </> : <>
        <p className="vision-overline">{draft.step} / 4</p>
        <h3 className="vision-title" ref={heading} tabIndex={-1}>{draft.step === 1 ? t("想做成什么") : draft.step === 2 ? t("期待怎样的日常") : draft.step === 3 ? t("你向往的生活") : t("想留下的目标")}</h3>
        {draft.step === 1 && <>
          <p className="vision-description">{t("写下一件，或几件你在意的事。")}</p>
          <label className="vision-field"><span className="vision-sr-only">{t("想做成什么")}</span><textarea value={draft.goalsText} onChange={(event) => patch({ goalsText: event.target.value, plan: undefined, operationId: undefined, manual: false }, true)} disabled={locked} placeholder={t("比如，完成自己的作品集。")} maxLength={4000} rows={5}/></label>
          {draft.goalsText.length > 3200 && <p className="vision-character-count">{draft.goalsText.length} / 4000</p>}
        </>}
        {draft.step === 2 && <>
          <VisionModelHint disabled={locked} />
          {needsLogin && <div className="vision-ai-login"><p>{t('登录 Google 账户后即可使用 AI，本地草稿会保留。')}</p><button type="button" className="vision-text-button" disabled={busy} onClick={() => void action(async () => { await persistQueue.current; await signOut(); })}>{t('前往登录')}</button></div>}
          <p className="vision-description">{t("几句话就好，也可以留空。")}</p>
          <label className="vision-field"><span className="vision-sr-only">{t("期待怎样的日常")}</span><textarea value={draft.idealLife} onChange={(event) => patch({ idealLife: event.target.value, plan: undefined, operationId: undefined, manual: false }, true)} disabled={locked} placeholder={t("有喜欢的工作，也有时间做饭、散步。")} maxLength={4000} rows={4}/></label>
          <div className="vision-time" role="group" aria-label={t("想象多久以后的生活")}>{([1, 2] as const).map((year) => <button type="button" key={year} className="vision-time-button" aria-pressed={draft.horizon === year} disabled={locked} onClick={() => patch({ horizon: year, plan: undefined, operationId: undefined, manual: false }, true)}>{t("{p0} 年后", { p0: year })}</button>)}</div>
          {(busy || unfinished(operation)) && <p className="vision-operation-note" role="status">{busy ? t("正在整理。可以关闭，结果会保留。") : t("上次的整理尚未完成。")}</p>}
        </>}
        {draft.step === 3 && draft.plan && <>
          <p className="vision-description">{t("读一读，改成自己的表达。")}</p>
          <label className="vision-field"><span className="vision-sr-only">{t("你向往的生活")}</span><textarea className="vision-summary-editor" value={draft.plan.summary} onChange={(event) => patch({ plan: { ...draft.plan!, summary: event.target.value } }, true)} maxLength={2000} rows={6} disabled={locked}/></label>
        </>}
        {draft.step === 4 && draft.plan && <>
          <p className="vision-description">{t("可以改名字，或暂时不选。")}</p>
          <div className="vision-goals-editor">
            {currentPageGoals.map((goal, offset) => {
                    const index = draft.page * 3 + offset;
                    return <div className={`vision-goal${draft.selected[index] ? '' : ' vision-goal--unselected'}`} key={index}>
              <label className="vision-goal-check"><input type="checkbox" checked={draft.selected[index] ?? true} disabled={busy} onChange={(event) => patch({ selected: draft.selected.map((value, i) => i === index ? event.target.checked : value) }, true)} aria-label={t("保留目标 {p0}", { p0: index + 1 })}/><span className="vision-check-art" aria-hidden="true"/></label>
              <label className="vision-goal-title"><span className="vision-sr-only">{t("目标 {p0}", { p0: index + 1 })}</span><input value={goal.title} onChange={(event) => updateGoal(index, event.target.value)} maxLength={160} disabled={busy}/></label>
            </div>;
                })}
          </div>
          <p className="vision-selection-note">{t("已选 {p0} 项{p1}", { p0: selectedCount, p1: pageCount > 1 ? t(" · {p0} / {p1} 页", { p0: draft.page + 1, p1: pageCount }) : '' })}</p>
        </>}
      </>}
      {errorText && <p className="vision-error" role="alert">{translateError(errorText)}</p>}
      {notice && <p className="vision-notice" role="status">{notice}</p>}
      {errorText && data.profile?.idealSummary && !reading && <button type="button" className="vision-text-button vision-current-version" disabled={busy} onClick={() => { setReading(true); setError(''); }}>{t("查看已保存版本")}</button>}
    </div>
    <footer className="vision-footer">
      {reading && fullSummary ? <><span className="vision-save-state">{currentSummaryPage + 1} / {summaryPageCount}</span><button type="button" className="vision-primary" onClick={() => setFullSummary(false)}>{t("返回愿景")}</button></> : reading ? <>
        <button type="button" className="vision-text-button" disabled={busy} onClick={restart}>{t("重新梳理")}</button>
        <button type="button" className="vision-primary" disabled={busy} onClick={() => void editSaved()}>{busy ? t("正在打开…") : draft.plan && operation?.status === 'received' ? t("继续编辑") : t("修改文字")}</button>
      </> : <>
        <div className="vision-footer-meta"><button type="button" className="vision-text-button" onClick={back} disabled={locked}>{draft.step === 1 || (draft.step === 3 && draft.manual) ? t("返回") : t("上一步")}</button><span className="vision-save-state" role="status">{storageSaved ? t("草稿已保存") : ''}</span></div>
        <button type="button" className="vision-primary" onClick={next} disabled={busy}>{busy ? (draft.step === 4 ? t("正在保存…") : t("正在整理…")) : draft.step === 2 ? (unfinished(operation) ? t("查看结果") : draft.plan ? t("继续预览") : t("整理愿景")) : draft.step === 4 && finalPage ? t("完成") : t("下一步")}</button>
      </>}
    </footer>
  </div>;
}
