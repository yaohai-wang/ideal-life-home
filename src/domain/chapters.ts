import { t } from '../i18n';
import { db, type AiOperationRecord, type GoalRecord, type LifeDB, type LifeProfile, type LayoutSnapshotRecord, type RoomPhotoRecord, type RoomRegion, type TaskRecord } from '../storage/db';
import { inheritanceLimit, RuleError } from './actions';
import { resolveEnvironment } from '../room/house-layout';
export type ChapterCaptureMetadata = Pick<RoomPhotoRecord, 'floorLevel' | 'camera' | 'resolvedEnvironment'>;
export interface NewChapterInput {
    fromChapterId: string;
    expectedRoomRevision: number;
    operationId: string;
    selectedItemIds: string[];
    selectedGoalIds: string[];
    title: string;
    directions: string[];
    description: string;
    roomImage: Blob;
    captureMetadata?: ChapterCaptureMetadata;
    draftId?: string;
    reviewedAiOperations?: Pick<AiOperationRecord, 'id' | 'status' | 'updatedAt'>[];
    database?: LifeDB;
}
export async function startNewChapter(input: NewChapterInput) {
    const database = input.database ?? db;
    if (!input.title.trim())
        throw new RuleError(t("请写下新章节的名字。"));
    if (input.roomImage.type !== 'image/png' || input.roomImage.size < 100)
        throw new RuleError(t("旧房间图片无效，请重试。"));
    if (new Set(input.selectedItemIds).size !== input.selectedItemIds.length || new Set(input.selectedGoalIds).size !== input.selectedGoalIds.length)
        throw new RuleError(t("选择中有重复记录，请重新选择。"));
    return database.transaction('rw', [database.meta, database.chapters, database.profiles, database.goals, database.tasks, database.items, database.rooms, database.snapshots, database.layoutSnapshots, database.roomPhotos, database.images, database.transitions, database.drafts, database.aiOperations], async () => {
        const previous = await database.transitions.get(input.operationId);
        if (previous)
            return { chapterId: previous.toChapterId, alreadyStarted: true };
        const meta = await database.meta.get('singleton');
        const oldChapter = await database.chapters.get(input.fromChapterId);
        const oldRoom = await database.rooms.where('chapterId').equals(input.fromChapterId).first();
        if (!meta || !oldChapter || !oldRoom || meta.currentChapterId !== input.fromChapterId || oldChapter.status !== 'current' || oldChapter.datasetId !== meta.activeDatasetId)
            throw new RuleError(t("当前章节已改变，请重新打开。"));
        if (oldRoom.revision !== input.expectedRoomRevision)
            throw new RuleError(t("房间已经修改，请重新确认新章节。"));
        const unfinished = await database.aiOperations.where('chapterId').equals(input.fromChapterId).filter(operation => operation.datasetId === meta.activeDatasetId && !['saved', 'abandoned'].includes(operation.status)).toArray();
        const reviewed = input.reviewedAiOperations ?? [];
        if (reviewed.length !== unfinished.length || new Set(reviewed.map(operation => operation.id)).size !== reviewed.length || unfinished.some(operation => !reviewed.some(previous => previous.id === operation.id && previous.status === operation.status && previous.updatedAt === operation.updatedAt))) {
            throw new RuleError(t("未完成的 AI 请求已有变化，请重新核对确认页，再选择处理或放弃。"));
        }
        const items = await database.items.where('chapterId').equals(input.fromChapterId).toArray();
        const selectedItems = items.filter((item) => input.selectedItemIds.includes(item.id));
        const limit = inheritanceLimit(items.length);
        if (selectedItems.length !== input.selectedItemIds.length || selectedItems.length > limit)
            throw new RuleError(t("最多只能带入 {p0} 件物品。", { p0: limit }));
        const goals = await database.goals.where('chapterId').equals(input.fromChapterId).toArray();
        const selectedGoals = goals.filter((goal) => input.selectedGoalIds.includes(goal.id));
        if (selectedGoals.length !== input.selectedGoalIds.length || selectedGoals.some((goal) => goal.status === 'completed'))
            throw new RuleError(t("只能带入当前章节中未完成的目标。"));
        const oldProfile = await database.profiles.where('chapterId').equals(input.fromChapterId).first();
        const now = new Date().toISOString();
        const floorLevel = input.captureMetadata?.floorLevel ?? 1;
        if (!Number.isInteger(floorLevel) || floorLevel < 1 || floorLevel > (oldRoom.floors ?? 1))
            throw new RuleError(t("归档照片的楼层已改变，请重新拍摄。"));
        let layout = await database.layoutSnapshots.where('[chapterId+roomRevision]').equals([input.fromChapterId, oldRoom.revision]).first();
        if (!layout) {
            const legacy = await database.snapshots.where('chapterId').equals(input.fromChapterId).filter(entry => entry.roomRevision === oldRoom.revision).first();
            if (legacy) {
                const { imageId: _imageId, profile: _profile, ...previousLayout } = legacy;
                layout = previousLayout;
            }
        }
        if (!layout) {
            const byId = new Map(items.map((item) => [item.id, item]));
            layout = {
                id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: input.fromChapterId,
                roomRevision: oldRoom.revision, width: oldRoom.width, height: oldRoom.height, floors: oldRoom.floors ?? 1,
                floorNames: oldRoom.floorNames ? [...oldRoom.floorNames] : undefined,
                walls: oldRoom.walls?.map((wall) => ({ ...wall })), stations: oldRoom.stations?.map((station) => ({ ...station })),
                windows: oldRoom.windows?.map((window) => ({ ...window })), stairs: oldRoom.stairs ? { ...oldRoom.stairs } : undefined, environment: oldRoom.environment ? { ...oldRoom.environment } : undefined,
                items: items.map((item) => ({ id: item.id, catalogId: item.catalogId, state: item.state, x: item.x, y: item.y, floorLevel: item.floorLevel, rotation: item.rotation, interaction: item.interaction })),
                regions: oldRoom.regions ? structuredClone(oldRoom.regions) : undefined,
                inactiveFloors: oldRoom.inactiveFloors ? structuredClone(oldRoom.inactiveFloors) : undefined,
                wallCatalogId: oldRoom.wallItemId ? byId.get(oldRoom.wallItemId)?.catalogId : undefined,
                floorCatalogId: oldRoom.floorItemId ? byId.get(oldRoom.floorItemId)?.catalogId : undefined,
                createdAt: now,
            } satisfies LayoutSnapshotRecord;
        }
        if (!await database.layoutSnapshots.get(layout.id))
            await database.layoutSnapshots.add(layout);
        // A matching layout does not imply the same angle, light, or current vision.
        const imageId = crypto.randomUUID(), profileSnapshot = oldProfile ? structuredClone(oldProfile) : null;
        await database.images.add({ id: imageId, datasetId: meta.activeDatasetId, kind: 'room', mimeType: 'image/png', blob: input.roomImage, size: input.roomImage.size, createdAt: now });
        if (!await database.snapshots.get(layout.id))
            await database.snapshots.add({ ...layout, imageId, profile: profileSnapshot });
        await database.roomPhotos.add({ id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: input.fromChapterId, layoutSnapshotId: layout.id, imageId, name: t("{p0} · 归档", { p0: oldChapter.title }), captureId: `chapter:${input.operationId}`, roomRevision: layout.roomRevision, floorLevel, camera: input.captureMetadata?.camera, resolvedEnvironment: input.captureMetadata?.resolvedEnvironment ?? resolveEnvironment(oldRoom), profile: profileSnapshot, createdAt: now });
        const chapterId = crypto.randomUUID();
        const oldChapters = await database.chapters.where('datasetId').equals(meta.activeDatasetId).toArray();
        await database.chapters.put({ ...oldChapter, status: 'archived', endedAt: now, profileSnapshot: profileSnapshot ?? undefined, coverImageId: imageId });
        await database.chapters.add({ id: chapterId, datasetId: meta.activeDatasetId, title: input.title.trim(), startedAt: now, status: 'current' });
        const profile: LifeProfile = {
            id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId,
            directions: [...input.directions], description: input.description.trim(),
            background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', updatedAt: now,
        };
        await database.profiles.add(profile);
        for (const item of selectedItems)
            await database.items.put({ ...item, chapterId, state: 'inventory', x: undefined, y: undefined, floorLevel: undefined });
        for (const oldGoal of selectedGoals) {
            const goalId = crypto.randomUUID();
            const goal: GoalRecord = { ...oldGoal, id: goalId, chapterId, createdAt: now, status: oldGoal.status === 'draft' ? 'draft' : 'active' };
            await database.goals.add(goal);
            const oldTasks = await database.tasks.where('goalId').equals(oldGoal.id).toArray();
            for (const oldTask of oldTasks.filter((task) => task.status === 'active')) {
                const task: TaskRecord = { ...oldTask, id: crypto.randomUUID(), chapterId, goalId, status: 'active', createdAt: now };
                await database.tasks.add(task);
            }
        }
        // Architectural topology survives; inherited materials return to inventory too.
        const clearMaterial = (region: RoomRegion): RoomRegion => ({ id: region.id, floorLevel: region.floorLevel, cells: [...region.cells] });
        await database.rooms.add({ id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId, width: oldRoom.width, height: oldRoom.height, floors: oldRoom.floors ?? 1, floorNames: oldRoom.floorNames ? [...oldRoom.floorNames] : undefined, walls: oldRoom.walls?.map((wall) => ({ ...wall })), stations: oldRoom.stations?.map((station) => ({ ...station })), windows: oldRoom.windows?.map((window) => ({ ...window })), stairs: oldRoom.stairs ? { ...oldRoom.stairs } : undefined, environment: oldRoom.environment ? { ...oldRoom.environment } : undefined, regions: oldRoom.regions?.map(clearMaterial), inactiveFloors: oldRoom.inactiveFloors?.map(floor => ({ floorLevel: floor.floorLevel, walls: floor.walls.map(wall => ({ ...wall })), windows: floor.windows.map(window => ({ ...window })), regions: floor.regions.map(clearMaterial) })), revision: 0, updatedAt: now });
        for (const operation of unfinished) {
            const source = operation.inputSnapshot && typeof operation.inputSnapshot === 'object' ? operation.inputSnapshot as Record<string, unknown> : {};
            const inputSnapshot = ['daily', 'daily-correction'].includes(operation.kind) ? { day: source.day, targetRecordId: source.targetRecordId ?? operation.targetRecordId, targetChapterId: source.targetChapterId ?? operation.targetChapterId } : operation.inputSnapshot;
            await database.aiOperations.put({ ...operation, status: 'abandoned', result: undefined, error: undefined, inputSnapshot, updatedAt: now });
        }
        await database.transitions.add({ id: input.operationId, datasetId: meta.activeDatasetId, fromChapterId: input.fromChapterId, toChapterId: chapterId, itemIds: [...input.selectedItemIds], carriedGoalIds: [...input.selectedGoalIds], createdAt: now });
        await database.meta.put({ ...meta, currentChapterId: chapterId, onboardingDone: true, onboardingStep: 0, revision: meta.revision + 1, updatedAt: now });
        if (input.draftId)
            await database.drafts.delete(input.draftId);
        return { chapterId, alreadyStarted: false, chapterNumber: oldChapters.length + 1 };
    });
}
