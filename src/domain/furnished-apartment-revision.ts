import { createFurnishedApartmentLayout, createLivingWallApartmentLayout, type FurnishedApartmentFurniture } from '../config/furnished-apartment';
import { db, type DraftRecord, type ItemRecord, type LifeDB, type RoomRecord } from '../storage/db';
import { furnishedApartmentBackupId, type FurnishedApartmentInstallation, type FurnishedApartmentScope } from './furnished-apartment';
import { RuleError, validateHouseLayout } from './actions';
import { t } from '../i18n';

const REVISION_KIND = 'furnished-apartment-living-wall-v2';
const FIXTURE_KEYS = new Set(['guest-shower', 'south-bath-shower']);
const WINDOW_IDS = new Set(['apartment-dining-window', 'apartment-living-window']);

export interface FurnishedApartmentRevisionBackup {
  version: 2;
  status: 'applied';
  before: { room: RoomRecord; items: ItemRecord[] };
  movedItemIds: string[];
  appliedAt: string;
}

export interface FurnishedApartmentRevisionReceipt {
  applied: boolean;
  backupId: string;
  room: RoomRecord;
  items: ItemRecord[];
  movedItemIds: string[];
}

export const furnishedApartmentRevisionBackupId = (datasetId: string, chapterId: string) =>
  `${REVISION_KIND}:${datasetId}:${chapterId}`;

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Only an explicit allowlist may change, even if a future preset gains more edits. */
function changedDefinitions<T extends { id: string }>(source: T[], target: T[], allowed: ReadonlySet<string>): T[] {
  if (source.length !== target.length || new Set(target.map(entry => entry.id)).size !== target.length)
    throw new RuleError(t('布局无效。'));
  const changed: T[] = [];
  for (const next of target) {
    const previous = source.find(entry => entry.id === next.id);
    if (!previous) throw new RuleError(t('布局无效。'));
    if (!equal(previous, next)) {
      if (!allowed.has(next.id)) throw new RuleError(t('布局无效。'));
      changed.push(next);
    }
  }
  return changed;
}

function matchesPlacement(item: ItemRecord, source: FurnishedApartmentFurniture) {
  return item.catalogId === source.catalogId && item.state === 'placed' && item.x === source.x && item.y === source.y &&
    (item.rotation ?? 0) === source.rotation && (item.floorLevel ?? 1) === source.floorLevel;
}

/**
 * Revise the authorized v1 apartment in place. Match original installed furniture
 * by its recorded ownership IDs and former placement, never by query ordering.
 * Later purchases, room edits outside the affected area and all life data survive.
 */
