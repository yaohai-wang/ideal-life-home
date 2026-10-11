import { t, localized } from '../../i18n';
import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type AiOperationRecord, type RoomRecord } from '../../storage/db';
import { inheritanceLimit } from '../../domain/actions';
import { startNewChapter, type ChapterCaptureMetadata } from '../../domain/chapters';
import { useModuleDraft } from '../../hooks/useModuleDraft';
import { catalogById } from '../../config/catalog';
import { FurniturePreview } from '../home/FurniturePreview';
import { SubpageHeader } from '../../components/ModuleShell';
const steps = localized(['回顾', '物品', '目标', '新设定', '确认']);
export function NewChapterWizard({ datasetId, chapterId, room, growth, spendable, capture, getCaptureMetadata, onBack, onComplete, onBusyChange, onHandleAiTask }: {
    datasetId: string;
    chapterId: string;
    room: RoomRecord;
    growth: number;
    spendable: number;
    capture: () => Promise<Blob>;
    getCaptureMetadata?: () => ChapterCaptureMetadata;
    onBack: () => void;
    onComplete: () => void;
    onBusyChange?: (busy: boolean) => void;
    onHandleAiTask?: (kind: AiOperationRecord['kind']) => void;
}) {
    const data = useLiveQuery(async () => ({ chapters: await db.chapters.where('datasetId').equals(datasetId).toArray(), items: await db.items.where('chapterId').equals(chapterId).toArray(), goals: await db.goals.where('chapterId').equals(chapterId).filter(goal => goal.status === 'active').toArray(), tasks: await db.tasks.where('chapterId').equals(chapterId).toArray(), operations: await db.aiOperations.where('chapterId').equals(chapterId).filter(operation => operation.datasetId === datasetId && !['saved', 'abandoned'].includes(operation.status)).toArray() }), [datasetId, chapterId]);
    const draft = useModuleDraft(datasetId, 'chapter', chapterId, { chapterId, step: 0, itemIds: [] as string[], goalIds: [] as string[], title: '', directions: '', description: '', operationId: crypto.randomUUID(), expectedRoomRevision: room.revision });
    const [page, setPage] = useState(0), [search, setSearch] = useState('');
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const busyRef = useRef(false);
    if (!data || !draft.ready)
        return <p role="status">{t("正在打开新篇章…")}</p>;
    const value = draft.value, limit = inheritanceLimit(data.items.length), step = value.step;
    const patch = (changes: Partial<typeof value>) => draft.update(before => ({ ...before, ...changes }));
    const filtered = data.items.filter(item => (catalogById.get(item.catalogId)?.name ?? '').includes(search));
    const itemPages = Math.max(1, Math.ceil(filtered.length / 8));
    const toggle = (id: string, key: 'itemIds' | 'goalIds') => patch({ [key]: value[key].includes(id) ? value[key].filter(row => row !== id) : [...value[key], id] });
    const next = () => { if (step === 3 && !value.title.trim()) {
        setError(t("请写下新篇章的名称。"));
        return;
    } setError(''); patch({ step: step + 1, expectedRoomRevision: room.revision }); setPage(0); };
    async function submit() { if (busyRef.current)
        return; busyRef.current = true; setBusy(true); onBusyChange?.(true); setError(''); try {
        await draft.flush();
        if (room.revision !== value.expectedRoomRevision) {
            patch({ expectedRoomRevision: room.revision });
            throw new Error(t("房间已有修改，请检查当前摘要后再次确认。"));
        }
        const captureMetadata = getCaptureMetadata?.();
        const image = await capture();
        await startNewChapter({ fromChapterId: chapterId, expectedRoomRevision: value.expectedRoomRevision, operationId: value.operationId, selectedItemIds: value.itemIds, selectedGoalIds: value.goalIds, title: value.title, directions: value.directions.split(/[，,、]/).map(row => row.trim()).filter(Boolean), description: value.description, roomImage: image, captureMetadata, draftId: draft.id, reviewedAiOperations: data!.operations.map(({ id, status, updatedAt }) => ({ id, status, updatedAt })) });
        await draft.clear();
        onComplete();
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("新篇章暂时无法建立。"));
    }
    finally {
        busyRef.current = false;
        setBusy(false);
        onBusyChange?.(false);
    } }
    return <div className="chapter-short-wizard"><SubpageHeader title={t("开启新篇章")} onBack={() => { if (!busy) {
        if (step)
            patch({ step: step - 1 });
        else
            onBack();
    } }}/><div className="wizard-short-progress" aria-label={t("第 {p0} 步，共 5 步", { p0: step + 1 })}><span>{step + 1} / 5</span><strong>{steps[step]}</strong><small>{t("草稿自动保存")}</small></div>
    {step === 0 && <><h3>{t("为下一段生活留出位置")}</h3><p>{t("旧房间和记录会归档。房型、楼层、积分和零钱继续保留。")}</p><div className="module-stat-row"><span><strong>{data.items.length}</strong>{t(" 件物品")}</span><span><strong>{limit}</strong>{t(" 件可带入")}</span><span><strong>{data.goals.length}</strong>{t(" 个进行中目标")}</span></div><p>{t("新房间不放置旧家具，选中的物品会进入新背包。")}</p></>}
    {step === 1 && <><div className="module-section-heading"><h3>{t("带走哪些物品？")}</h3><strong>{value.itemIds.length} / {limit}</strong></div><p className="module-hint">{t("物品总数的 10%，向下取整。{p0}", { p0: limit === 0 ? t("本章不足 10 件，本次不带入物品。") : '' })}</p><input type="search" aria-label={t("查找带入物品")} placeholder={t("搜索物品")} value={search} onChange={e => { setSearch(e.target.value); setPage(0); }}/><div className="chapter-item-grid">{filtered.slice(page * 8, (page + 1) * 8).map(item => <label key={item.id}><input type="checkbox" checked={value.itemIds.includes(item.id)} disabled={busy || (!value.itemIds.includes(item.id) && value.itemIds.length >= limit)} onChange={() => toggle(item.id, 'itemIds')}/><FurniturePreview catalogId={item.catalogId}/><span>{catalogById.get(item.catalogId)?.name}</span></label>)}</div>{itemPages > 1 && <div className="module-pagination"><button className="button" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</button><span>{page + 1} / {itemPages}</span><button className="button" disabled={page >= itemPages - 1} onClick={() => setPage(page + 1)}>{t("下一页")}</button></div>}</>}
    {step === 2 && <><h3>{t("选择想继续的目标")}</h3><p className="module-hint">{t("只带入选中目标和其中未完成的行动。")}</p><div className="chapter-goal-options">{data.goals.map(goal => <label key={goal.id}><input type="checkbox" checked={value.goalIds.includes(goal.id)} onChange={() => toggle(goal.id, 'goalIds')}/><span>{goal.title}<small>{t("{p0} 件未完成行动", { p0: data.tasks.filter(task => task.goalId === goal.id && task.status === 'active').length })}</small></span></label>)}</div>{!data.goals.length && <p>{t("当前没有需要继续的目标，可以进入下一步。")}</p>}</>}
    {step === 3 && <div className="module-form"><label>{t("篇章名称")}<input maxLength={40} value={value.title} placeholder={t("第{p0}章", { p0: data.chapters.length + 1 })} onChange={e => patch({ title: e.target.value })}/></label><label>{t("生活方向（选填）")}<input value={value.directions} placeholder={t("健康、学习、自由")} onChange={e => patch({ directions: e.target.value })} maxLength={120}/></label><label>{t("想写下的一句话（选填）")}<textarea value={value.description} onChange={e => patch({ description: e.target.value })} rows={3} maxLength={1000}/></label></div>}
    {step === 4 && <><h3>{value.title}</h3><dl className="simple-facts"><div><dt>{t("保留")}</dt><dd>{t("房型与建筑设置、{p0} 可用积分、{p1} 累计积分、零钱账本", { p0: spendable, p1: growth })}</dd></div><div><dt>{t("带入")}</dt><dd>{t("{p0} 件物品、{p1} 个目标", { p0: value.itemIds.length, p1: value.goalIds.length })}</dd></div><div><dt>{t("归档")}</dt><dd>{t("旧篇章记录、房间与照片")}</dd></div></dl>{data.operations.length > 0 && <div className="chapter-pending-summary"><strong>{t("将放弃 {p0} 个未完成请求", { p0: data.operations.length })}</strong><ul>{data.operations.map(operation => <li key={operation.id}>{({ life: t("愿景整理"), daily: t("手记评估"), 'daily-correction': t("手记更正"), future: t("未来图片"), goal: t("目标建议"), room: t("房间建议") })[operation.kind]} · {({ pending: t("待处理"), running: t("处理中"), received: t("待确认或保存"), unknown: t("状态待查询"), failed: t("未完成"), saved: t("已保存"), abandoned: t("已放弃") })[operation.status]}{onHandleAiTask && <button type="button" className="text-button" disabled={busy} onClick={() => onHandleAiTask(operation.kind)}>{t("返回处理")}</button>}</li>)}</ul><p className="module-hint">{t("确认后这些请求不再写入记录，稍后返回的结果也不会影响新篇章。已保存的记录保留在旧篇章。")}</p></div>}<p>{t("完成后直接进入新房间，带入物品放在家具库。")}</p></>}
    {(error || draft.error) && <p className="space-error" role="alert">{error || draft.error}</p>}
    <footer className="module-form-footer"><button className="button" disabled={busy} onClick={() => { if (step === 0)
        onBack();
    else {
        patch({ step: step - 1 });
        setError('');
    } }}>{step ? t("上一步") : t("暂时返回")}</button>{step === 4 && data.operations.length > 0 && !onHandleAiTask && <button className="button" disabled={busy} onClick={onBack}>{t("返回处理")}</button>}<button className="button button--primary" disabled={busy} onClick={step < 4 ? next : () => void submit()}>{busy ? t("正在归档…") : step < 4 ? t("下一步") : data.operations.length ? t("放弃这些任务并开启新篇章") : t("确认开启新篇章")}</button></footer>
  </div>;
}
