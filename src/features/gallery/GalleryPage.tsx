import { t, localized } from '../../i18n';
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../storage/db";
import { toggleFavorite, saveInspirationDraft } from "../../domain/inspiration";
import { SubpageHeader } from "../../components/ModuleShell";
import { useModuleDraft } from "../../hooks/useModuleDraft";
import { useEffect, useRef, useState, type FormEvent } from 'react';
interface Example {
    id: string;
    title: string;
    direction: string;
    style: string;
    story: string;
    analysis: string;
    pixel: string;
    future: string;
}
const examples: Example[] = localized([
    { id: 'health', title: '让身体慢慢舒展的家', direction: '健康', style: '自然', story: '有地方伸展，也有地方歇一歇。', analysis: '这个空间把活动区域留在窗边，绿植和休息区围绕它展开。它表达的理想生活，是每天都有时间照顾身体，也允许自己安静休息。', pixel: '/examples/health-pixel.png', future: '/examples/health-future.jpg' },
    { id: 'learning', title: '每天都能安静阅读的家', direction: '学习', style: '温暖', story: '一盏灯，一本书，一个安静的角落。', analysis: '书桌与书架是房间的中心，窗边仍留着放松的角落。这个选择让持续学习成为日常的一部分，同时保留呼吸和休息的空间。', pixel: '/examples/learning-pixel.png', future: '/examples/learning-future.jpg' },
    { id: 'connection', title: '总有人愿意坐下来的家', direction: '社交', style: '温暖', story: '和朋友吃饭聊天，也能自在独处。', analysis: '宽大的餐桌和相向的座位，把相处放在空间中心。这个家想象的是一种愿意邀请朋友进来、也能自在独处的生活。', pixel: '/examples/connection-pixel.png', future: '/examples/connection-future.jpg' },
]);
function ExampleImage({ src, alt, pixel = false }: {
    src: string;
    alt: string;
    pixel?: boolean;
}) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [src]);
    return failed ? <div className="gallery-image-fallback" role="img" aria-label={alt}>{t("图片暂时无法显示")}</div> : <img src={src} alt={alt} loading="lazy" className={pixel ? 'gallery-pixel' : undefined} onError={() => setFailed(true)}/>;
}
type GalleryView = {
    chapterId: string;
    direction: string;
    style: string;
    onlyFavorites: boolean;
    exampleId: string;
    imageMode: 'pixel' | 'future';
    taking: boolean;
    listScroll: number;
    detailScroll: number;
    composeScroll: number;
};
const composeScope = (chapterId: string, exampleId: string) => `${chapterId}:${exampleId}`;
async function migrateComposeDraft(datasetId: string, chapterId: string) {
    await db.transaction('rw', db.meta, db.drafts, async () => {
        const meta = await db.meta.get('singleton');
        if (meta?.activeDatasetId !== datasetId)
            return;
        const old = await db.drafts.get(`inspiration-compose:${datasetId}:${chapterId}`);
        const exampleId = (old?.data as {
            exampleId?: string;
        } | undefined)?.exampleId;
        if (!old || !exampleId)
            return;
        const scopeId = composeScope(chapterId, exampleId), id = `inspiration-compose:${datasetId}:${scopeId}`;
        if (!await db.drafts.get(id))
            await db.drafts.put({ ...old, id, scopeId });
        await db.drafts.delete(old.id);
        await db.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
    });
}
function InspirationEditor({ datasetId, chapterId, example, onTransferred, onBusyChange }: {
    datasetId: string;
    chapterId: string;
    example: Example;
    onTransferred: () => Promise<void>;
    onBusyChange: (busy: boolean) => void;
}) {
    const draft = useModuleDraft(datasetId, 'inspiration-compose', composeScope(chapterId, example.id), { chapterId, exampleId: example.id, text: example.analysis, step: 'compose' });
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const busyRef = useRef(false), mounted = useRef(true);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busyRef.current)
            return;
        busyRef.current = true;
        setBusy(true);
        onBusyChange(true);
        setError('');
        try {
            await draft.flush();
            await saveInspirationDraft({ datasetId, chapterId, exampleId: example.id, text: draft.value.text });
            await draft.clear();
            if (mounted.current)
                await onTransferred();
        }
        catch (cause) {
            if (mounted.current)
                setError(cause instanceof Error ? cause.message : t("灵感暂未保存。"));
        }
        finally {
            busyRef.current = false;
            if (mounted.current) {
                setBusy(false);
                onBusyChange(false);
            }
        }
    }
    if (!draft.ready)
        return <p role="status">{t("正在打开灵感草稿…")}</p>;
    return <form className="module-form" onSubmit={submit}>{(error || draft.error) && <p role="alert" className="space-error">{error || draft.error}</p>}<label>{t("想带到愿景板的话")}<textarea aria-label={t("想带到愿景板的话")} value={draft.value.text} onChange={event => draft.update({ ...draft.value, text: event.target.value })} rows={5} maxLength={2000} required disabled={busy}/></label><p className="module-hint">{t("先带入草稿，在愿景板确认后才改变已保存的愿景。")}</p><button className="button button--primary" disabled={busy}>{busy ? t("正在保存…") : t("带入愿景草稿")}</button></form>;
}
export function GalleryPage({ datasetId, chapterId, onOpenVision }: {
    datasetId: string;
    chapterId: string;
    onOpenVision: () => void;
}) {
    const view = useModuleDraft<GalleryView>(datasetId, 'gallery-view', chapterId, { chapterId, direction: "全部", style: "全部", onlyFavorites: false, exampleId: '', imageMode: 'future', taking: false, listScroll: 0, detailScroll: 0, composeScroll: 0 });
    const favorites = useLiveQuery(() => db.favorites.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [migrated, setMigrated] = useState(false);
    const root = useRef<HTMLDivElement>(null), mounted = useRef(true);
    const value = view.value, selected = examples.find(example => example.id === value.exampleId);
    const stage = selected ? value.taking ? 'composeScroll' : 'detailScroll' : 'listScroll';
    useEffect(() => { mounted.current = true; void migrateComposeDraft(datasetId, chapterId).then(() => { if (mounted.current)
        setMigrated(true); }).catch(() => { if (mounted.current)
        setError(t("灵感草稿暂时无法读取，请重新打开。")); }); return () => { mounted.current = false; }; }, [datasetId, chapterId]);
    useEffect(() => { if (!view.ready || !migrated)
        return; const frame = requestAnimationFrame(() => root.current?.closest('.module-shell__body')?.scrollTo(0, value[stage])); return () => cancelAnimationFrame(frame); }, [stage, value.exampleId, view.ready, migrated]);
    function change(changes: Partial<GalleryView>) { const scroll = root.current?.closest('.module-shell__body')?.scrollTop ?? 0; view.update(before => ({ ...before, [stage]: scroll, ...changes })); }
    const visible = examples.filter(example => (value.direction === "全部" || example.direction === value.direction) && (value.style === "全部" || example.style === value.style) && (!value.onlyFavorites || favorites.some(row => row.exampleId === example.id)));
    const favorite = (id: string) => favorites.some(row => row.exampleId === id);
    async function star(id: string) { setError(''); try {
        await toggleFavorite(datasetId, id);
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("收藏未保存。"));
    } }
    if (error && !migrated)
        return <p role="alert" className="space-error">{error}</p>;
    if (!view.ready || !migrated)
        return <p role="status">{t("正在打开灵感小屋…")}</p>;
    return <div ref={root} className={selected ? 'inspiration-detail' : 'inspiration-list'}>
    {(error || view.error) && <p role="alert" className="space-error">{error || view.error}</p>}
    {selected ? <><SubpageHeader title={value.taking ? t("带走一个灵感") : selected.title} onBack={() => { if (!busy)
            change(value.taking ? { taking: false } : { exampleId: '', taking: false }); }}/><p className="module-hint">{t("示例作品 · {p0} · {p1}", { p0: t(selected.direction), p1: t(selected.style) })}</p>
      {value.taking ? <InspirationEditor key={`${chapterId}:${selected.id}`} datasetId={datasetId} chapterId={chapterId} example={selected} onBusyChange={setBusy} onTransferred={async () => { try {
                change({ taking: false });
                await view.flush();
                if (mounted.current)
                    onOpenVision();
            }
            catch (cause) {
                if (mounted.current)
                    setError(cause instanceof Error ? cause.message : t("返回位置暂未保存，灵感仍在愿景草稿中。"));
            }
            finally {
                if (mounted.current)
                    setBusy(false);
            } }}/> : <>
        <div className="module-tabs"><button aria-pressed={value.imageMode === 'future'} onClick={() => change({ imageMode: 'future' })}>{t("未来想象")}</button><button aria-pressed={value.imageMode === 'pixel'} onClick={() => change({ imageMode: 'pixel' })}>{t("空间示例")}</button></div>
        <div className="inspiration-hero"><ExampleImage src={selected[value.imageMode]} alt={selected.title} pixel={value.imageMode === 'pixel'}/></div><p>{selected.story}</p><details className="quiet-details"><summary>{t("这个家的故事")}</summary><p>{selected.analysis}</p></details>
        <div className="module-actions"><button className="button button--primary" onClick={() => change({ taking: true })}>{t("带走灵感")}</button><button className="button" aria-pressed={favorite(selected.id)} onClick={() => void star(selected.id)}>{favorite(selected.id) ? t("已收藏") : t("收藏")}</button></div>
      </>}
    </> : <><p className="module-hint">{t("三个示例小家，给自己的生活找点灵感。")}</p><div className="module-tabs"><button aria-pressed={!value.onlyFavorites} onClick={() => change({ onlyFavorites: false, listScroll: 0 })}>{t("全部")}</button><button aria-pressed={value.onlyFavorites} onClick={() => change({ onlyFavorites: true, listScroll: 0 })}>{t("已收藏 · {p0}", { p0: favorites.length })}</button><details className="module-more"><summary>{t("筛选")}</summary><label>{t("生活方向")}<select value={value.direction} onChange={event => change({ direction: event.target.value, listScroll: 0 })}>{["全部", "健康", "学习", "社交"].map(direction => <option key={direction} value={direction}>{t(direction)}</option>)}</select></label><label>{t("空间风格")}<select value={value.style} onChange={event => change({ style: event.target.value, listScroll: 0 })}>{["全部", "自然", "温暖"].map(style => <option key={style} value={style}>{t(style)}</option>)}</select></label></details></div>
      <div className="inspiration-grid">{visible.map(example => <article key={example.id}><button className="inspiration-cover" onClick={() => change({ exampleId: example.id, taking: false, detailScroll: 0 })} aria-label={t("查看{p0}", { p0: example.title })}><ExampleImage src={example.future} alt={example.title}/><span>{t("示例作品 · {p0}", { p0: t(example.direction) })}</span><h3>{example.title}</h3><p>{example.story}</p></button><button className="text-button" aria-pressed={favorite(example.id)} onClick={() => void star(example.id)}>{favorite(example.id) ? t("★ 已收藏") : t("☆ 收藏")}</button></article>)}</div>
      {!visible.length && <div className="module-empty"><p>{value.onlyFavorites ? t("还没有符合条件的收藏。") : t("换个风格看看。")}</p><button className="button" onClick={() => change({ direction: "全部", style: "全部", onlyFavorites: false, listScroll: 0 })}>{t("查看全部示例")}</button></div>}
    </>}
  </div>;
}
