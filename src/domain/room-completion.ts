import { t } from '../i18n';
import { db, type LifeDB } from '../storage/db';
import { RuleError } from './actions';
import { captureRoomPhoto, saveRoomPhoto } from './photos';
/** Compatibility for old callers requesting a revision cover. Furnishing no longer calls this. */
export async function completeRoom(input: {
    chapterId: string;
    expectedRevision: number;
    image: Blob;
    database?: LifeDB;
}) {
    const database = input.database ?? db;
    const meta = await database.meta.get('singleton');
    const room = await database.rooms.where('chapterId').equals(input.chapterId).first();
    if (!meta || !room || meta.currentChapterId !== input.chapterId || room.datasetId !== meta.activeDatasetId)
        throw new RuleError(t("当前房间已改变，请重新打开。"));
    if (room.revision !== input.expectedRevision)
        throw new RuleError(t("房间已经修改，请重新打开后再完成。"));
    const previous = await database.snapshots.where('chapterId').equals(input.chapterId).filter(snapshot => snapshot.roomRevision === input.expectedRevision).first();
    if (previous)
        return { snapshot: previous, alreadyCompleted: true };
    const draft = await captureRoomPhoto({ chapterId: input.chapterId, expectedRevision: input.expectedRevision, capture: async () => input.image, captureId: `cover:${meta.activeDatasetId}:${input.chapterId}:${input.expectedRevision}` }, database);
    const { photo } = await saveRoomPhoto({ draft, name: t("房间照片") }, database);
    const snapshot = (await database.snapshots.get(photo.layoutSnapshotId))!;
    return { snapshot, alreadyCompleted: false };
}
