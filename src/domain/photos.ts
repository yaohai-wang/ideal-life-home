import { t, localeTag } from '../i18n';
import { db, type LifeDB, type LayoutSnapshotRecord, type LifeProfile, type PhotoCamera, type RoomPhotoRecord, type RoomSnapshot } from '../storage/db';
import { RuleError } from './actions';
import { resolveEnvironment } from '../room/house-layout';
export interface PhotoDraft {
    captureId: string;
    datasetId: string;
    chapterId: string;
    imageId: string;
    layout: LayoutSnapshotRecord;
    profile: LifeProfile | null;
    name: string;
    camera?: PhotoCamera;
    floorLevel: number;
    resolvedEnvironment: {
        season: string;
        hour: number;
    };
    createdAt: string;
}
export const photoDraftId = (datasetId: string, chapterId: string) => `photo:${datasetId}:${chapterId}`;
export interface PhotoCaptureMetadata {
    camera?: PhotoCamera;
    floorLevel: number;
    resolvedEnvironment?: { season: string; hour: number };
}
/** Freeze the layout and vision before the shutter; reject a layout changed while rendering. */
export async function captureRoomPhoto(input: {
    chapterId: string;
    expectedRevision: number;
    capture: () => Promise<Blob>;
    getCaptureMetadata?: () => PhotoCaptureMetadata;
    captureId?: string;
    floorLevel?: number;
    camera?: PhotoCamera;
    resolvedEnvironment?: {
        season: string;
        hour: number;
    };
}, database: LifeDB = db): Promise<PhotoDraft> {
    const frozen = await database.transaction('r', [database.meta, database.rooms, database.items, database.profiles, database.drafts], async () => {
        const meta = await database.meta.get('singleton');
        const room = await database.rooms.where('chapterId').equals(input.chapterId).first();
        if (!meta || !room || room.datasetId !== meta.activeDatasetId || meta.currentChapterId !== input.chapterId || room.revision !== input.expectedRevision)
            throw new RuleError(t("房间已经改变，请重新拍照。"));
        const items = await database.items.where('chapterId').equals(input.chapterId).toArray();
        const profile = await database.profiles.where('chapterId').equals(input.chapterId).first();
        const byId = new Map(items.map(item => [item.id, item]));
        const now = new Date().toISOString();
        const layout: LayoutSnapshotRecord = {
            id: crypto.randomUUID(), datasetId: room.datasetId, chapterId: room.chapterId,
            roomRevision: room.revision, width: room.width, height: room.height, floors: room.floors ?? 1,
            floorNames: room.floorNames, walls: room.walls, stations: room.stations, windows: room.windows,
            stairs: room.stairs, environment: room.environment, regions: room.regions, inactiveFloors: room.inactiveFloors,
            items: items.map(({ id, catalogId, state, x, y, floorLevel, rotation, interaction }) => ({ id, catalogId, state, x, y, floorLevel, rotation, interaction })),
            wallCatalogId: room.wallItemId ? byId.get(room.wallItemId)?.catalogId : undefined,
            floorCatalogId: room.floorItemId ? byId.get(room.floorItemId)?.catalogId : undefined, createdAt: now,
        };
        const previous = (await database.drafts.get(photoDraftId(room.datasetId, room.chapterId)))?.data as PhotoDraft | undefined;
        return { room, layout, profile: profile ?? null, now, previousCaptureId: previous?.captureId };
    });
    // The callback and renderer run in one stack after the layout read completes.
    // Freeze values before toBlob's asynchronous completion or subsequent camera motion.
    const metadata = input.getCaptureMetadata?.();
    const camera = structuredClone(metadata?.camera ?? input.camera);
    const floorLevel = metadata?.floorLevel ?? input.floorLevel ?? 1;
    const resolvedEnvironment = structuredClone(metadata?.resolvedEnvironment ?? input.resolvedEnvironment ?? resolveEnvironment(frozen.room));
    const image = await input.capture();
    if (image.type !== 'image/png' || image.size < 100 || image.size > 30000000)
        throw new RuleError(t("照片无效或过大，请重新拍照。"));
    const draft: PhotoDraft = {
        captureId: input.captureId ?? crypto.randomUUID(), datasetId: frozen.layout.datasetId,
        chapterId: input.chapterId, imageId: crypto.randomUUID(), layout: frozen.layout,
        profile: frozen.profile, name: t("{p0} 层 · {p1}", { p0: floorLevel, p1: new Date(frozen.now).toLocaleString(localeTag(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }),
        camera, floorLevel, resolvedEnvironment, createdAt: frozen.now,
    };
    await database.transaction('rw', [database.meta, database.rooms, database.drafts, database.images, database.roomPhotos], async () => {
        const meta = await database.meta.get('singleton');
        const room = await database.rooms.get(frozen.room.id);
        if (!meta || meta.activeDatasetId !== draft.datasetId || meta.currentChapterId !== draft.chapterId || room?.revision !== input.expectedRevision)
            throw new RuleError(t("拍摄时房间发生了变化，请重新拍照。"));
        const id = photoDraftId(draft.datasetId, draft.chapterId);
        const previous = (await database.drafts.get(id))?.data as PhotoDraft | undefined;
        if (previous?.captureId !== frozen.previousCaptureId)
            throw new RuleError(t("另一张照片已先完成，请保留当前预览或重新拍摄。"));
        await database.images.add({ id: draft.imageId, datasetId: draft.datasetId, kind: 'room', mimeType: image.type, size: image.size, blob: image, createdAt: draft.createdAt });
        await database.drafts.put({ id, datasetId: draft.datasetId, chapterId: draft.chapterId, scopeId: draft.chapterId, kind: 'photo', data: draft, updatedAt: draft.createdAt });
        if (previous?.imageId && !await database.roomPhotos.filter(photo => photo.imageId === previous.imageId).count())
            await database.images.delete(previous.imageId);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: draft.createdAt });
    });
    return draft;
}
/** A retry has one capture identity; a fresh shutter always creates a separate photo. */
export async function saveRoomPhoto(input: {
    draft: PhotoDraft;
    name: string;
}, database: LifeDB = db) {
    const { draft } = input;
    const name = input.name.trim();
    if (!name || name.length > 60)
        throw new RuleError(t("请给照片起一个 1–60 字的名字。"));
    return database.transaction('rw', [database.meta, database.drafts, database.images, database.layoutSnapshots, database.roomPhotos, database.snapshots], async () => {
        const meta = await database.meta.get('singleton');
        if (!meta || meta.activeDatasetId !== draft.datasetId || meta.currentChapterId !== draft.chapterId)
            throw new RuleError(t("章节已经改变，不能把照片保存到新章节。"));
        const existing = await database.roomPhotos.where('captureId').equals(draft.captureId).first();
        if (existing)
            return { photo: existing, alreadySaved: true };
        const savedDraft = (await database.drafts.get(photoDraftId(draft.datasetId, draft.chapterId)))?.data as PhotoDraft | undefined;
        if (savedDraft?.captureId !== draft.captureId || !await database.images.get(draft.imageId))
            throw new RuleError(t("照片草稿已更换，请使用当前预览。"));
        const previousLayout = await database.layoutSnapshots.where('[chapterId+roomRevision]').equals([draft.chapterId, draft.layout.roomRevision]).first();
        const layout = previousLayout ?? draft.layout;
        if (!previousLayout)
            await database.layoutSnapshots.add(layout);
        // Keep the legacy snapshot index readable while photos own each image and profile.
        if (!await database.snapshots.get(layout.id)) {
            const snapshot: RoomSnapshot = { ...layout, imageId: draft.imageId, profile: draft.profile };
            await database.snapshots.add(snapshot);
        }
        const photo: RoomPhotoRecord = { id: draft.captureId, datasetId: draft.datasetId, chapterId: draft.chapterId, captureId: draft.captureId, layoutSnapshotId: layout.id, imageId: draft.imageId, name, roomRevision: layout.roomRevision, floorLevel: draft.floorLevel, camera: draft.camera, resolvedEnvironment: draft.resolvedEnvironment, profile: draft.profile, createdAt: draft.createdAt };
        await database.roomPhotos.add(photo);
        await database.drafts.delete(photoDraftId(draft.datasetId, draft.chapterId));
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
        return { photo, alreadySaved: false };
    });
}
export async function discardPhotoDraft(datasetId: string, chapterId: string, database: LifeDB = db, expectedCaptureId?: string) {
    await database.transaction('rw', [database.meta, database.drafts, database.images, database.roomPhotos], async () => {
        const meta = await database.meta.get('singleton');
        if (meta?.activeDatasetId !== datasetId)
            return;
        const id = photoDraftId(datasetId, chapterId);
        const draft = (await database.drafts.get(id))?.data as PhotoDraft | undefined;
        if (expectedCaptureId && draft?.captureId !== expectedCaptureId)
            throw new RuleError(t("预览已经更新，旧操作没有删除新照片。"));
        if (draft?.imageId && !await database.roomPhotos.filter(photo => photo.imageId === draft.imageId).count())
            await database.images.delete(draft.imageId);
        await database.drafts.delete(id);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
    });
}
