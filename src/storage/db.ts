import Dexie, { type EntityTable, type Table } from "dexie";
import { migrateLegacyRoom } from "./migrate-room";

export type TaskKind = "once" | "daily";
export type ItemState = "inventory" | "placed" | "wall" | "floor";

export interface AppMeta {
  id: "singleton";
  activeDatasetId: string;
  currentChapterId: string;
  onboardingStep: number;
  onboardingDone: boolean;
  revision: number;
  updatedAt: string;
}

export interface DatasetRecord {
  id: string;
  createdAt: string;
  schemaVersion: number;
}
export interface ChapterRecord {
  id: string;
  datasetId: string;
  title: string;
  startedAt: string;
  endedAt?: string;
  status: "current" | "archived";
  profileSnapshot?: LifeProfile;
  coverImageId?: string;
}
export interface LifeProfile {
  id: string;
  datasetId: string;
  chapterId: string;
  directions: string[];
  description: string;
  background: string;
  availableTime: string;
  difficulty: string;
  values: string;
  habits: string;
  socialPreference: string;
  desiredFeeling: string;
  updatedAt: string;
  horizonYears?: 1 | 2;
  idealSummary?: string;
  goalsText?: string;
}
export interface GoalRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  sourceId: string;
  title: string;
  direction: string;
  importance: number;
  urgency: number;
  difficulty: number;
  dueDate?: string;
  status: "draft" | "active" | "completed";
  priority?: number;
  suggestionVersion?: number;
  aiReason?: string;
  horizonYears?: 1 | 2;
  createdAt: string;
}
export interface TaskRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  goalId: string;
  sourceId: string;
  title: string;
  kind: TaskKind;
  reward: number;
  status: "active" | "completed";
  importance?: number;
  evaluationCategory?: string;
  aiReason?: string;
  reportOperationId?: string;
  createdAt: string;
}
export interface CompletionRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  taskId: string;
  sourceId: string;
  dedupeKey: string;
  completedAt: string;
  localDate: string;
  reward: number;
  operationId: string;
  description?: string;
  revision?: number;
  status?: "active" | "deleted";
  goalId?: string | null;
  goalSnapshot?: { id: string; title: string; direction: string; importance: number } | null;
  evaluation?: { category: string; importance: number; effort: number; reason: string; ruleVersion: number };
  updatedAt?: string;
}
export interface JournalCorrectionRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  completionId: string;
  operationId: string;
  before: { description: string; reward: number; status: "active" | "deleted"; revision: number };
  after: { description: string; reward: number; status: "active" | "deleted"; revision: number };
  delta: number;
  createdAt: string;
}
export interface LedgerRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  operationId: string;
  type: "reward" | "reward_adjustment" | "purchase" | "starter";
  amount: number;
  referenceId: string;
  createdAt: string;
}
export interface WalletRecord {
  id: string;
  datasetId: string;
  lifetimeGrowth: number;
  spendable: number;
  revision: number;
}
export interface PocketEntryRecord {
  id: string;
  datasetId: string;
  operationId: string;
  type: "income" | "expense";
  amountCents: number;
  currency: "CNY";
  category: string;
  note: string;
  date: string;
  createdAt: string;
  updatedAt?: string;
}
export interface PocketGoalRecord {
  id: string;
  datasetId: string;
  title: string;
  currency: "CNY";
  targetCents: number;
  savedCents: number;
  updatedAt: string;
}
export interface ItemRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  catalogId: string;
  purchaseOperationId: string;
  state: ItemState;
  x?: number;
  y?: number;
  floorLevel?: number;
  acquiredAt: string;
  rotation?: 0 | 90 | 180 | 270;
  interaction?: { doorOpen?: boolean; lightOn?: boolean };
}
export interface RoomRegion {
  id: string;
  floorLevel: number;
  /** Half-metre cell coordinates, represented as "x,y". */
  cells: string[];
  wallItemId?: string;
  floorItemId?: string;
  wallCatalogId?: string;
  floorCatalogId?: string;
}
export interface InactiveFloor {
  floorLevel: number;
  walls: InteriorWall[];
  windows: WindowPlacement[];
  regions: RoomRegion[];
}
export interface RoomRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  width: number;
  height: number;
  floors?: number;
  floorNames?: string[];
  walls?: InteriorWall[];
  stations?: StationPlacement[];
  windows?: WindowPlacement[];
  stairs?: StaircaseSettings;
  environment?: HouseEnvironment;
  wallItemId?: string;
  floorItemId?: string;
  revision: number;
  completedAt?: string;
  updatedAt: string;
  regions?: RoomRegion[];
  inactiveFloors?: InactiveFloor[];
}
export type StationId = "vision" | "journal" | "shop" | "archive" | "future" | "gallery" | "wallet";
/** Station centres use metres in the plan's 0..width / 0..height coordinates. */
export interface StationPlacement {
  id: StationId;
  x: number;
  y: number;
  floorLevel: number;
  rotation?: number;
  /** Centre height above this floor; omitted legacy records remain at 1.65 m. */
  mountHeight?: number;
  state?: "placed" | "inventory";
}
/** Axis-aligned partition; a door leaves a one-metre opening. */
export interface InteriorWall {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  floorLevel: number;
  door?: boolean;
  /** Door centre measured from the endpoint with the smaller coordinate; absent means centred. */
  doorOffset?: number;
  doorWidth?: number;
}
export interface WindowPlacement {
  id: string;
  side: "north" | "east" | "south" | "west";
  /** Centre distance in metres along x on north/south walls, or y on east/west. */
  offset: number;
  width: number;
  height: number;
  sill: number;
  floorLevel: number;
  open: boolean;
  frameStyle?: "slim" | "classic";
  frameMaterial?: "oak" | "white" | "dark";
  glass?: "clear" | "frosted";
}
export interface StaircaseSettings {
  x: number;
  y: number;
  width: number;
  run: number;
  rotation: 0 | 90 | 180 | 270;
  material: "oak" | "stone" | "concrete" | "steel";
}
export interface HouseEnvironment {
  season: "auto" | "spring" | "summer" | "autumn" | "winter";
  hour: number;
  timeMode?: "auto" | "manual";
}
export interface SnapshotItem {
  id: string;
  catalogId: string;
  state: ItemState;
  x?: number;
  y?: number;
  floorLevel?: number;
  rotation?: 0 | 90 | 180 | 270;
  interaction?: { doorOpen?: boolean; lightOn?: boolean };
}
export interface RoomSnapshot {
  id: string;
  datasetId: string;
  chapterId: string;
  roomRevision: number;
  width: number;
  height: number;
  floors?: number;
  floorNames?: string[];
  walls?: InteriorWall[];
  stations?: StationPlacement[];
  windows?: WindowPlacement[];
  stairs?: StaircaseSettings;
  environment?: HouseEnvironment;
  items: SnapshotItem[];
  wallCatalogId?: string;
  floorCatalogId?: string;
  profile: LifeProfile | null;
  imageId: string;
  createdAt: string;
  regions?: RoomRegion[];
  inactiveFloors?: InactiveFloor[];
}
export type LayoutSnapshotRecord = Omit<RoomSnapshot, "imageId" | "profile">;
export interface PhotoCamera {
  position: number[];
  target: number[];
  mode?: string;
  /** Perspective field of view in degrees and image width / height at capture. */
  fov?: number;
  aspect?: number;
  /** World-space orientation [x, y, z, w]; authoritative when present. */
  quaternion?: number[];
}
export interface RoomPhotoRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  layoutSnapshotId: string;
  imageId: string;
  name: string;
  captureId: string;
  roomRevision: number;
  floorLevel: number;
  camera?: PhotoCamera;
  resolvedEnvironment?: { season: string; hour: number };
  profile: LifeProfile | null;
  createdAt: string;
}
export interface FavoriteRecord {
  id: string;
  datasetId: string;
  exampleId: string;
  createdAt: string;
}
export interface PreferenceRecord {
  id: string;
  datasetId: string;
  quality: "auto" | "high" | "standard";
  reducedMotion?: boolean;
  hints?: Record<string, boolean>;
  locale?: 'zh' | 'en' | 'ja';
  character?: 'male' | 'female';
  updatedAt: string;
}
export interface ImageRecord {
  id: string;
  datasetId: string;
  kind: "room" | "future" | "thumbnail";
  mimeType: string;
  blob: Blob;
  size: number;
  sha256?: string;
  createdAt: string;
}
export interface FutureHomeRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  snapshotId: string;
  imageId: string;
  version: number;
  style: string;
  futureDegree: string;
  reflection: string;
  createdAt: string;
  sourcePhotoId?: string;
  profileSnapshot?: LifeProfile | null;
}
export interface AiOperationRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  kind: "goal" | "room" | "future" | "life" | "daily" | "daily-correction";
  status:
    | "pending"
    | "running"
    | "received"
    | "saved"
    | "unknown"
    | "failed"
    | "abandoned";
  inputSnapshot: unknown;
  result?: unknown;
  error?: string;
  providerResponseId?: string;
  createdAt: string;
  updatedAt: string;
  draftId?: string;
  draftRevision?: number;
  draftSessionId?: string;
  targetRecordId?: string;
  targetChapterId?: string;
  targetRevision?: number;
  recoveryId?: string;
  referenceMap?: Record<string, string>;
}
export interface DraftRecord {
  id: string;
  datasetId: string;
  kind: string;
  data: unknown;
  updatedAt: string;
  chapterId?: string;
  revision?: number;
  sessionId?: string;
  scopeId?: string;
}
export interface ChapterTransitionRecord {
  id: string;
  datasetId: string;
  fromChapterId: string;
  toChapterId: string;
  itemIds: string[];
  carriedGoalIds: string[];
  createdAt: string;
}

