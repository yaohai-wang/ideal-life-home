import { createFurnishedApartmentLayout } from '../config/furnished-apartment';
import { catalogById } from '../config/catalog';
import { db, type DraftRecord, type ItemRecord, type LedgerRecord, type LifeDB, type RoomRecord } from '../storage/db';
import { RuleError, validateHouseLayout } from './actions';
import { t } from '../i18n';

const INSTALLATION_KIND = 'furnished-apartment-v1';

export interface FurnishedApartmentScope {
  datasetId: string;
  chapterId: string;
  expectedRevision?: number;
  /** Allow an account cache only after the user explicitly selects that scope. */
  accountScope?: 'local' | 'current';
}

export interface FurnishedApartmentInstallation {
  version: 1;
  status: 'applied' | 'restored';
  before: { room: RoomRecord; items: ItemRecord[] };
  addedItemIds: string[];
  reusedItemIds: string[];
  appliedAt: string;
  restoredAt?: string;
}

export interface FurnishedApartmentReceipt {
  applied: boolean;
  status: FurnishedApartmentInstallation['status'];
  backupId: string;
  room: RoomRecord;
  items: ItemRecord[];
  addedItemIds: string[];
  reusedItemIds: string[];
}

export const furnishedApartmentBackupId = (datasetId: string, chapterId: string) =>
  `${INSTALLATION_KIND}:${datasetId}:${chapterId}`;

/** Local by default; applying to an account cache needs an explicit scope choice. */
function assertAccountScope(input: FurnishedApartmentScope, database: LifeDB) {
  if (input.accountScope !== 'current' && database.name.startsWith('ideal-life-account-'))
    throw new RuleError(t('此房间布置仅用于当前本地账户。'));
}

async function readScope(input: FurnishedApartmentScope, database: LifeDB) {
  const meta = await database.meta.get('singleton');
  const chapter = await database.chapters.get(input.chapterId);
  const room = await database.rooms.where('chapterId').equals(input.chapterId).first();
  if (!meta || meta.activeDatasetId !== input.datasetId || meta.currentChapterId !== input.chapterId ||
      chapter?.datasetId !== input.datasetId || chapter.status !== 'current' || !room || room.datasetId !== input.datasetId)
    throw new RuleError(t('当前房间已改变，请重新打开。'));
  const items = await database.items.where('chapterId').equals(input.chapterId).toArray();
  if (items.some(item => item.datasetId !== input.datasetId))
    throw new RuleError(t('物品已变化，请重新打开布置。'));
  return { meta, room, items };
}

function park(item: ItemRecord): ItemRecord {
  return { ...item, state: 'inventory', x: undefined, y: undefined, floorLevel: undefined, interaction: undefined };
}

/**
 * Installs the authorized furnished apartment into one explicitly selected chapter.
 * The durable backup doubles as the one-time marker, including after restoration.
 * Later calls leave user edits alone. No wallet, profile, task or archive is changed.
 */
