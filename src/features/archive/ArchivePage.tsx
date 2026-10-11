import { t, localeTag } from '../../i18n';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type AiOperationRecord, type RoomRecord } from '../../storage/db';
import { NewChapterWizard } from '../chapter/NewChapterWizard';
import { JournalHistory } from '../journal/JournalPanel';
import { SubpageHeader } from '../../components/ModuleShell';
import { catalogById } from '../../config/catalog';
import type { ChapterCaptureMetadata } from '../../domain/chapters';
function SavedImage({ imageId, alt }: {
    imageId?: string;
    alt: string;
}) {
    const image = useLiveQuery(() => imageId ? db.images.get(imageId) : undefined, [imageId]);
    const [url, setUrl] = useState('');
    useEffect(() => { if (!image) {
        setUrl('');
        return;
    } const objectUrl = URL.createObjectURL(image.blob); setUrl(objectUrl); return () => URL.revokeObjectURL(objectUrl); }, [image]);
    return url ? <img src={url} alt={alt}/> : <div className="archive-image-fallback" role="img" aria-label={alt}>{t("还没有照片")}</div>;
}
export function ArchivePage({ datasetId, chapterId, room, growth, spendable, capture, getCaptureMetadata, onComplete, onBusyChange, onHandleAiTask }: {
    datasetId: string;
    chapterId: string;
    room: RoomRecord;
    growth: number;
    spendable: number;
    capture: () => Promise<Blob>;
    getCaptureMetadata?: () => ChapterCaptureMetadata;
    onComplete: () => void;
    onBusyChange?: (busy: boolean) => void;
    onHandleAiTask?: (kind: AiOperationRecord['kind']) => void;
}) {
    const data = useLiveQuery(async () => ({ chapters: await db.chapters.where('datasetId').equals(datasetId).toArray(), photos: await db.roomPhotos.where('datasetId').equals(datasetId).toArray(), futures: await db.futures.where('datasetId').equals(datasetId).toArray(), ledger: await db.ledger.where('datasetId').equals(datasetId).toArray(), completions: await db.completions.where('datasetId').equals(datasetId).toArray(), profile: await db.profiles.where('chapterId').equals(chapterId).first(), transitions: await db.transitions.where('datasetId').equals(datasetId).toArray(), items: await db.items.where('datasetId').equals(datasetId).toArray(), goals: await db.goals.where('datasetId').equals(datasetId).toArray() }), [datasetId, chapterId]);
    const [selectedId, setSelectedId] = useState<string>();
    const [tab, setTab] = useState<'review' | 'journal' | 'photos' | 'future'>('review');
    const [wizard, setWizard] = useState(false), [page, setPage] = useState(0);
    const [chapterPage, setChapterPage] = useState(0);
    const [picture, setPicture] = useState<string>();
    const [selectedLayout, setSelectedLayout] = useState<string>();
    const [layoutPage, setLayoutPage] = useState(0);
    const [reviewDetail, setReviewDetail] = useState<'vision' | 'inheritance'>();
    const [reviewPage, setReviewPage] = useState(0);
    if (!data)
        return <p role="status">{t("正在打开生活档案…")}</p>;
    if (wizard)
        return <NewChapterWizard datasetId={datasetId} chapterId={chapterId} room={room} growth={growth} spendable={spendable} capture={capture} getCaptureMetadata={getCaptureMetadata} onBack={() => setWizard(false)} onComplete={onComplete} onBusyChange={onBusyChange} onHandleAiTask={onHandleAiTask}/>;
    const sorted = [...data.chapters].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const chapter = sorted.find(row => row.id === selectedId);
    const profile = chapter?.status === 'current' ? data.profile : chapter?.profileSnapshot;
    const summary = profile?.idealSummary?.trim() || profile?.description?.trim() || '';
    const transitions = data.transitions.filter(row => row.fromChapterId === selectedId || row.toChapterId === selectedId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (chapter && reviewDetail) {
        const chunks = summary.match(/[\s\S]{1,600}/g) ?? [];
        const inherited = transitions.flatMap(transition => {
            const relation = t("{p0} → {p1}", { p0: data.chapters.find(row => row.id === transition.fromChapterId)?.title ?? t("原篇章"), p1: data.chapters.find(row => row.id === transition.toChapterId)?.title ?? t("新篇章") });
            return [...transition.itemIds.map(id => ({ id: `${transition.id}:item:${id}`, relation, kind: t("物品"), title: catalogById.get(data.items.find(item => item.id === id)?.catalogId ?? '')?.name ?? t("历史物品") })), ...transition.carriedGoalIds.map(id => ({ id: `${transition.id}:goal:${id}`, relation, kind: t("目标"), title: data.goals.find(goal => goal.id === id)?.title ?? t("历史目标") }))];
        });
        const pages = Math.max(1, reviewDetail === 'vision' ? chunks.length : Math.ceil(inherited.length / 6));
        const currentPage = Math.min(reviewPage, pages - 1);
        return <div className="archive-short"><SubpageHeader title={reviewDetail === 'vision' ? t("当时的愿景") : t("篇章继承")} onBack={() => setReviewDetail(undefined)}/><p className="module-hint">{t("{p0} · 只读回顾", { p0: chapter.title })}</p>
      {reviewDetail === 'vision' ? <>{profile?.horizonYears && <p>{t("{p0} 年愿景", { p0: profile.horizonYears })}</p>}<p style={{ whiteSpace: 'pre-wrap' }}>{chunks[currentPage] || t("这一章没有保存愿景。")}</p></> : <>{transitions.map(transition => <p className="module-hint" key={transition.id}>{t("{p0} → {p1}：{p2} 件物品、{p3} 个目标", { p0: data.chapters.find(row => row.id === transition.fromChapterId)?.title ?? t("原篇章"), p1: data.chapters.find(row => row.id === transition.toChapterId)?.title ?? t("新篇章"), p2: transition.itemIds.length, p3: transition.carriedGoalIds.length })}</p>)}<ul className="archive-inheritance-list">{inherited.slice(currentPage * 6, (currentPage + 1) * 6).map(row => <li key={row.id}><strong>{row.kind} · {row.title}</strong><p className="module-hint">{row.relation}</p></li>)}</ul>{!transitions.length && <p>{t("这一章还没有继承记录。")}</p>}</>}
      {pages > 1 && <div className="module-pagination"><button className="button" disabled={!currentPage} onClick={() => setReviewPage(currentPage - 1)}>{t("上一页")}</button><span>{currentPage + 1} / {pages}</span><button className="button" disabled={currentPage >= pages - 1} onClick={() => setReviewPage(currentPage + 1)}>{t("下一页")}</button></div>}
    </div>;
    }
    const photos = data.photos.filter(row => row.chapterId === selectedId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const futures = data.futures.filter(row => row.chapterId === selectedId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const chapterGrowth = data.ledger.filter(row => row.chapterId === selectedId && ['reward', 'reward_adjustment'].includes(row.type)).reduce((sum, row) => sum + row.amount, 0);
    const actions = data.completions.filter(row => row.chapterId === selectedId && row.status !== 'deleted');
    const layoutIds = [...new Set([...photos].reverse().map(photo => photo.layoutSnapshotId))];
    const groups = [...layoutIds].reverse().map(id => ({ id, number: layoutIds.indexOf(id) + 1, photos: photos.filter(photo => photo.layoutSnapshotId === id) }));
    const selectedGroup = groups.find(group => group.id === selectedLayout);
    const groupPhotos = selectedGroup?.photos ?? [];
    const images = tab === 'future' ? futures.map(row => ({ id: row.id, imageId: row.imageId, name: t("未来的家 · 第 {p0} 版", { p0: row.version }), description: row.reflection, date: row.createdAt, layout: '' })) : groupPhotos.map(row => ({ id: row.id, imageId: row.imageId, name: row.name, description: '', date: row.createdAt, layout: row.layoutSnapshotId }));
    const chosen = images.find(row => row.id === picture);
    if (chosen)
        return <div className="archive-image-view"><SubpageHeader title={chosen.name} onBack={() => setPicture(undefined)}/><SavedImage imageId={chosen.imageId} alt={chosen.name}/><p>{new Date(chosen.date).toLocaleString(localeTag())}</p>{chosen.description && <p>{chosen.description}</p>}<div className="module-pagination"><button className="button" disabled={images.indexOf(chosen) === 0} onClick={() => setPicture(images[images.indexOf(chosen) - 1].id)}>{t("上一张")}</button><span>{images.indexOf(chosen) + 1} / {images.length}</span><button className="button" disabled={images.indexOf(chosen) >= images.length - 1} onClick={() => setPicture(images[images.indexOf(chosen) + 1].id)}>{t("下一张")}</button></div></div>;
    if (!chapter)
        return <div className="archive-short"><div className="module-section-heading"><p>{t("留在这里的，都是你的日常。")}</p><button className="button button--primary" onClick={() => setWizard(true)}>{t("开启新篇章")}</button></div><div className="archive-chapter-grid">{sorted.slice(chapterPage * 6, (chapterPage + 1) * 6).map(row => { const cover = data.photos.filter(photo => photo.chapterId === row.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.imageId ?? row.coverImageId; return <button key={row.id} className="archive-chapter-card" onClick={() => { setSelectedId(row.id); setTab('review'); setPage(0); setSelectedLayout(undefined); setLayoutPage(0); }}><SavedImage imageId={cover} alt={t("{p0}的房间", { p0: row.title })}/><span>{row.status === 'current' ? t("正在书写") : t("已归档")}</span><strong>{row.title}</strong><small>{new Date(row.startedAt).toLocaleDateString(localeTag())}</small></button>; })}</div>{sorted.length > 6 && <div className="module-pagination"><button className="button" disabled={!chapterPage} onClick={() => setChapterPage(chapterPage - 1)}>{t("上一页")}</button><span>{chapterPage + 1} / {Math.ceil(sorted.length / 6)}</span><button className="button" disabled={(chapterPage + 1) * 6 >= sorted.length} onClick={() => setChapterPage(chapterPage + 1)}>{t("下一页")}</button></div>}</div>;
    const pages = Math.max(1, Math.ceil(images.length / 6));
    const imageList = <>{!images.length ? <p className="module-empty">{tab === 'photos' ? t("这一章还没有保存照片。") : t("未来的家生成后会放在这里。")}</p> : <><div className="archive-photo-grid">{images.slice(page * 6, (page + 1) * 6).map(row => <button key={row.id} onClick={() => setPicture(row.id)}><SavedImage imageId={row.imageId} alt={row.name}/><strong>{row.name}</strong><small>{new Date(row.date).toLocaleString(localeTag())}</small></button>)}</div>{pages > 1 && <div className="module-pagination"><button className="button" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</button><span>{page + 1} / {pages}</span><button className="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{t("下一页")}</button></div>}</>}</>;
    if (tab === 'photos' && selectedGroup)
        return <div className="archive-short"><SubpageHeader title={t("{p0} · 布局 {p1}", { p0: chapter.title, p1: selectedGroup.number })} onBack={() => setSelectedLayout(undefined)}/><p className="module-hint">{t("同一份布局的 {p0} 张照片，保留各自拍摄时的角度与光线。", { p0: selectedGroup.photos.length })}</p>{imageList}</div>;
    return <div className="archive-short"><SubpageHeader title={chapter.title} onBack={() => setSelectedId(undefined)}/><div className="module-tabs" aria-label={t("篇章内容")}>{([['review', t("回顾")], ['journal', t("手记")], ['photos', t("房间照片")], ['future', t("未来的家")]] as const).map(([value, label]) => <button key={value} aria-pressed={tab === value} onClick={() => { setTab(value); setPage(0); setSelectedLayout(undefined); }}>{label}</button>)}</div>
    {tab === 'review' && <><div className="archive-review-cover"><SavedImage imageId={photos[0]?.imageId ?? chapter.coverImageId} alt={t("{p0}的房间", { p0: chapter.title })}/></div><p>{summary ? `${summary.slice(0, 140)}${summary.length > 140 ? '…' : ''}` : chapter.status === 'current' ? t("这一章还在慢慢书写。") : t("留住这一段生活。")}</p><div className="module-actions">{summary && <button className="button" onClick={() => { setReviewPage(0); setReviewDetail('vision'); }}>{t("查看当时愿景")}</button>}<button className="button" onClick={() => { setReviewPage(0); setReviewDetail('inheritance'); }}>{t("查看继承记录")}</button></div><div className="module-stat-row"><span><strong>{chapterGrowth}</strong>{t(" 本章积分")}</span><span><strong>{actions.length}</strong>{t(" 件已记下的小事")}</span></div><p className="module-hint">{new Date(chapter.startedAt).toLocaleDateString(localeTag())}{chapter.endedAt ? ` — ${new Date(chapter.endedAt).toLocaleDateString(localeTag())}` : t(" — 至今")}</p>{chapter.status === 'current' && <button className="button" onClick={() => setWizard(true)}>{t("开启新篇章")}</button>}</>}
    {tab === 'journal' && <JournalHistory datasetId={datasetId} chapterId={chapterId} historyChapterId={chapter.id}/>}
    {tab === 'photos' && <>{!groups.length ? <p className="module-empty">{t("这一章还没有保存照片。")}</p> : <><div className="archive-photo-grid" aria-label={t("照片布局分组")}>{groups.slice(layoutPage * 6, (layoutPage + 1) * 6).map(group => <button key={group.id} onClick={() => { setSelectedLayout(group.id); setPage(0); }}><SavedImage imageId={group.photos[0].imageId} alt={t("布局 {p0}的最近照片", { p0: group.number })}/><strong>{t("布局 {p0}", { p0: group.number })}</strong><small>{t("{p0} 张照片 · 最近拍摄 {p1}", { p0: group.photos.length, p1: new Date(group.photos[0].createdAt).toLocaleDateString(localeTag()) })}</small></button>)}</div>{groups.length > 6 && <div className="module-pagination"><button className="button" disabled={!layoutPage} onClick={() => setLayoutPage(layoutPage - 1)}>{t("上一页")}</button><span>{layoutPage + 1} / {Math.ceil(groups.length / 6)}</span><button className="button" disabled={(layoutPage + 1) * 6 >= groups.length} onClick={() => setLayoutPage(layoutPage + 1)}>{t("下一页")}</button></div>}</>}</>}
    {tab === 'future' && imageList}
  </div>;
}