export async function applyFurnishedApartmentRevision(
  input: FurnishedApartmentScope,
  database: LifeDB = db,
): Promise<FurnishedApartmentRevisionReceipt> {
  if (input.accountScope !== 'current' && database.name.startsWith('ideal-life-account-'))
    throw new RuleError(t('此房间布置仅用于当前本地账户。'));
  return database.transaction('rw', [database.meta, database.chapters, database.rooms, database.items, database.drafts], async () => {
    const meta = await database.meta.get('singleton');
    const chapter = await database.chapters.get(input.chapterId);
    const beforeRoom = await database.rooms.where('chapterId').equals(input.chapterId).first();
    if (!meta || meta.activeDatasetId !== input.datasetId || meta.currentChapterId !== input.chapterId ||
        chapter?.datasetId !== input.datasetId || chapter.status !== 'current' || !beforeRoom || beforeRoom.datasetId !== input.datasetId)
      throw new RuleError(t('当前房间已改变，请重新打开。'));
    const beforeItems = await database.items.where('chapterId').equals(input.chapterId).toArray();
    if (beforeItems.some(item => item.datasetId !== input.datasetId))
      throw new RuleError(t('物品已变化，请重新打开布置。'));
    const backupId = furnishedApartmentRevisionBackupId(input.datasetId, input.chapterId);
    const existing = await database.drafts.get(backupId);
    if (existing) {
      const saved = existing.data as FurnishedApartmentRevisionBackup;
      if (saved.version !== 2 || saved.status !== 'applied') throw new RuleError(t('房间恢复备份无效，原有房间未修改。'));
      return { applied: false, backupId, room: beforeRoom, items: beforeItems, movedItemIds: saved.movedItemIds };
    }
    const installation = (await database.drafts.get(furnishedApartmentBackupId(input.datasetId, input.chapterId)))?.data as FurnishedApartmentInstallation | undefined;
    if (!installation || installation.version !== 1 || installation.status !== 'applied' ||
        installation.before.room.id !== beforeRoom.id || installation.before.room.datasetId !== input.datasetId || installation.before.room.chapterId !== input.chapterId ||
        !Array.isArray(installation.addedItemIds) || !Array.isArray(installation.reusedItemIds))
      throw new RuleError(t('房间恢复备份无效，原有房间未修改。'));
    if (input.expectedRevision !== undefined && beforeRoom.revision !== input.expectedRevision)
      throw new RuleError(t('房间已在其他页面修改，请重新查看后应用。'));

    const source = createFurnishedApartmentLayout(), target = createLivingWallApartmentLayout();
    if (beforeRoom.width !== source.room.width || beforeRoom.height !== source.room.height || (beforeRoom.floors ?? 1) !== 1 ||
        target.room.width !== source.room.width || target.room.height !== source.room.height || target.room.floors !== 1)
      throw new RuleError(t('房间已在其他页面修改，请重新查看后应用。'));
    const changes = changedDefinitions(source.furniture.map(item => ({ ...item, id: item.key })), target.furniture.map(item => ({ ...item, id: item.key })), FIXTURE_KEYS);
    // The approved revision leaves every partition and material region untouched.
    changedDefinitions(source.room.walls ?? [], target.room.walls ?? [], new Set());
    const windowChanges = changedDefinitions(source.room.windows ?? [], target.room.windows ?? [], WINDOW_IDS);
    const originalIds = new Set([...installation.addedItemIds, ...installation.reusedItemIds]);
    const itemChanges = new Map<string, ItemRecord>();
    for (const next of changes) {
      const old = source.furniture.find(item => item.key === next.key)!;
      if (old.catalogId !== next.catalogId) throw new RuleError(t('布局无效。'));
      const matches = beforeItems.filter(item => originalIds.has(item.id) && !itemChanges.has(item.id) && matchesPlacement(item, old));
      if (matches.length !== 1) throw new RuleError(t('物品已变化，请重新打开布置。'));
      const item = matches[0];
      itemChanges.set(item.id, { ...item, x: next.x, y: next.y, rotation: next.rotation, floorLevel: next.floorLevel });
    }
    const room: RoomRecord = { ...beforeRoom,
      windows: (beforeRoom.windows ?? []).map(window => {
        const next = windowChanges.find(entry => entry.id === window.id);
        // Only free the requested wall band; all other window settings survive.
        return next ? { ...window, offset: next.offset, width: next.width } : window;
      }),
      stations: structuredClone(target.room.stations),
    };
    if (windowChanges.some(next => !beforeRoom.windows?.some(window => window.id === next.id)))
      throw new RuleError(t('房间已在其他页面修改，请重新查看后应用。'));
    const items = beforeItems.map(item => itemChanges.get(item.id) ?? item);
    validateHouseLayout(room, room.walls ?? [], room.stations ?? [], items);
    const now = new Date().toISOString();
    room.revision = beforeRoom.revision + 1;
    room.updatedAt = now;
    room.completedAt = undefined;
    const movedItemIds = [...itemChanges.keys()];
    const data: FurnishedApartmentRevisionBackup = { version: 2, status: 'applied', before: { room: beforeRoom, items: beforeItems }, movedItemIds, appliedAt: now };
    const backup: DraftRecord = { id: backupId, datasetId: input.datasetId, chapterId: input.chapterId,
      kind: REVISION_KIND, scopeId: input.chapterId, revision: 1, data, updatedAt: now };
    await database.drafts.add(backup);
    if (itemChanges.size) await database.items.bulkPut([...itemChanges.values()]);
    await database.rooms.put(room);
    await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
    return { applied: true, backupId, room, items, movedItemIds };
  });
}