export class LifeDB extends Dexie {
  accountSync!: Table<{ id: 'state'; revision: number; digest: string; updatedAt: string | null }, string>;
  meta!: Table<AppMeta, string>;
  datasets!: EntityTable<DatasetRecord, "id">;
  chapters!: EntityTable<ChapterRecord, "id">;
  profiles!: EntityTable<LifeProfile, "id">;
  goals!: EntityTable<GoalRecord, "id">;
  tasks!: EntityTable<TaskRecord, "id">;
  completions!: EntityTable<CompletionRecord, "id">;
  ledger!: EntityTable<LedgerRecord, "id">;
  wallets!: EntityTable<WalletRecord, "id">;
  items!: EntityTable<ItemRecord, "id">;
  rooms!: EntityTable<RoomRecord, "id">;
  snapshots!: EntityTable<RoomSnapshot, "id">;
  images!: EntityTable<ImageRecord, "id">;
  futures!: EntityTable<FutureHomeRecord, "id">;
  aiOperations!: EntityTable<AiOperationRecord, "id">;
  drafts!: EntityTable<DraftRecord, "id">;
  transitions!: EntityTable<ChapterTransitionRecord, "id">;
  pocketEntries!: EntityTable<PocketEntryRecord, "id">;
  pocketGoals!: EntityTable<PocketGoalRecord, "id">;
  journalCorrections!: EntityTable<JournalCorrectionRecord, "id">;
  layoutSnapshots!: EntityTable<LayoutSnapshotRecord, "id">;
  roomPhotos!: EntityTable<RoomPhotoRecord, "id">;
  favorites!: EntityTable<FavoriteRecord, "id">;
  preferences!: EntityTable<PreferenceRecord, "id">;

