import { t, localeTag } from '../../i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type PocketEntryRecord } from '../../storage/db';
import { addPocketEntry, updatePocketEntry, moneyToCents, pocketCategories, removePocketEntry, savePocketGoal, summarizePocket, type PocketEntryType } from '../../domain/pocket-wallet';
import { clearDraftVersion } from '../../domain/drafts';
import { useModuleDraft } from '../../hooks/useModuleDraft';
import { SubpageHeader } from '../../components/ModuleShell';
import './pocket-wallet.css';
const money = (cents: number) => (cents / 100).toLocaleString(localeTag(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
type FormDraft = {
    type: PocketEntryType;
    amount: string;
    category: string;
    date: string;
    note: string;
    operationId: string;
    entryId?: string;
    expectedUpdatedAt?: string;
};
type WalletView = 'overview' | 'ledger' | 'entry' | 'goal' | 'detail';
const entryDraftId = (datasetId: string, entryId?: string) => `pocket-entry:${datasetId}:${entryId ?? 'new'}`;
async function migrateWalletDraft(datasetId: string) {
    await db.transaction('rw', db.meta, db.drafts, async () => {
        const meta = await db.meta.get('singleton');
        if (meta?.activeDatasetId !== datasetId)
            return;
        const previous = await db.drafts.get(`pocket-entry:${datasetId}:current`);
        if (!previous)
            return;
        const scopeId = (previous.data as FormDraft).entryId ?? 'new';
        const id = entryDraftId(datasetId, scopeId);
        if (!await db.drafts.get(id))
            await db.drafts.put({ ...previous, id, scopeId });
        await db.drafts.delete(previous.id);
        await db.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
    });
}
function EntryEditor({ datasetId, original, balance, onBack, onSaved, onBusyChange }: {
    datasetId: string;
    original?: PocketEntryRecord;
    balance: number;
    onBack: () => void;
    onSaved: () => void;
    onBusyChange: (busy: boolean) => void;
}) {
    const initial: FormDraft = original ? { type: original.type, amount: (original.amountCents / 100).toFixed(2), category: original.category, date: original.date, note: original.note, operationId: original.operationId, entryId: original.id, expectedUpdatedAt: original.updatedAt ?? original.createdAt } : { type: 'expense', amount: '', category: "餐饮", date: today(), note: '', operationId: crypto.randomUUID() };
    const entry = useModuleDraft<FormDraft>(datasetId, 'pocket-entry', original?.id ?? 'new', initial);
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const busyRef = useRef(false);
    const patch = (next: Partial<FormDraft>) => entry.update(before => ({ ...before, ...next }));
    let preview: number | undefined;
    try {
        const amount = moneyToCents(entry.value.amount);
        const before = original ? (original.type === 'income' ? original.amountCents : -original.amountCents) : 0;
        preview = balance - before + (entry.value.type === 'income' ? amount : -amount);
    }
    catch { /* Invalid input has no monetary preview. */ }
    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busyRef.current)
            return;
        busyRef.current = true;
        setBusy(true);
        onBusyChange(true);
        setError('');
        try {
            const saved = await entry.flush(), value = entry.value;
            await db.transaction('rw', db.meta, db.pocketEntries, db.drafts, async () => {
                if (original)
                    await updatePocketEntry({ ...value, datasetId, entryId: original.id, expectedUpdatedAt: value.expectedUpdatedAt! });
                else
                    await addPocketEntry({ ...value, datasetId });
                if (saved)
                    await clearDraftVersion(saved.id, saved.revision, saved.sessionId);
            });
            onSaved();
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("没有保存成功，请重试。"));
        }
        finally {
            busyRef.current = false;
            setBusy(false);
            onBusyChange(false);
        }
    }
    if (!entry.ready)
        return <p role="status">{t("正在打开账目草稿…")}</p>;
    return <><SubpageHeader title={original ? t("编辑账目") : t("记一笔")} onBack={() => { if (!busy)
        onBack(); }}/>{(error || entry.error) && <p role="alert" className="space-error">{error || entry.error}</p>}<form className="module-form" onSubmit={submit}>
    <div className="module-tabs">{(['expense', 'income'] as const).map(value => <button key={value} type="button" aria-pressed={entry.value.type === value} disabled={busy} onClick={() => patch({ type: value, category: pocketCategories[value][0] })}>{value === 'expense' ? t("支出") : t("收入")}</button>)}</div>
    <label>{t("金额（元）")}<input inputMode="decimal" required value={entry.value.amount} onChange={event => patch({ amount: event.target.value })} maxLength={11} disabled={busy}/></label>
    <div className="module-form-grid"><label>{t("分类")}<select value={entry.value.category} onChange={event => patch({ category: event.target.value })} disabled={busy}>{pocketCategories[entry.value.type].map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label><label>{t("日期")}<input type="date" required value={entry.value.date} onChange={event => patch({ date: event.target.value })} disabled={busy}/></label></div>
    <label>{t("备注（选填）")}<input value={entry.value.note} maxLength={160} onChange={event => patch({ note: event.target.value })} disabled={busy}/></label>
    <p className="module-hint" aria-live="polite">{preview === undefined ? t("填写有效金额后查看结余。") : t("{p0}记账结余：¥{p1}", { p0: original ? t("修改后") : t("记下后"), p1: money(preview) })}</p>
    <div className="module-form-footer"><small>{t("草稿自动保存")}</small><button type="submit" className="button button--primary" disabled={busy}>{busy ? t("保存中…") : t("保存账目")}</button></div>
  </form></>;
}
export function PocketWallet({ datasetId, onBusyChange }: {
    datasetId: string;
    onBusyChange?: (busy: boolean) => void;
}) {
    const query = useLiveQuery(async () => {
        try {
            const [entries, goal, draft] = await Promise.all([db.pocketEntries.where('datasetId').equals(datasetId).toArray(), db.pocketGoals.get(datasetId), db.drafts.get(entryDraftId(datasetId))]);
            return { entries: entries.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), goal, hasNewDraft: Boolean(draft), error: '' };
        }
        catch {
            return { entries: [], goal: undefined, hasNewDraft: false, error: t("钱包读取失败，请重新打开。") };
        }
    }, [datasetId]);
    const [view, setView] = useState<WalletView>('overview');
    const [selectedId, setSelectedId] = useState<string>(), [editingId, setEditingId] = useState<string>();
    const [filter, setFilter] = useState<'all' | PocketEntryType>('all'), [month, setMonth] = useState(today().slice(0, 7));
    const [page, setPage] = useState(0), [deleting, setDeleting] = useState(false);
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [draftsReady, setDraftsReady] = useState(false);
    const root = useRef<HTMLDivElement>(null), positions = useRef<Partial<Record<WalletView, number>>>({});
    const detailSource = useRef<'overview' | 'ledger'>('overview'), entrySource = useRef<WalletView>('overview');
    const busyRef = useRef(false);
    const goalDraft = useModuleDraft(datasetId, 'pocket-goal', 'current', { title: '', target: '', saved: '0' });
    useEffect(() => { let active = true; void migrateWalletDraft(datasetId).then(() => { if (active)
        setDraftsReady(true); }).catch(() => { if (active)
        setError(t("旧账目草稿还未能读取，请重新打开零钱包。")); }); return () => { active = false; }; }, [datasetId]);
    useEffect(() => { const frame = requestAnimationFrame(() => root.current?.closest('.module-shell__body')?.scrollTo(0, positions.current[view] ?? 0)); return () => cancelAnimationFrame(frame); }, [view]);
    function go(next: WalletView) { positions.current[view] = root.current?.closest('.module-shell__body')?.scrollTop ?? 0; setView(next); }
    function reportBusy(value: boolean) { setBusy(value); onBusyChange?.(value); }
    async function run(action: () => Promise<void>) { if (busyRef.current)
        return; busyRef.current = true; reportBusy(true); setError(''); setMessage(''); try {
        await action();
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("没有保存成功，请重试。"));
    }
    finally {
        busyRef.current = false;
        reportBusy(false);
    } }
    function edit(row?: PocketEntryRecord) { setEditingId(row?.id); entrySource.current = view; go('entry'); setMessage(''); }
    if (error && !draftsReady)
        return <p role="alert" className="space-error">{error}</p>;
    if (!query || !goalDraft.ready || !draftsReady)
        return <p role="status">{t("正在打开零钱包…")}</p>;
    if (query.error)
        return <p role="alert" className="space-error">{query.error}</p>;
    const { entries, goal } = query, totals = summarizePocket(entries), current = entries.find(row => row.id === selectedId), editing = entries.find(row => row.id === editingId);
    const monthEntries = entries.filter(row => !month || row.date.startsWith(month));
    const periodTotals = summarizePocket(monthEntries), shown = monthEntries.filter(row => filter === 'all' || row.type === filter), pages = Math.max(1, Math.ceil(shown.length / 8));
    const progress = goal ? Math.min(100, Math.round(goal.savedCents / goal.targetCents * 100)) : 0;
    const openGoal = () => { if (!goalDraft.value.title && goal)
        goalDraft.update({ title: goal.title, target: (goal.targetCents / 100).toFixed(2), saved: (goal.savedCents / 100).toFixed(2) }); go('goal'); };
    const rows = (list: PocketEntryRecord[]) => <ol className="wallet-record-list">{list.map(row => <li key={row.id}><button onClick={() => { detailSource.current = view === 'ledger' ? 'ledger' : 'overview'; setSelectedId(row.id); setDeleting(false); go('detail'); }}><span><strong>{row.note || t(row.category)}</strong><small>{t(row.category)} · {row.date}</small></span><b className={row.type === 'income' ? 'income' : ''}>{t("{p0}{p1} 元", { p0: row.type === 'income' ? '+' : '−', p1: money(row.amountCents) })}</b></button></li>)}</ol>;
    return <div ref={root} className="pocket-wallet wallet-short" data-testid="pocket-wallet">
    {(error || goalDraft.error) && <p role="alert" className="space-error">{error || goalDraft.error}</p>}{message && <p role="status" className="space-notice">{message}</p>}
    {view === 'overview' && <><section className="wallet-balance-card" aria-label={t("真实零钱记账结余")}><span>{t("记账结余 · 元")}</span><strong>{money(totals.balance)}</strong><p>{t("本月收入 ¥{p0} · 支出 ¥{p1}", { p0: money(summarizePocket(entries.filter(row => row.date.startsWith(today().slice(0, 7)))).income), p1: money(summarizePocket(entries.filter(row => row.date.startsWith(today().slice(0, 7)))).expense) })}</p></section><div className="module-actions"><button className="button button--primary" onClick={() => edit()}>{query.hasNewDraft ? t("继续记账草稿") : t("＋ 记一笔")}</button><button className="button" onClick={() => go('ledger')}>{t("全部账目")}</button></div><button className="wallet-goal-card" onClick={openGoal}><span>{t("存钱小愿望")}</span><strong>{goal?.title || t("想攒钱做点什么？")}</strong>{goal ? <><progress max={100} value={progress}/><small>¥{money(goal.savedCents)} / ¥{money(goal.targetCents)} · {progress >= 100 ? t("已攒够") : `${progress}%`}</small></> : <small>{t("写下一个愿望 →")}</small>}</button><div className="module-section-heading"><h3>{t("最近记录")}</h3><button className="text-button" onClick={() => go('ledger')}>{t("查看全部 →")}</button></div>{entries.length ? rows(entries.slice(0, 3)) : <p className="module-empty">{t("还没有记录，想记时再来。")}</p>}</>}
    {view === 'ledger' && <><SubpageHeader title={t("生活小账本")} onBack={() => go('overview')}/><div className="wallet-ledger-filters"><label>{t("月份")}<input type="month" value={month} onChange={event => { setMonth(event.target.value); setPage(0); }}/></label><button className="text-button" onClick={() => { setMonth(''); setPage(0); }}>{t("全部时间")}</button></div><p>{t("收入 +{p0} · 支出 −{p1}", { p0: money(periodTotals.income), p1: money(periodTotals.expense) })}</p><div className="module-tabs">{(['all', 'income', 'expense'] as const).map(value => <button key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(0); }}>{value === 'all' ? t("全部") : value === 'income' ? t("收入") : t("支出")}</button>)}</div>{rows(shown.slice(Math.min(page, pages - 1) * 8, (Math.min(page, pages - 1) + 1) * 8))}{!shown.length && <p className="module-empty">{t("这段时间还没有这类记录。")}</p>}<div className="module-pagination"><button className="button" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</button><span>{Math.min(page, pages - 1) + 1} / {pages}</span><button className="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{t("下一页")}</button></div></>}
    {view === 'detail' && <><SubpageHeader title={t("账目详情")} onBack={() => { if (!busy)
        go(detailSource.current); }}/>{current ? <><h3>{current.note || t(current.category)}</h3><p className="wallet-detail-amount">{t("{p0}{p1} 元", { p0: current.type === 'income' ? '+' : '−', p1: money(current.amountCents) })}</p><p>{t(current.category)} · {current.date}</p><div className="module-actions"><button className="button button--primary" disabled={busy} onClick={() => edit(current)}>{t("编辑账目")}</button><button className="button" disabled={busy} onClick={() => setDeleting(true)}>{t("删除")}</button></div>{deleting && <div className="inline-confirm"><p>{t("删除这笔记录后，记账结余会重新计算。")}</p><button className="button" disabled={busy} onClick={() => void run(async () => { await db.transaction('rw', db.meta, db.pocketEntries, db.drafts, async () => { await removePocketEntry({ datasetId, entryId: current.id }); await db.drafts.delete(entryDraftId(datasetId, current.id)); }); setDeleting(false); go(detailSource.current); setMessage(t("账目已删除。")); })}>{t("确认删除")}</button><button className="text-button" disabled={busy} onClick={() => setDeleting(false)}>{t("保留")}</button></div>}</> : <p>{t("这笔记录已不存在。")}</p>}</>}
    {view === 'entry' && (editingId && !editing ? <><SubpageHeader title={t("账目已不存在")} onBack={() => go(entrySource.current)}/><p>{t("这笔记录已在另一处删除，未提交草稿没有覆盖其他账目。")}</p></> : <EntryEditor key={`${datasetId}:${editingId ?? 'new'}`} datasetId={datasetId} original={editing} balance={totals.balance} onBack={() => go(entrySource.current)} onBusyChange={reportBusy} onSaved={() => { go(entrySource.current); setMessage(editingId ? t("账目已更新。") : t("记好这一笔了。")); }}/>)}
    {view === 'goal' && <><SubpageHeader title={t("存钱小愿望")} onBack={() => { if (!busy)
        go('overview'); }}/><form className="module-form" onSubmit={event => { event.preventDefault(); void run(async () => { await goalDraft.flush(); await savePocketGoal({ datasetId, ...goalDraft.value }); await goalDraft.clear(); go('overview'); setMessage(t("愿望已保存。")); }); }}><label>{t("我的存钱愿望")}<input required maxLength={60} value={goalDraft.value.title} onChange={event => goalDraft.update(before => ({ ...before, title: event.target.value }))} disabled={busy}/></label><div className="module-form-grid"><label>{t("目标金额（元）")}<input inputMode="decimal" required value={goalDraft.value.target} onChange={event => goalDraft.update(before => ({ ...before, target: event.target.value }))} disabled={busy}/></label><label>{t("目前已攒（元）")}<input inputMode="decimal" required value={goalDraft.value.saved} onChange={event => goalDraft.update(before => ({ ...before, saved: event.target.value }))} disabled={busy}/></label></div><p className="module-hint">{t("已攒金额单独记录，不会算作收入。")}</p><button className="button button--primary" disabled={busy}>{busy ? t("保存中…") : t("保存愿望")}</button></form></>}
    <p className="pocket-wallet__footer">{t("这里记真钱，家具用积分。")}</p>
  </div>;
}
