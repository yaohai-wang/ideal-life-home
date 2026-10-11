import { t, localeTag } from '../../i18n';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type PhotoCamera, type RoomRecord } from '../../storage/db';
import { captureRoomPhoto, discardPhotoDraft, photoDraftId, saveRoomPhoto, type PhotoDraft } from '../../domain/photos';
import { ModuleShell } from '../../components/ModuleShell';
import './photos.css';
export function PhotoImage({ imageId, alt }: {
    imageId?: string;
    alt: string;
}) {
    const image = useLiveQuery(() => imageId ? db.images.get(imageId) : undefined, [imageId]);
    const [url, setUrl] = useState('');
    useEffect(() => { if (!image) {
        setUrl('');
        return;
    } const next = URL.createObjectURL(image.blob); setUrl(next); return () => URL.revokeObjectURL(next); }, [image]);
    return url ? <img src={url} alt={alt}/> : <span className="photo-placeholder">{t("照片载入中")}</span>;
}
export function PhotoPanel({ chapterId, room, capture, activeFloor = 1, getCaptureMetadata, onSaved, onClose }: {
    chapterId: string;
    room: RoomRecord;
    capture: () => Promise<Blob>;
    activeFloor?: number;
    getCaptureMetadata?: () => {
        camera?: PhotoCamera;
        floorLevel: number;
        resolvedEnvironment?: {
            season: string;
            hour: number;
        };
    };
    onSaved?: (photoId: string) => void;
    onClose: () => void;
}) {
    const draftRecord = useLiveQuery(() => db.drafts.get(photoDraftId(room.datasetId, chapterId)), [room.datasetId, chapterId]);
    const draft = draftRecord?.data as PhotoDraft | undefined;
    const photos = useLiveQuery(() => db.roomPhotos.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
    const [name, setName] = useState('');
    const [view, setView] = useState<'capture' | 'library'>('capture');
    const [page, setPage] = useState(0);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    useEffect(() => setName(draft?.name ?? ''), [draft?.captureId]);
    const ordered = [...photos].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    async function run(work: () => Promise<void>) { setBusy(true); setError(''); try {
        await work();
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("还没保存成功，请再试一次。"));
    }
    finally {
        setBusy(false);
    } }
    function takePhoto() { void run(async () => { const metadata = getCaptureMetadata?.(); await captureRoomPhoto({ chapterId, expectedRevision: room.revision, capture, floorLevel: metadata?.floorLevel ?? activeFloor, camera: metadata?.camera, resolvedEnvironment: metadata?.resolvedEnvironment }); setView('capture'); setMessage(''); }); }
    function rename(value: string) {
        setName(value);
        if (!draft)
            return;
        void db.transaction('rw', db.meta, db.drafts, async () => {
            const current = await db.drafts.get(photoDraftId(room.datasetId, chapterId));
            const meta = await db.meta.get('singleton');
            if (!meta || meta.activeDatasetId !== room.datasetId || (current?.data as PhotoDraft)?.captureId !== draft.captureId)
                return;
            await db.drafts.put({ ...current!, data: { ...(current!.data as PhotoDraft), name: value }, updatedAt: new Date().toISOString() });
            await db.meta.put({ ...meta, revision: meta.revision + 1 });
        }).catch(() => setError(t("名称草稿暂时没有保存，请再试一次。")));
    }
    if (view === 'capture' && !draft)
        return <aside className="photo-viewfinder" aria-label={t("房间取景")}>
    <div><strong>{t("取景中")}</strong><span>{t("拖动调整镜头，留下喜欢的角度")}</span></div>
    {error && <p role="alert" className="space-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    <div className="module-actions"><button className="button" onClick={onClose}>{t("退出取景")}</button><button className="button" onClick={() => setView('library')}>{t("照片库")}</button><button className="button button--primary" disabled={busy} onClick={takePhoto}>{busy ? t("拍摄中…") : t("拍摄照片")}</button></div>
  </aside>;
    return <ModuleShell title={view === 'library' ? t("房间照片") : t("保存照片")} onClose={onClose} busy={busy}><section className="photo-panel">
    <div className="module-subnav"><button className="button" onClick={onClose}>{t("返回")}</button><button className="button" aria-pressed={view === 'capture'} onClick={() => setView('capture')}>{t("拍照")}</button><button className="button" aria-pressed={view === 'library'} onClick={() => setView('library')}>{t("房间照片 · {p0}", { p0: photos.length })}</button></div>
    {error && <p role="alert" className="space-error">{error}</p>}{message && <p role="status" className="space-notice">{message}</p>}
    {view === 'capture' ? draft ? <>
      <figure className="photo-preview"><PhotoImage imageId={draft.imageId} alt={t("待保存的房间照片")}/><figcaption>{t("{p0} 层 · 已固定拍摄时的布局与光线", { p0: draft.floorLevel })}</figcaption></figure>
      <label className="photo-name">{t("照片名称")}<input value={name} maxLength={60} onChange={event => rename(event.target.value)}/></label>
      <div className="module-actions"><button className="button" disabled={busy} onClick={() => { void run(async () => { await discardPhotoDraft(room.datasetId, chapterId, db, draft.captureId); }); }}>{t("放弃这张")}</button><button className="button" disabled={busy} onClick={() => { void run(async () => { await discardPhotoDraft(room.datasetId, chapterId, db, draft.captureId); setView('capture'); }); }}>{t("重新拍摄")}</button><button className="button button--primary" disabled={busy || !name.trim()} onClick={() => { void run(async () => { const { photo } = await saveRoomPhoto({ draft, name }); setMessage(t("照片已保存。")); onSaved?.(photo.id); }); }}>{t("保存照片")}</button></div>
    </> : <div className="photo-empty"><span className="photo-camera-mark" aria-hidden="true">▧</span><h3>{t("留住此刻的房间")}</h3><p>{t("先在房间调整视角，再按下快门。相同布局可以拍摄不同角度。")}</p><button className="button button--primary" disabled={busy} onClick={takePhoto}>{busy ? t("正在拍摄…") : t("拍摄当前视角")}</button></div> : <>
      <div className="photo-grid">{ordered.slice(page * 6, page * 6 + 6).map(photo => <figure key={photo.id}><PhotoImage imageId={photo.imageId} alt={photo.name}/><figcaption>{photo.name}<small>{t("{p0} 层 · {p1}", { p0: photo.floorLevel, p1: new Date(photo.createdAt).toLocaleDateString(localeTag()) })}</small></figcaption></figure>)}</div>
      {!photos.length && <p className="photo-empty">{t("这里还没有照片，先记录一个喜欢的角度吧。")}</p>}
      {photos.length > 6 && <div className="module-actions"><button className="button" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</button><span>{page + 1} / {Math.ceil(photos.length / 6)}</span><button className="button" disabled={(page + 1) * 6 >= photos.length} onClick={() => setPage(page + 1)}>{t("下一页")}</button></div>}
    </>}
  </section></ModuleShell>;
}