  constructor(name = "ideal-life-v1") {
    super(name);
    this.version(1).stores({
      meta: "id",
      datasets: "id",
      chapters: "id,datasetId,[datasetId+status]",
      profiles: "id,datasetId,chapterId",
      goals: "id,datasetId,chapterId,sourceId",
      tasks: "id,datasetId,chapterId,goalId,sourceId",
      completions: "id,datasetId,chapterId,&dedupeKey,taskId,sourceId",
      ledger: "id,datasetId,chapterId,&operationId",
      wallets: "id,datasetId",
      items: "id,datasetId,chapterId,catalogId,state",
      rooms: "id,datasetId,&chapterId",
      snapshots: "id,datasetId,chapterId",
      images: "id,datasetId,kind",
      futures: "id,datasetId,chapterId,snapshotId",
      aiOperations: "id,datasetId,chapterId,kind",
      drafts: "id,datasetId,kind",
      transitions: "id,datasetId,fromChapterId,toChapterId",
    });
    this.version(2).stores({
      pocketEntries: "id,datasetId,&operationId,date",
      pocketGoals: "id,datasetId",
    });
    this.version(3).stores({
      journalCorrections: "id,datasetId,chapterId,completionId,&operationId",
      layoutSnapshots: "id,datasetId,chapterId,[chapterId+roomRevision]",
      roomPhotos: "id,datasetId,chapterId,layoutSnapshotId,&captureId",
      favorites: "id,datasetId,&[datasetId+exampleId]",
      preferences: "id,datasetId",
      drafts: "id,datasetId,kind,chapterId,scopeId",
      aiOperations: "id,datasetId,chapterId,kind,status",
    }).upgrade(async (transaction) => {
      const tasks = await transaction.table<TaskRecord>("tasks").toArray();
      const goals = await transaction.table<GoalRecord>("goals").toArray();
      const taskById = new Map(tasks.map((task) => [task.id, task]));
      const goalById = new Map(goals.map((goal) => [goal.id, goal]));
      await transaction.table<CompletionRecord>("completions").toCollection().modify((entry) => {
        const task = taskById.get(entry.taskId);
        const goal = task ? goalById.get(task.goalId) : undefined;
        entry.description ??= task?.title ?? "历史行动";
        entry.revision ??= 0;
        entry.status ??= "active";
        const linkedGoal = !task?.evaluationCategory || task.evaluationCategory === 'goal';
        if (entry.goalId === undefined) entry.goalId = linkedGoal ? task?.goalId ?? null : null;
        if (entry.goalSnapshot === undefined) entry.goalSnapshot = linkedGoal && goal ? { id: goal.id, title: goal.title, direction: goal.direction, importance: goal.importance } : null;
      });
      await transaction.table<ItemRecord>("items").toCollection().modify((item) => { item.rotation ??= 0; });
      const itemCatalogs = new Map((await transaction.table<ItemRecord>("items").toArray()).map(item => [item.id, item.catalogId]));
      await transaction.table<RoomRecord>("rooms").toCollection().modify((room) => {
        Object.assign(room, migrateLegacyRoom(room, itemCatalogs));
      });
      const snapshots = await transaction.table<RoomSnapshot>("snapshots").toArray();
      for (const snapshot of snapshots) {
        const { imageId, profile, ...layout } = snapshot;
        await transaction.table<LayoutSnapshotRecord>("layoutSnapshots").put(layout);
        await transaction.table<RoomPhotoRecord>("roomPhotos").put({
          id: snapshot.id, datasetId: snapshot.datasetId, chapterId: snapshot.chapterId,
          layoutSnapshotId: snapshot.id, imageId, name: "房间照片",
          captureId: "legacy:" + snapshot.id, roomRevision: snapshot.roomRevision,
          floorLevel: 1, profile, createdAt: snapshot.createdAt,
        });
      }
      await transaction.table<FutureHomeRecord>("futures").toCollection().modify((future) => {
        future.sourcePhotoId ??= future.snapshotId;
      });
      await transaction.table<AiOperationRecord>("aiOperations").toCollection().modify((operation) => {
        if (operation.kind === "daily" && operation.status === "saved") {
          const input = operation.inputSnapshot as { day?: string } | null;
          operation.inputSnapshot = { day: input?.day };
          operation.result = undefined;
        }
      });
      await transaction.table<DatasetRecord>("datasets").toCollection().modify((dataset) => { dataset.schemaVersion = 3; });
    });
    this.version(4).stores({ accountSync: 'id' });
  }
}

