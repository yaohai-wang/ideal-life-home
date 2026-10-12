import { t, translateError, canonicalPreset, translatePreset } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { blobToDataUrl } from '../../ai/client';
import { recoverAiTask, startAiTask } from '../../ai/task-coordinator';
import { beginAiOperation } from '../../domain/ai-operations';
import { saveFutureReflection } from '../../domain/future';
import { useModuleDraft } from '../../hooks/useModuleDraft';
import { db, type FutureHomeRecord } from '../../storage/db';
import { PhotoImage } from '../home/PhotoPanel';
import { useModuleBack } from '../../components/ModuleShell';
import './future.css';
interface FutureProps {
    chapterId: string;
    onGenerated?: () => void;
    onTakePhoto?: () => void;
    selectedPhotoId?: string;
    onPhotoSelectionHandled?: () => void;
}
type FutureStep = 'source' | 'style' | 'result' | 'reflection';
const futureStyles = ['自然温暖', '明亮极简', '复古舒适', '未来都市'];
const futureDegrees = ['贴近现实', '适度未来', '大胆想象'];
export function FuturePage(props: FutureProps) {
    const meta = useLiveQuery(() => db.meta.get('singleton'), []);
    return meta ? <FutureContent key={meta.activeDatasetId + props.chapterId} {...props} datasetId={meta.activeDatasetId}/> : <p>{t("正在打开未来的家…")}</p>;
}
function ReflectionEditor({ work, onBack }: {
    work: FutureHomeRecord;
    onBack: () => void;
}) {
    const draft = useModuleDraft(work.datasetId, 'future-reflection', work.id, { chapterId: work.chapterId, text: work.reflection });
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    return <div className="future-note"><button className="button" onClick={onBack}>{t("返回作品")}</button><h3>{t("关于这幅画，想记下什么？")}</h3><textarea aria-label={t("作品随手记")} rows={6} maxLength={3000} value={draft.value.text} disabled={!draft.ready || busy} onChange={event => draft.update({ ...draft.value, text: event.target.value })} placeholder={t("喜欢的细节、向往的生活，都可以写在这里。")}/><p className="future-caption">{t("草稿随这份作品保留。")}</p>{(error || draft.error) && <p role="alert" className="space-error">{translateError(error || draft.error)}</p>}<button className="button button--primary" disabled={busy || !draft.ready} onClick={async () => { setBusy(true); try {
        const version = await draft.flush();
        await saveFutureReflection(work.id, draft.value.text, db, version);
        onBack();
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("暂时没有保存成功。"));
    }
    finally {
        setBusy(false);
    } }}>{t("保存随手记")}</button></div>;
}
function FutureContent({ datasetId, chapterId, onGenerated, onTakePhoto, selectedPhotoId, onPhotoSelectionHandled }: FutureProps & {
    datasetId: string;
}) {
    const photos = useLiveQuery(() => db.roomPhotos.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
    const chapters = useLiveQuery(() => db.chapters.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
    const futureRows = useLiveQuery(() => db.futures.where('chapterId').equals(chapterId).toArray(), [chapterId]);
    const futures = futureRows ?? [];
    const profile = useLiveQuery(() => db.profiles.where('chapterId').equals(chapterId).first(), [chapterId]);
    const goals = useLiveQuery(() => db.goals.where('chapterId').equals(chapterId).filter(goal => goal.status === 'active').toArray(), [chapterId]) ?? [];
    const operations = useLiveQuery(() => db.aiOperations.where('chapterId').equals(chapterId).filter(operation => operation.kind === 'future').toArray(), [chapterId]) ?? [];
    const draft = useModuleDraft(datasetId, 'future', chapterId, { chapterId, photoId: '', style: "自然温暖", degree: "适度未来", step: 'source' as FutureStep });
    const [view, setView] = useState<FutureStep>('result');
    const [selectedWorkId, setSelectedWorkId] = useState('');
    const [compare, setCompare] = useState<'future' | 'source'>('future');
    const [page, setPage] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [configured, setConfigured] = useState<boolean>();
    const [serviceNotice, setServiceNotice] = useState('');
    const resumed = useRef(false);
    const ordered = [...photos].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const currentPhoto = ordered.find(photo => photo.chapterId === chapterId);
    const source = photos.find(photo => photo.id === draft.value.photoId) ?? currentPhoto;
    const works = [...futures].sort((a, b) => b.version - a.version);
    const selected = works.find(work => work.id === selectedWorkId) ?? works[0];
    const selectedSource = photos.find(photo => photo.id === selected?.sourcePhotoId) ?? photos.find(photo => photo.layoutSnapshotId === selected?.snapshotId);
    const operation = [...operations].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const pending = operation && ['pending', 'running', 'unknown', 'received'].includes(operation.status);
    const effectiveView = view === 'result' && !selected && !pending ? 'source' : view;
    useModuleBack(effectiveView === 'style' ? () => go('source') : effectiveView === 'reflection' ? () => setView('result') : effectiveView === 'source' && selected ? () => setView('result') : undefined);
    useEffect(() => { fetch('/api/health').then(response => response.json()).then(value => {
        setConfigured(Boolean(value.capabilities?.image ?? value.aiConfigured));
        setServiceNotice(value.capabilities?.imageNotice ?? '');
    }).catch(() => setConfigured(false)); }, []);
    useEffect(() => { if (!resumed.current && draft.ready && futureRows) {
        resumed.current = true;
        if (!futureRows.length && !selectedPhotoId && draft.value.step === 'style')
            setView('style');
    } }, [draft.ready, futureRows, selectedPhotoId]);
    useEffect(() => { if (selectedPhotoId && draft.ready && photos.some(photo => photo.id === selectedPhotoId)) {
        draft.update({ ...draft.value, photoId: selectedPhotoId, step: 'source' });
        setView('source');
        onPhotoSelectionHandled?.();
    } }, [selectedPhotoId, draft.ready, photos.length]);
    useEffect(() => { if (!selectedPhotoId && operation?.status === 'saved' && futures.some(work => work.id === operation.id)) {
        setSelectedWorkId(operation.id);
        setView('result');
        onGenerated?.();
    } }, [operation?.id, operation?.status]);
    function go(step: FutureStep) { draft.update({ ...draft.value, step }); setView(step); setError(''); }
    async function generate() {
        if (!source || !profile?.description.trim() || !goals.length) {
            setError(t("请先在愿景板保存愿景与至少一个目标。"));
            return;
        }
        if (!configured || pending || busy)
            return;
        setBusy(true);
        setError('');
        try {
            const layout = await db.layoutSnapshots.get(source.layoutSnapshotId);
            const image = await db.images.get(source.imageId);
            if (!layout || !image || !source.camera || !source.resolvedEnvironment || !source.floorLevel)
                throw new Error(t("来源照片不完整，请重新拍摄。"));
            const operationId = crypto.randomUUID();
            const activeGoals = goals.map(({ title, direction, importance, urgency, difficulty }) => ({ title, direction, importance, urgency, difficulty }));
            const input = { snapshotId: layout.id, sourcePhotoId: source.id, currentProfile: profile, style: canonicalPreset(draft.value.style, futureStyles), futureDegree: canonicalPreset(draft.value.degree, futureDegrees), goals: activeGoals };
            const imageDataUrl = await blobToDataUrl(image.blob);
            await beginAiOperation({ id: operationId, kind: 'future', inputSnapshot: input, datasetId, chapterId });
            go('result');
            await startAiTask(operationId, '/api/future-homes', { operationId, snapshot: { ...layout, profile: source.profile, imageId: source.imageId, sourcePhotoId: source.id, camera: source.camera, floorLevel: source.floorLevel, resolvedEnvironment: source.resolvedEnvironment }, sourcePhotoId: source.id, currentProfile: profile, imageDataUrl, style: input.style, futureDegree: input.futureDegree, goals: activeGoals });
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("生成没有完成，请检查连接。"));
        }
        finally {
            setBusy(false);
        }
    }
    async function download() {
        if (!selected)
            return;
        const image = await db.images.get(selected.imageId);
        if (!image)
            return;
        const url = URL.createObjectURL(image.blob), link = document.createElement('a');
        link.href = url;
        link.download = t("未来的家-第{p0}版.png", { p0: selected.version });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
    return <section className="future-compact">
    {effectiveView !== 'reflection' && <div className="future-stepbar"><span className={effectiveView === 'source' ? 'is-current' : ''}>{t("1 选择照片")}</span><i>›</i><span className={effectiveView === 'style' ? 'is-current' : ''}>{t("2 想象风格")}</span><i>›</i><span className={effectiveView === 'result' ? 'is-current' : ''}>{t("3 未来的家")}</span></div>}
    {(error || draft.error) && <p role="alert" className="space-error">{translateError(error || draft.error)}</p>}
    {operation?.status === 'failed' && <p className="space-error" role="alert">{t("上一次生成未完成：{p0}", { p0: translateError(operation.error) })}<button className="button" onClick={() => go('style')}>{t("重新生成")}</button></p>}
    {effectiveView === 'source' && <>
      <div className="future-section-title"><div><h3>{t("从一个真实的空间出发")}</h3><p>{t("可以选择当前房间，也可以重访旧章节。生成时使用现在的愿景。")}</p></div>{onTakePhoto && <button className="button" onClick={onTakePhoto}>{t("去拍新照片")}</button>}</div>
      {!photos.length ? <div className="future-empty">{t("还没有房间照片。先留住一个喜欢的角度。")}</div> : <div className="future-sources">{ordered.slice(page * 6, page * 6 + 6).map(photo => <button className={source?.id === photo.id ? 'is-selected' : ''} key={photo.id} aria-pressed={source?.id === photo.id} onClick={() => draft.update({ ...draft.value, photoId: photo.id })}><PhotoImage imageId={photo.imageId} alt={photo.name}/><strong>{photo.name}</strong><small>{t("{p0} · {p1} 层", { p0: chapters.find(chapter => chapter.id === photo.chapterId)?.title, p1: photo.floorLevel })}</small></button>)}</div>}
      <div className="module-actions">{photos.length > 6 && <><button className="button" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</button><span>{page + 1}/{Math.ceil(photos.length / 6)}</span><button className="button" disabled={(page + 1) * 6 >= photos.length} onClick={() => setPage(page + 1)}>{t("下一页")}</button></>}{selected && <button className="button" onClick={() => setView('result')}>{t("返回作品")}</button>}<button className="button button--primary" disabled={!source || !draft.ready} onClick={() => { draft.update({ ...draft.value, photoId: source!.id, step: 'style' }); setView('style'); }}>{t("下一步")}</button></div>
    </>}
    {effectiveView === 'style' && <>
      <button className="button future-back" onClick={() => go('source')}>{t("返回选择照片")}</button>
      <div className="future-style-source">{source && <PhotoImage imageId={source.imageId} alt={source.name}/>}<div><strong>{source?.name ?? t("请选择来源照片")}</strong><p className="future-caption">{t("以这张照片的布置为准。")}</p></div></div>
      <fieldset className="future-choice"><legend>{t("喜欢什么感觉？")}</legend>{futureStyles.map(style => <button key={style} aria-pressed={style === canonicalPreset(draft.value.style, futureStyles)} onClick={() => draft.update({ ...draft.value, style })}>{t(style)}</button>)}</fieldset>
      <fieldset className="future-choice"><legend>{t("材质与光线的变化")}</legend>{futureDegrees.map(degree => <button key={degree} aria-pressed={degree === canonicalPreset(draft.value.degree, futureDegrees)} onClick={() => draft.update({ ...draft.value, degree })}>{t(degree)}</button>)}</fieldset>
      <p className="future-caption">{t("保留照片中的家具位置与朝向，只调整材质和光线。")}</p>
      {configured === false && <p className="future-caption">{serviceNotice ? t(serviceNotice) : t("AI 暂时不可用，你的选择已经保留。")}</p>}
      <div className="module-actions"><button className="button button--primary" disabled={!configured || !source || busy || Boolean(pending)} onClick={() => void generate()}>{t("画出未来的家")}</button></div>
    </>}
    {effectiveView === 'result' && <>
      {pending && <div className="future-task" role="status"><span>{operation.status === 'received' ? t("图片已经收到，正在保存。") : operation.status === 'unknown' ? t("这次生成的状态待确认，查询会沿用原请求。") : t("正在画出未来的家，离开页面也会继续。")}</span>{['unknown', 'received'].includes(operation.status) && <button className="button" disabled={busy} onClick={async () => { setBusy(true); try {
            await recoverAiTask(operation.id);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("暂时没能找回结果。"));
        }
        finally {
            setBusy(false);
        } }}>{operation.status === 'received' ? t("重试保存") : t("查询结果")}</button>}</div>}
      {selected ? <>
        <div className="future-view-toolbar"><div className="future-toggle"><button aria-pressed={compare === 'future'} onClick={() => setCompare('future')}>{t("未来")}</button><button aria-pressed={compare === 'source'} onClick={() => setCompare('source')}>{t("原照片")}</button></div><select aria-label={t("选择未来作品")} value={selected.id} onChange={event => { setSelectedWorkId(event.target.value); setCompare('future'); }}>{works.map(work => <option key={work.id} value={work.id}>{t("第 {p0} 版 · {p1}", { p0: work.version, p1: translatePreset(work.style, futureStyles) })}</option>)}</select></div>
        <figure className="future-single-image"><PhotoImage imageId={compare === 'future' ? selected.imageId : selectedSource?.imageId} alt={compare === 'future' ? t("未来的家第 {p0} 版", { p0: selected.version }) : t("本次使用的原照片")}/><figcaption>{compare === 'future' ? `${translatePreset(selected.style, futureStyles)} · ${translatePreset(selected.futureDegree, futureDegrees)}` : selectedSource?.name ?? t("历史来源照片")}</figcaption></figure>
        <div className="module-actions"><button className="button" onClick={() => void download()}>{t("下载图片")}</button><button className="button" onClick={() => setView('reflection')}>{t("随手记")}</button><button className="button button--primary" disabled={Boolean(pending)} onClick={() => go('source')}>{t("再画一张")}</button></div>
      </> : <div className="future-empty">{t("完成后，作品会自动保存在这里。")}</div>}
    </>}
    {effectiveView === 'reflection' && selected && <ReflectionEditor key={selected.id} work={selected} onBack={() => setView('result')}/>}
  </section>;
}