export async function applyFurnishedApartmentToCurrentRoom(
  input: FurnishedApartmentScope,
  database: LifeDB = db,
): Promise<FurnishedApartmentReceipt> {
  assertAccountScope(input, database);
  return database.transaction('rw', [database.meta, database.chapters, database.rooms, database.items, database.ledger, database.drafts], async () => {
    const { meta, room: beforeRoom, items: beforeItems } = await readScope(input, database);
    const backupId = furnishedApartmentBackupId(input.datasetId, input.chapterId);
    const existing = await database.drafts.get(backupId);
    if (existing) {
      const installation = existing.data as FurnishedApartmentInstallation;
      if (installation.version !== 1 || !['applied', 'restored'].includes(installation.status))
        throw new RuleError(t('房间恢复备份无效，原有房间未修改。'));
      return { applied: false, status: installation.status, backupId, room: beforeRoom, items: beforeItems,
        addedItemIds: installation.addedItemIds, reusedItemIds: installation.reusedItemIds };
    }
    if (input.expectedRevision !== undefined && beforeRoom.revision !== input.expectedRevision)
      throw new RuleError(t('房间已在其他页面修改，请重新查看后应用。'));

    const layout = createFurnishedApartmentLayout();
    const now = new Date().toISOString();
    const items = beforeItems.map(park);
    const used = new Set<string>();
    const addedItemIds: string[] = [], reusedItemIds: string[] = [];
    const grants: LedgerRecord[] = [];
    function take(catalogId: string): ItemRecord {
      if (!catalogById.has(catalogId)) throw new RuleError(t('找不到这件物品。'));
      let item = items.find(entry => entry.catalogId === catalogId && !used.has(entry.id));
      if (item) reusedItemIds.push(item.id);
      else {
        const id = crypto.randomUUID(), operationId = crypto.randomUUID();
        item = { id, datasetId: input.datasetId, chapterId: input.chapterId, catalogId,
          purchaseOperationId: operationId, state: 'inventory', acquiredAt: now, rotation: 0 };
        items.push(item); addedItemIds.push(id);
        // A zero-cost grant retains the existing backup/purchase referential contract.
        grants.push({ id: crypto.randomUUID(), datasetId: input.datasetId, chapterId: input.chapterId,
          operationId, type: 'purchase', amount: 0, referenceId: id, createdAt: now });
      }
      used.add(item.id);
      return item;
    }
    for (const placement of layout.furniture) {
      const item = take(placement.catalogId);
      Object.assign(item, { state: 'placed', x: placement.x, y: placement.y, rotation: placement.rotation,
        floorLevel: 1, interaction: undefined });
    }
    const room: RoomRecord = { ...beforeRoom, ...layout.room, revision: beforeRoom.revision + 1,
      updatedAt: now, completedAt: undefined, wallItemId: undefined, floorItemId: undefined,
      stairs: undefined, inactiveFloors: undefined };
    const materials = new Map<string, ItemRecord>();
    for (const region of room.regions ?? []) {
      for (const category of ['floor', 'wall'] as const) {
        const catalogId = region[`${category}CatalogId`];
        if (!catalogId) continue;
        let material = materials.get(catalogId);
        if (!material) { material = take(catalogId); material.state = category; materials.set(catalogId, material); }
        region[`${category}ItemId`] = material.id;
      }
    }
    validateHouseLayout(room, room.walls ?? [], room.stations ?? [], items);
    const installation: FurnishedApartmentInstallation = {
      version: 1, status: 'applied', before: { room: beforeRoom, items: beforeItems },
      addedItemIds, reusedItemIds, appliedAt: now,
    };
    const backup: DraftRecord = { id: backupId, kind: INSTALLATION_KIND, datasetId: input.datasetId,
      chapterId: input.chapterId, scopeId: input.chapterId, revision: 1, data: installation, updatedAt: now };
    await database.drafts.add(backup);
    if (grants.length) await database.ledger.bulkAdd(grants);
    await database.items.bulkPut(items);
    await database.rooms.put(room);
    await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
    return { applied: true, status: 'applied', backupId, room, items, addedItemIds, reusedItemIds };
  });
}

/** Restore the saved room without deleting granted furniture or subsequent purchases. */
export async function restoreRoomBeforeFurnishedApartment(
  input: FurnishedApartmentScope,
  database: LifeDB = db,
): Promise<FurnishedApartmentReceipt> {
  assertAccountScope(input, database);
  return database.transaction('rw', [database.meta, database.chapters, database.rooms, database.items, database.drafts], async () => {
    const { meta, room: currentRoom, items: currentItems } = await readScope(input, database);
    const backupId = furnishedApartmentBackupId(input.datasetId, input.chapterId);
    const backup = await database.drafts.get(backupId);
    const installation = backup?.data as FurnishedApartmentInstallation | undefined;
    if (!backup || !installation || installation.version !== 1 || !['applied', 'restored'].includes(installation.status) || installation.before.room.id !== currentRoom.id ||
        installation.before.room.datasetId !== input.datasetId || installation.before.room.chapterId !== input.chapterId)
      throw new RuleError(t('房间恢复备份无效，原有房间未修改。'));
    if (installation.status === 'restored') return { applied: false, status: 'restored', backupId,
      room: currentRoom, items: currentItems, addedItemIds: installation.addedItemIds, reusedItemIds: installation.reusedItemIds };
    if (input.expectedRevision !== undefined && currentRoom.revision !== input.expectedRevision)
      throw new RuleError(t('房间已在其他页面修改，请重新查看后应用。'));
    const now = new Date().toISOString();
    const originals = new Map(installation.before.items.map(item => [item.id, item]));
    const items = currentItems.map(item => originals.get(item.id) ?? park(item));
    for (const original of originals.values()) if (!items.some(item => item.id === original.id)) items.push(original);
    const room = { ...installation.before.room, revision: currentRoom.revision + 1, updatedAt: now };
    await database.items.bulkPut(items);
    await database.rooms.put(room);
    await database.drafts.put({ ...backup, revision: (backup.revision ?? 1) + 1,
      data: { ...installation, status: 'restored', restoredAt: now }, updatedAt: now });
    await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
    return { applied: false, status: 'restored', backupId, room, items,
      addedItemIds: installation.addedItemIds, reusedItemIds: installation.reusedItemIds };
  });
}