export let db = new LifeDB();

/** Call before mounting the application; every account has its own local cache. */
export function selectAccountDatabase(accountId: string | null) {
  const name = accountId ? `ideal-life-account-${encodeURIComponent(accountId)}` : 'ideal-life-v1';
  if (db.name !== name) { db.close(); db = new LifeDB(name); }
  return db;
}

export async function ensureInitialized(
  database: LifeDB = db,
): Promise<AppMeta> {
  return database.transaction(
    "rw",
    database.meta,
    database.datasets,
    database.chapters,
    database.wallets,
    database.rooms,
    async () => {
      const existing = await database.meta.get("singleton");
      if (existing) return existing;
      const now = new Date().toISOString();
      const datasetId = crypto.randomUUID();
      const chapterId = crypto.randomUUID();
      const appMeta: AppMeta = {
        id: "singleton",
        activeDatasetId: datasetId,
        currentChapterId: chapterId,
        onboardingStep: 0,
        onboardingDone: false,
        revision: 0,
        updatedAt: now,
      };
      await database.datasets.add({
        id: datasetId,
        createdAt: now,
        schemaVersion: 3,
      });
      await database.chapters.add({
        id: chapterId,
        datasetId,
        title: "第一章",
        startedAt: now,
        status: "current",
      });
      await database.wallets.add({
        id: datasetId,
        datasetId,
        lifetimeGrowth: 0,
        spendable: 0,
        revision: 0,
      });
      await database.rooms.add({
        id: crypto.randomUUID(),
        datasetId,
        chapterId,
        width: 12,
        height: 10,
        environment: { season: "auto", hour: 14, timeMode: "auto" },
        revision: 0,
        updatedAt: now,
      });
      await database.meta.add(appMeta);
      return appMeta;
    },
  );
}

export async function readCurrentContext(database: LifeDB = db) {
  const meta = await database.meta.get("singleton");
  if (!meta) throw new Error("本地记录尚未初始化。");
  const [chapter, wallet, room] = await Promise.all([
    database.chapters.get(meta.currentChapterId),
    database.wallets.get(meta.activeDatasetId),
    database.rooms.where("chapterId").equals(meta.currentChapterId).first(),
  ]);
  if (!chapter || !wallet || !room)
    throw new Error("本地记录不完整，请从设置恢复备份。");
  return { meta, chapter, wallet, room };
}

export async function currentContext(database: LifeDB = db) {
  await ensureInitialized(database);
  return readCurrentContext(database);
}
