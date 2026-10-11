import { t } from '../i18n';
import JSZip from "jszip";
import { catalogById } from "../config/catalog";
import { db, type AppMeta, type ChapterRecord, type ChapterTransitionRecord, type CompletionRecord, type DraftRecord, type FutureHomeRecord, type GoalRecord, type ImageRecord, type ItemRecord, type LedgerRecord, type LifeDB, type LifeProfile, type RoomRecord, type RoomSnapshot, type TaskRecord, type WalletRecord, type PocketEntryRecord, type PocketGoalRecord, type AiOperationRecord, type JournalCorrectionRecord, type LayoutSnapshotRecord, type RoomPhotoRecord, type FavoriteRecord, type PreferenceRecord, type RoomRegion, } from "../storage/db";
import { RuleError, validateHouseFeatures, validateHouseLayout } from "./actions";
import { getStations, getWalls, validRoomSize } from "../room/house-layout";
import { migrateLegacyRoom } from "../storage/migrate-room";
import { validPocketEntry, validPocketGoal } from "./pocket-wallet";
const MAX_BACKUP_BYTES = 100 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 250 * 1024 * 1024;
const VERSION = 2;
export interface BackupData {
    meta: AppMeta;
    chapters: ChapterRecord[];
    profiles: LifeProfile[];
    goals: GoalRecord[];
    tasks: TaskRecord[];
    completions: CompletionRecord[];
    ledger: LedgerRecord[];
    wallets: WalletRecord[];
    items: ItemRecord[];
    rooms: RoomRecord[];
    snapshots: RoomSnapshot[];
    images: Omit<ImageRecord, "blob">[];
    futures: FutureHomeRecord[];
    drafts: DraftRecord[];
    transitions: ChapterTransitionRecord[];
    pocketEntries?: PocketEntryRecord[];
    pocketGoals?: PocketGoalRecord[];
    aiOperations?: AiOperationRecord[];
    journalCorrections?: JournalCorrectionRecord[];
    layoutSnapshots?: LayoutSnapshotRecord[];
    roomPhotos?: RoomPhotoRecord[];
    favorites?: FavoriteRecord[];
    preferences?: PreferenceRecord[];
}
interface ImageManifest {
    id: string;
    path: string;
    mimeType: string;
    size: number;
    sha256: string;
}
interface Manifest {
    format: "ideal-life-backup";
    version: number;
    exportedAt: string;
    chapterCount: number;
    imageCount: number;
    dataSha256: string;
    images: ImageManifest[];
}
export interface BackupPreview {
    manifest: Manifest;
    data: BackupData;
    imageBlobs: Map<string, Blob>;
}
async function sha256(data: ArrayBuffer | Uint8Array) {
    const buffer = data instanceof Uint8Array ? data : new Uint8Array(data);
    const hash = await crypto.subtle.digest("SHA-256", buffer as BufferSource);
    return [...new Uint8Array(hash)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}
function requireCondition(condition: unknown, message: string): asserts condition {
    if (!condition)
        throw new RuleError(message);
}
function uniqueIds(rows: {
    id: string;
}[], name: string) {
    requireCondition(rows.every((row) => row && typeof row.id === "string") &&
        new Set(rows.map((row) => row.id)).size === rows.length, t("{p0} 存在重复或无效 ID。", { p0: name }));
}
function validPhotoCamera(value: unknown): boolean {
    if (value === undefined) return true;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const camera = value as Record<string, unknown>;
    const vector = (entry: unknown, size: number): entry is number[] => Array.isArray(entry) && entry.length === size && entry.every(number => typeof number === 'number' && Number.isFinite(number));
    return vector(camera.position, 3) && vector(camera.target, 3)
        && (camera.mode === undefined || ['room', 'house', 'first-person'].includes(String(camera.mode)))
        && (camera.fov === undefined || typeof camera.fov === 'number' && Number.isFinite(camera.fov) && camera.fov > 0 && camera.fov < 180)
        && (camera.aspect === undefined || typeof camera.aspect === 'number' && Number.isFinite(camera.aspect) && camera.aspect > 0)
        && (camera.quaternion === undefined || vector(camera.quaternion, 4) && Math.abs(Math.hypot(...camera.quaternion) - 1) < .001);
}
export function validateBackupData(data: BackupData, images: ImageManifest[]) {
    requireCondition(data && data.meta && typeof data.meta.activeDatasetId === "string", t("备份缺少当前数据集。"));
    const datasetId = data.meta.activeDatasetId;
    const tables = [
        "chapters",
        "profiles",
        "goals",
        "tasks",
        "completions",
        "ledger",
        "wallets",
        "items",
        "rooms",
        "snapshots",
        "images",
        "futures",
        "drafts",
        "transitions",
    ] as const;
    for (const name of tables) {
        const rows = data[name];
        requireCondition(Array.isArray(rows), t("备份缺少 {p0} 数据。", { p0: name }));
        uniqueIds(rows, name);
        requireCondition(rows.every((row) => row.datasetId === datasetId), t("{p0} 的数据集归属不一致。", { p0: name }));
    }
    for (const name of ["pocketEntries", "pocketGoals", "aiOperations", "journalCorrections", "layoutSnapshots", "roomPhotos", "favorites", "preferences"] as const) {
        const rows = data[name] ?? [];
        requireCondition(Array.isArray(rows), t("备份 {p0} 格式无效。", { p0: name }));
        uniqueIds(rows, name);
        requireCondition(rows.every((row) => row.datasetId === datasetId), t("零钱包的数据集归属不一致。"));
    }
    const pocketEntries = data.pocketEntries ?? [];
    const pocketGoals = data.pocketGoals ?? [];
    requireCondition(pocketEntries.every(validPocketEntry) &&
        Number.isSafeInteger(pocketEntries.reduce((sum, entry) => sum + entry.amountCents, 0)), t("零钱包账目格式无效。"));
    uniqueIds(pocketEntries.map((entry) => ({ id: entry.operationId })), t("零钱包操作记录"));
    requireCondition(pocketGoals.length <= 1 && pocketGoals.every((goal) => goal.id === datasetId && validPocketGoal(goal)), t("零钱包存钱目标无效。"));
    requireCondition(data.chapters.length > 0 &&
        data.chapters.filter((chapter) => chapter.status === "current").length ===
            1, t("备份的当前章节不完整。"));
    requireCondition(data.chapters.some((chapter) => chapter.id === data.meta.currentChapterId &&
        chapter.status === "current"), t("备份当前章节指向无效。"));
    requireCondition(data.wallets.length === 1 && data.wallets[0].id === datasetId, t("备份积分记录不完整。"));
    const reward = data.ledger
        .filter((entry) => entry.type === "reward" || entry.type === "reward_adjustment")
        .reduce((sum, entry) => sum + entry.amount, 0);
    const balance = data.ledger.reduce((sum, entry) => sum + entry.amount, 0);
    requireCondition(data.ledger.every(entry => Number.isSafeInteger(entry.amount)) && Number.isSafeInteger(balance) && balance >= 0 && reward >= 0, t("积分账目包含无效金额。"));
    requireCondition(data.wallets[0].lifetimeGrowth === reward &&
        data.wallets[0].spendable === balance, t("备份积分账目不一致。"));
    uniqueIds(data.ledger.map((entry) => ({ id: entry.operationId })), t("操作账目"));
    uniqueIds(data.completions.map((entry) => ({ id: entry.dedupeKey })), t("任务去重记录"));
    const chapterIds = new Set(data.chapters.map((chapter) => chapter.id));
    const goalIds = new Set(data.goals.map((goal) => goal.id));
    const taskIds = new Set(data.tasks.map((task) => task.id));
    const itemIds = new Set(data.items.map((item) => item.id));
    const snapshotIds = new Set(data.snapshots.map((snapshot) => snapshot.id));
    const imageIds = new Set(data.images.map((image) => image.id));
    const layouts = data.layoutSnapshots ?? [];
    const layoutIds = new Set(layouts.map(layout => layout.id));
    const photos = data.roomPhotos ?? [];
    requireCondition(photos.every(photo => validPhotoCamera(photo.camera)) && data.drafts.every(draft => {
        if (draft.kind !== 'photo' || !draft.data || typeof draft.data !== 'object') return true;
        return validPhotoCamera((draft.data as { camera?: unknown }).camera);
    }), t("照片相机参数无效。"));
    for (const name of [
        "profiles",
        "goals",
        "tasks",
        "completions",
        "ledger",
        "items",
        "rooms",
        "snapshots",
        "futures",
    ] as const)
        requireCondition(data[name].every((row) => chapterIds.has(row.chapterId)), t("{p0} 引用了不存在的章节。", { p0: name }));
    requireCondition(data.rooms.length === data.chapters.length &&
        data.chapters.every((chapter) => data.rooms.filter((room) => room.chapterId === chapter.id).length ===
            1), t("章节与房间关系不完整。"));
    const roomByChapter = new Map(data.rooms.map((room) => [room.chapterId, room]));
    const validSize = validRoomSize;
    requireCondition(data.rooms.every((room) => validSize(room.width, room.height) &&
        Number.isInteger(room.floors ?? 1) &&
        (room.floors ?? 1) >= 1 &&
        (room.floors ?? 1) <= 3 &&
        (room.floorNames === undefined ||
            (Array.isArray(room.floorNames) && room.floorNames.length >= 1 && room.floorNames.length <= 3 &&
                room.floorNames.every((name) => typeof name === "string" && name.trim().length > 0 && name.length <= 20)))), t("房间尺寸或楼层无效。"));
    requireCondition(data.items.every((item) => {
        if (item.state !== "placed")
            return true;
        const room = roomByChapter.get(item.chapterId);
        const definition = catalogById.get(item.catalogId);
        return (room &&
            definition &&
            Number.isFinite(item.x) && Number.isInteger(item.x! * 2) &&
            Number.isFinite(item.y) && Number.isInteger(item.y! * 2) &&
            item.x! >= 0 &&
            item.y! >= 0 &&
            item.x! + ((item.rotation ?? 0) % 180 === 90 ? definition.height : definition.width) <= room.width &&
            item.y! + ((item.rotation ?? 0) % 180 === 90 ? definition.width : definition.height) <= room.height &&
            Number.isInteger(item.floorLevel ?? 1) &&
            (item.floorLevel ?? 1) >= 1 &&
            (item.floorLevel ?? 1) <= (room.floors ?? 1));
    }), t("物品位置或楼层无效。"));
    requireCondition(data.snapshots.every((snapshot) => validSize(snapshot.width, snapshot.height) &&
        Number.isInteger(snapshot.floors ?? 1) &&
        (snapshot.floors ?? 1) >= 1 &&
        (snapshot.floors ?? 1) <= 3 &&
        snapshot.items.every((item) => item.state !== "placed" ||
            (Number.isInteger(item.floorLevel ?? 1) &&
                (item.floorLevel ?? 1) >= 1 &&
                (item.floorLevel ?? 1) <= (snapshot.floors ?? 1)))), t("房间快照规格无效。"));
    // Pre-planner backups intentionally keep their old furniture positions. Plans
    // written by the editor include explicit geometry and are fully validated.
    for (const room of data.rooms) {
        requireCondition((room.walls === undefined || Array.isArray(room.walls)) && (room.stations === undefined || Array.isArray(room.stations)), t("房屋墙体或基础家具清单格式无效。"));
        validateHouseFeatures(room);
        if (room.walls !== undefined || room.stations !== undefined || room.stairs !== undefined) {
            const items = data.items.filter((item) => item.chapterId === room.chapterId);
            validateHouseLayout(room, getWalls(room), getStations(room, items), items);
        }
    }
    for (const snapshot of data.snapshots) {
        requireCondition((snapshot.walls === undefined || Array.isArray(snapshot.walls)) && (snapshot.stations === undefined || Array.isArray(snapshot.stations)), t("快照墙体或基础家具清单格式无效。"));
        validateHouseFeatures(snapshot);
        if (snapshot.walls !== undefined || snapshot.stations !== undefined || snapshot.stairs !== undefined)
            validateHouseLayout(snapshot, getWalls(snapshot), getStations(snapshot, snapshot.items), snapshot.items);
    }
    requireCondition(data.tasks.every((task) => goalIds.has(task.goalId)), t("行动引用了不存在的目标。"));
    requireCondition(data.completions.every((entry) => taskIds.has(entry.taskId) &&
        entry.dedupeKey.startsWith(`${datasetId}:`)), t("完成记录关系不完整。"));
    requireCondition(data.ledger.every((entry) => entry.type === "starter"
        ? entry.referenceId === datasetId && entry.amount === 300
        : (entry.type === "reward" || entry.type === "reward_adjustment")
            ? data.completions.some((completion) => completion.id === entry.referenceId)
            : itemIds.has(entry.referenceId)), t("积分账目引用不完整。"));
    requireCondition(data.items.every((item) => data.ledger.some((entry) => entry.type === "purchase" &&
        entry.referenceId === item.id &&
        entry.operationId === item.purchaseOperationId)), t("物品与购买记录不一致。"));
    requireCondition(data.rooms.every((room) => (!room.wallItemId || itemIds.has(room.wallItemId)) &&
        (!room.floorItemId || itemIds.has(room.floorItemId))), t("房间装饰引用不完整。"));
    requireCondition(data.snapshots.every((snapshot) => imageIds.has(snapshot.imageId) &&
        snapshot.items.every((item) => itemIds.has(item.id))), t("房间快照或图片引用不完整。"));
    requireCondition(data.futures.every((future) => (snapshotIds.has(future.snapshotId) || layoutIds.has(future.snapshotId)) && imageIds.has(future.imageId) &&
        (!future.sourcePhotoId || photos.some(photo => photo.id === future.sourcePhotoId && photo.layoutSnapshotId === future.snapshotId))), t("Future Home 图片引用不完整。"));
    requireCondition(data.chapters.every((chapter) => !chapter.coverImageId || imageIds.has(chapter.coverImageId)), t("章节封面图片缺失。"));
    requireCondition(data.transitions.every((entry) => chapterIds.has(entry.fromChapterId) &&
        chapterIds.has(entry.toChapterId) &&
        entry.itemIds.every((id) => itemIds.has(id)) &&
        entry.carriedGoalIds.every((id) => goalIds.has(id))), t("章节过渡记录不完整。"));
    const checkRegions = (regions: RoomRegion[] | undefined) => !regions || (Array.isArray(regions) && regions.every(region => typeof region.id === 'string' && Number.isInteger(region.floorLevel) && region.floorLevel >= 1 && region.floorLevel <= 3 &&
        Array.isArray(region.cells) && region.cells.every(cell => typeof cell === 'string' && /^\d+,\d+$/.test(cell)) &&
        (!region.wallItemId || itemIds.has(region.wallItemId)) && (!region.floorItemId || itemIds.has(region.floorItemId))));
    for (const room of [...data.rooms, ...data.snapshots, ...layouts]) {
        requireCondition(checkRegions(room.regions), t("房间分区或材质引用无效。"));
        requireCondition(!room.inactiveFloors || (Array.isArray(room.inactiveFloors) && room.inactiveFloors.every(floor => Number.isInteger(floor.floorLevel) && floor.floorLevel > (room.floors ?? 1) && floor.floorLevel <= 3 && Array.isArray(floor.walls) && Array.isArray(floor.windows) && checkRegions(floor.regions))), t("暂存楼层结构无效。"));
        const inactive = room.inactiveFloors ?? [];
        requireCondition(new Set(inactive.map(floor => floor.floorLevel)).size === inactive.length, t("暂存楼层重复。"));
        for (const floor of inactive) {
            requireCondition(floor.walls.every(wall => wall?.floorLevel === floor.floorLevel) && floor.windows.every(window => window?.floorLevel === floor.floorLevel) && floor.regions.every(region => region?.floorLevel === floor.floorLevel), t("暂存结构的楼层归属不一致。"));
            // Disabled floors can retain a former, larger footprint. Validate their
            // geometry within the supported maximum without inventing active stairs.
            const retained = { width: 30, height: 30, floors: 1, windows: floor.windows };
            validateHouseFeatures(retained);
            const wallPlan = { width: 30, height: 30, floors: 1, windows: [] };
            validateHouseLayout(wallPlan, floor.walls.map(wall => ({ ...wall, floorLevel: 1 })), getStations(wallPlan).map(station => ({ ...station, state: 'inventory' })));
        }
    }
    requireCondition(layouts.every(layout => chapterIds.has(layout.chapterId) && validSize(layout.width, layout.height) && Array.isArray(layout.items) && layout.items.every(item => itemIds.has(item.id))), t("布局快照引用不完整。"));
    requireCondition(photos.every(photo => chapterIds.has(photo.chapterId) && layoutIds.has(photo.layoutSnapshotId) && imageIds.has(photo.imageId) && typeof photo.name === 'string' && typeof photo.captureId === 'string' && Number.isInteger(photo.floorLevel) && photo.floorLevel >= 1 && photo.floorLevel <= 3 && layouts.some(layout => layout.id === photo.layoutSnapshotId && layout.chapterId === photo.chapterId && layout.roomRevision === photo.roomRevision)), t("房间照片与布局的关系不完整。"));
    uniqueIds(photos.map(photo => ({ id: photo.captureId })), t("照片拍摄记录"));
    const corrections = data.journalCorrections ?? [];
    requireCondition(corrections.every(correction => data.completions.some(entry => entry.id === correction.completionId && entry.chapterId === correction.chapterId) && Number.isSafeInteger(correction.delta) && correction.after.reward - correction.before.reward === correction.delta && correction.after.revision === correction.before.revision + 1 && data.ledger.some(entry => entry.type === 'reward_adjustment' && entry.operationId === correction.operationId && entry.referenceId === correction.completionId && entry.amount === correction.delta)), t("手记更正与积分差额不一致。"));
    uniqueIds(corrections.map(correction => ({ id: correction.operationId })), t("手记更正操作"));
    requireCondition(data.ledger.filter(entry => entry.type === 'reward_adjustment').every(entry => corrections.some(correction => correction.operationId === entry.operationId)), t("积分差额缺少更正记录。"));
    requireCondition((data.aiOperations ?? []).every(operation => chapterIds.has(operation.chapterId) && ['pending', 'running', 'received', 'saved', 'unknown', 'failed', 'abandoned'].includes(operation.status) && (!operation.targetChapterId || chapterIds.has(operation.targetChapterId)) && (!operation.targetRecordId || data.completions.some(entry => entry.id === operation.targetRecordId))), t("AI 任务状态或来源无效。"));
    requireCondition(data.drafts.every(draft => (!draft.chapterId || chapterIds.has(draft.chapterId)) && (draft.kind !== 'photo' || Boolean((draft.data as {
        imageId?: string;
    })?.imageId && imageIds.has((draft.data as {
        imageId: string;
    }).imageId)))), t("草稿引用不完整。"));
    requireCondition((data.favorites ?? []).every(favorite => typeof favorite.exampleId === 'string') && (data.preferences ?? []).every(preference => ['auto', 'high', 'standard'].includes(preference.quality)), t("收藏或偏好格式无效。"));
    requireCondition(new Set((data.favorites ?? []).map(favorite => favorite.exampleId)).size === (data.favorites ?? []).length, t("收藏记录重复。"));
    uniqueIds(images, t("图片清单"));
    requireCondition(images.length === data.images.length &&
        images.every((entry) => imageIds.has(entry.id) &&
            data.images.some((image) => image.id === entry.id &&
                image.size === entry.size &&
                image.mimeType === entry.mimeType)), t("图片清单与数据不一致。"));
}
export async function exportBackup(database: LifeDB = db) {
    const { data, binaryImages } = await database.transaction("r", [
        database.meta,
        database.chapters,
        database.profiles,
        database.goals,
        database.tasks,
        database.completions,
        database.ledger,
        database.wallets,
        database.items,
        database.rooms,
        database.snapshots,
        database.images,
        database.futures,
        database.drafts,
        database.transitions,
        database.pocketEntries,
        database.pocketGoals,
        database.aiOperations, database.journalCorrections, database.layoutSnapshots, database.roomPhotos, database.favorites, database.preferences,
    ], async () => {
        const meta = await database.meta.get("singleton");
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        const datasetId = meta.activeDatasetId;
        const [chapters, profiles, goals, tasks, completions, ledger, wallets, items, rooms, snapshots, imageRows, futures, drafts, transitions, pocketEntries, pocketGoals, aiOperations, journalCorrections, layoutSnapshots, roomPhotos, favorites, preferences,] = await Promise.all([
            database.chapters.where("datasetId").equals(datasetId).toArray(),
            database.profiles.where("datasetId").equals(datasetId).toArray(),
            database.goals.where("datasetId").equals(datasetId).toArray(),
            database.tasks.where("datasetId").equals(datasetId).toArray(),
            database.completions.where("datasetId").equals(datasetId).toArray(),
            database.ledger.where("datasetId").equals(datasetId).toArray(),
            database.wallets.where("datasetId").equals(datasetId).toArray(),
            database.items.where("datasetId").equals(datasetId).toArray(),
            database.rooms.where("datasetId").equals(datasetId).toArray(),
            database.snapshots.where("datasetId").equals(datasetId).toArray(),
            database.images.where("datasetId").equals(datasetId).toArray(),
            database.futures.where("datasetId").equals(datasetId).toArray(),
            database.drafts.where("datasetId").equals(datasetId).toArray(),
            database.transitions.where("datasetId").equals(datasetId).toArray(),
            database.pocketEntries.where("datasetId").equals(datasetId).toArray(),
            database.pocketGoals.where("datasetId").equals(datasetId).toArray(),
            database.aiOperations.where("datasetId").equals(datasetId).toArray(),
            database.journalCorrections.where("datasetId").equals(datasetId).toArray(),
            database.layoutSnapshots.where("datasetId").equals(datasetId).toArray(),
            database.roomPhotos.where("datasetId").equals(datasetId).toArray(),
            database.favorites.where("datasetId").equals(datasetId).toArray(),
            database.preferences.where("datasetId").equals(datasetId).toArray(),
        ]);
        const data: BackupData = {
            meta,
            chapters,
            profiles,
            goals,
            tasks,
            completions,
            ledger,
            wallets,
            items,
            rooms,
            snapshots,
            images: imageRows.map(({ blob, ...rest }) => rest),
            futures,
            drafts,
            transitions,
            pocketEntries,
            pocketGoals, aiOperations: aiOperations.map(sanitizeOperation), journalCorrections, layoutSnapshots, roomPhotos, favorites, preferences,
        };
        return { data, binaryImages: imageRows };
    });
    const zip = new JSZip();
    const manifestImages: ImageManifest[] = [];
    for (const image of binaryImages) {
        const bytes = new Uint8Array(await image.blob.arrayBuffer());
        const path = `images/${image.id}.bin`;
        manifestImages.push({
            id: image.id,
            path,
            mimeType: image.mimeType,
            size: bytes.length,
            sha256: await sha256(bytes),
        });
        zip.file(path, bytes);
    }
    validateBackupData(data, manifestImages);
    const after = await database.meta.get("singleton");
    requireCondition(after?.activeDatasetId === data.meta.activeDatasetId &&
        after.revision === data.meta.revision, t("导出期间记录发生变化，请重新导出。"));
    const json = JSON.stringify(data);
    const manifest: Manifest = {
        format: "ideal-life-backup",
        version: VERSION,
        exportedAt: new Date().toISOString(),
        chapterCount: data.chapters.length,
        imageCount: manifestImages.length,
        dataSha256: await sha256(new TextEncoder().encode(json)),
        images: manifestImages,
    };
    zip.file("data.json", json);
    zip.file("manifest.json", JSON.stringify(manifest));
    return {
        blob: await zip.generateAsync({
            type: "blob",
            compression: "DEFLATE",
            compressionOptions: { level: 6 },
        }),
        manifest,
    };
}
export async function inspectBackup(file: Blob): Promise<BackupPreview> {
    requireCondition(file.size > 0 && file.size <= MAX_BACKUP_BYTES, t("备份文件过大或为空。"));
    let zip: JSZip;
    try {
        zip = await JSZip.loadAsync(await file.arrayBuffer());
    }
    catch {
        throw new RuleError(t("备份 ZIP 无法打开。"));
    }
    const entries = Object.values(zip.files).filter((entry) => !entry.dir);
    requireCondition(entries.length <= 10000, t("备份文件条目过多。"));
    const sizes = entries.map((entry) => (entry as unknown as {
        _data?: {
            uncompressedSize?: number;
        };
    })._data
        ?.uncompressedSize);
    requireCondition(sizes.every((size) => Number.isSafeInteger(size) && size! >= 0), t("备份 ZIP 的大小信息无效。"));
    const unpacked = sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0);
    requireCondition(unpacked <= MAX_UNPACKED_BYTES, t("备份解压后的内容过大。"));
    const manifestFile = zip.file("manifest.json");
    const dataFile = zip.file("data.json");
    requireCondition(manifestFile && dataFile, t("备份缺少描述文件或数据。"));
    let manifest: Manifest;
    let data: BackupData;
    let dataText: string;
    try {
        manifest = JSON.parse(await manifestFile.async("string"));
        dataText = await dataFile.async("string");
        data = JSON.parse(dataText);
    }
    catch {
        throw new RuleError(t("备份数据无法解析。"));
    }
    requireCondition(manifest.format === "ideal-life-backup" &&
        [1, VERSION].includes(manifest.version) &&
        Array.isArray(manifest.images), t("备份版本不支持。"));
    requireCondition((await sha256(new TextEncoder().encode(dataText))) === manifest.dataSha256, t("备份数据校验失败。"));
    validateBackupData(data, manifest.images);
    requireCondition(manifest.chapterCount === data.chapters.length &&
        manifest.imageCount === data.images.length, t("备份数量摘要不一致。"));
    const imageBlobs = new Map<string, Blob>();
    for (const entry of manifest.images) {
        requireCondition(entry.path === `images/${entry.id}.bin` &&
            /^image\/(png|jpeg|webp)$/.test(entry.mimeType), t("图片格式或路径无效。"));
        const imageFile = zip.file(entry.path);
        requireCondition(imageFile, t("备份缺少必要图片。"));
        const bytes = await imageFile.async("uint8array");
        requireCondition(bytes.length === entry.size && (await sha256(bytes)) === entry.sha256, t("备份图片校验失败。"));
        const blob = new Blob([bytes as BlobPart], { type: entry.mimeType });
        try {
            const bitmap = await createImageBitmap(blob);
            bitmap.close();
        }
        catch {
            throw new RuleError(t("备份图片无法解码。"));
        }
        imageBlobs.set(entry.id, blob);
    }
    return { manifest, data, imageBlobs };
}
/** Read v1 without discarding existing layout, reward or image identities. */
function normalizeLegacy(source: BackupData): BackupData {
    const data = structuredClone(source);
    const catalogs = new Map(data.items.map(item => [item.id, item.catalogId]));
    data.rooms = data.rooms.map(room => migrateLegacyRoom(room, catalogs));
    for (const entry of data.completions) {
        const task = data.tasks.find(task => task.id === entry.taskId);
        const goal = data.goals.find(goal => goal.id === task?.goalId);
        entry.description ??= task?.title ?? t("历史行动");
        entry.revision ??= 0;
        entry.status ??= 'active';
        const linkedGoal = !task?.evaluationCategory || task.evaluationCategory === 'goal';
        if (entry.goalId === undefined)
            entry.goalId = linkedGoal ? task?.goalId ?? null : null;
        if (entry.goalSnapshot === undefined)
            entry.goalSnapshot = linkedGoal && goal ? { id: goal.id, title: goal.title, direction: goal.direction, importance: goal.importance } : null;
    }
    data.layoutSnapshots ??= data.snapshots.map(({ imageId: _imageId, profile: _profile, ...layout }) => layout);
    data.roomPhotos ??= data.snapshots.map(snapshot => ({ id: snapshot.id, datasetId: snapshot.datasetId, chapterId: snapshot.chapterId, layoutSnapshotId: snapshot.id, imageId: snapshot.imageId, name: t("房间照片"), captureId: 'legacy:' + snapshot.id, roomRevision: snapshot.roomRevision, floorLevel: 1, profile: snapshot.profile, createdAt: snapshot.createdAt }));
    for (const future of data.futures)
        if (!future.sourcePhotoId && data.roomPhotos.some(photo => photo.id === future.snapshotId))
            future.sourcePhotoId = future.snapshotId;
    return data;
}
function sanitizeOperation(operation: AiOperationRecord): AiOperationRecord {
    const clean = (value: unknown): unknown => {
        if (Array.isArray(value))
            return value.map(clean);
        if (!value || typeof value !== 'object')
            return value;
        return Object.fromEntries(Object.entries(value).filter(([key]) => !/^(api_?key|authorization|access_?token|secret|headers)$/i.test(key)).map(([key, child]) => [key, clean(child)]));
    };
    const copy = clean(operation) as AiOperationRecord;
    if (copy.kind === 'daily' && ['saved', 'abandoned'].includes(copy.status)) {
        copy.inputSnapshot = { day: (copy.inputSnapshot as {
                day?: string;
            })?.day };
        copy.result = undefined;
    }
    return copy;
}
function remapBackup(preview: BackupPreview) {
    const source = normalizeLegacy(preview.data);
    const oldDatasetId = source.meta.activeDatasetId, datasetId = crypto.randomUUID();
    const references = new Map<string, string>([[oldDatasetId, datasetId]]);
    const register = (id: string) => { if (!references.has(id))
        references.set(id, crypto.randomUUID()); };
    for (const name of datasetTables)
        for (const row of source[name] ?? [])
            register(row.id);
    for (const row of [...source.ledger, ...(source.aiOperations ?? []), ...(source.journalCorrections ?? []), ...(source.pocketEntries ?? [])])
        register('operationId' in row ? row.operationId : row.id);
    for (const photo of source.roomPhotos ?? [])
        register(photo.captureId);
    for (const draft of source.drafts) {
        const data = draft.data as {
            operationId?: string;
            captureId?: string;
        } | null;
        if (data?.operationId)
            register(data.operationId);
        if (data?.captureId)
            register(data.captureId);
    }
    const mapped = (id: string) => references.get(id) ?? id;
    const scope = (value: string) => value.split(':').map(mapped).join(':');
    // Canonical draft ids are consumed by the same forms after restore.
    for (const draft of source.drafts)
        references.set(draft.id, draft.scopeId ? `${draft.kind}:${datasetId}:${scope(draft.scopeId)}` : scope(draft.id));
    const transform = (value: unknown, key = ''): unknown => {
        if (typeof value === 'string') {
            if (key === 'sourceId' || key === 'exampleId')
                return value;
            if (key === 'dedupeKey' || key === 'scopeId' || key === 'draftId' || key === 'selectedIds')
                return scope(value);
            return key === 'id' || /Ids?$/.test(key) ? mapped(value) : value;
        }
        if (Array.isArray(value))
            return value.map(child => transform(child, key));
        if (!value || typeof value !== 'object')
            return value;
        return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, transform(child, name)]));
    };
    const data = transform(source) as BackupData;
    data.meta.activeDatasetId = datasetId;
    data.meta.currentChapterId = mapped(source.meta.currentChapterId);
    data.wallets = data.wallets.map(wallet => ({ ...wallet, id: datasetId, datasetId }));
    data.pocketGoals = (data.pocketGoals ?? []).map(goal => ({ ...goal, id: datasetId, datasetId }));
    data.preferences = (data.preferences ?? []).map(preference => ({ ...preference, id: datasetId, datasetId }));
    data.aiOperations = (source.aiOperations ?? []).map(operation => {
        const transformed = transform(sanitizeOperation(operation)) as AiOperationRecord;
        const originalMap = operation.referenceMap ?? {};
        const referenceMap = { ...Object.fromEntries(references), ...Object.fromEntries(Object.entries(originalMap).map(([original, previous]) => [original, mapped(previous)])) };
        return { ...transformed, recoveryId: operation.recoveryId ?? operation.id, referenceMap,
            status: ['pending', 'running'].includes(operation.status) ? 'unknown' : operation.status };
    });
    const images = source.images.map(row => ({ ...data.images.find(entry => entry.id === mapped(row.id))!, blob: preview.imageBlobs.get(row.id)! }));
    return { data, images, datasetId };
}
const datasetTables = [
    "chapters",
    "profiles",
    "goals",
    "tasks",
    "completions",
    "ledger",
    "wallets",
    "items",
    "rooms",
    "snapshots",
    "images",
    "futures",
    "drafts",
    "transitions",
    "pocketEntries",
    "pocketGoals",
    "aiOperations", "journalCorrections", "layoutSnapshots", "roomPhotos", "favorites", "preferences",
] as const;
export async function cleanupDataset(datasetId: string, database: LifeDB = db) {
    await database.transaction("rw", [database.datasets, ...datasetTables.map((name) => database[name])], async () => {
        for (const name of datasetTables)
            await database[name].where("datasetId").equals(datasetId).delete();
        await database.datasets.delete(datasetId);
    });
}
export async function restoreBackup(preview: BackupPreview, expectedRevision: number, database: LifeDB = db, options?: {
    onStagedTable?: (name: string) => void;
}) {
    validateBackupData(preview.data, preview.manifest.images);
    const before = await database.meta.get("singleton");
    requireCondition(before && before.revision === expectedRevision, t("当前记录已改变，请重新确认恢复。"));
    if (navigator.storage?.estimate) {
        const estimate = await navigator.storage.estimate();
        if (estimate.quota !== undefined && estimate.usage !== undefined) {
            const imageBytes = preview.manifest.images.reduce((sum, entry) => sum + entry.size, 0);
            const required = Math.ceil(imageBytes * 1.3 + JSON.stringify(preview.data).length * 2);
            requireCondition(estimate.quota - estimate.usage >= required, t("浏览器剩余空间不足，当前记录没有被替换。"));
        }
    }
    const restored = remapBackup(preview);
    const data = restored.data;
    validateBackupData(data, restored.images.map(image => ({ id: image.id, path: `images/${image.id}.bin`, mimeType: image.mimeType, size: image.size, sha256: image.sha256 ?? '' })));
    try {
        await database.transaction("rw", [database.datasets, ...datasetTables.map((name) => database[name])], async () => {
            await database.datasets.add({
                id: restored.datasetId,
                createdAt: new Date().toISOString(),
                schemaVersion: 3,
            });
            for (const name of datasetTables) {
                if (name === "images")
                    await database.images.bulkAdd(restored.images);
                else if (data[name]?.length)
                    await (database[name] as unknown as {
                        bulkAdd(rows: unknown[]): Promise<unknown>;
                    }).bulkAdd(data[name] as unknown[]);
                options?.onStagedTable?.(name);
            }
        });
        for (const name of datasetTables) {
            const count = await database[name]
                .where("datasetId")
                .equals(restored.datasetId)
                .count();
            requireCondition(count === (data[name]?.length ?? 0), t("恢复数据写入不完整。"));
        }
        await database.transaction("rw", database.meta, async () => {
            const current = await database.meta.get("singleton");
            requireCondition(current &&
                current.activeDatasetId === before.activeDatasetId &&
                current.revision === expectedRevision, t("恢复期间当前记录已改变，请重新确认。"));
            await database.meta.put({
                ...data.meta,
                id: "singleton",
                revision: current.revision + 1,
                updatedAt: new Date().toISOString(),
            });
        });
    }
    catch (cause) {
        await cleanupDataset(restored.datasetId, database).catch(() => undefined);
        throw cause;
    }
    await cleanupDataset(before.activeDatasetId, database).catch(() => undefined);
    return {
        chapterCount: data.chapters.length,
        imageCount: data.images.length,
        growth: data.wallets[0].lifetimeGrowth,
        spendable: data.wallets[0].spendable,
    };
}
