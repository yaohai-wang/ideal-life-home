import { db, type LifeDB } from '../../storage/db';
import { readDraft, saveDraft, type SavedDraft } from '../../domain/drafts';
import { restoreVisionDraft, type VisionDraft } from './vision-draft';

type Identity = { sessionId: string; revision: number; editToken: string; writeToken?: string };
interface Checkpoint {
  version: 1;
  id: string;
  datasetId: string;
  chapterId: string;
  base: { revision: number; sessionId: string } | null;
  ancestors: Identity[];
  draft: VisionDraft;
}
const storageForTab = () => { try { return typeof sessionStorage === 'undefined' ? undefined : sessionStorage; } catch { return undefined; } };
export const visionCheckpointKey = (datasetId: string, chapterId: string) => `ideal-life:vision-write-ahead:${datasetId}:${chapterId}`;
const identity = (draft: VisionDraft): Identity => ({ sessionId: draft.sessionId, revision: draft.revision, editToken: draft.editToken, writeToken: draft.writeToken });
// Content revision does not change when a step or an AI preview changes. Only
// an exact known write can authorize replay over an already advanced DB record.
const sameIdentity = (a: Identity, b: Identity) => Boolean(a.writeToken && b.writeToken) && a.writeToken === b.writeToken && a.sessionId === b.sessionId && a.revision === b.revision && a.editToken === b.editToken;

function readCheckpoint(datasetId: string, chapterId: string, storage = storageForTab()): Checkpoint | undefined {
  if (!storage) return;
  try {
    const value = JSON.parse(storage.getItem(visionCheckpointKey(datasetId, chapterId)) || 'null') as Checkpoint | null;
    if (!value || value.version !== 1 || value.datasetId !== datasetId || value.chapterId !== chapterId || typeof value.id !== 'string' || value.draft?.version !== 2 || !restoreVisionDraft(value.draft) || !Array.isArray(value.ancestors)) return;
    if (value.ancestors.some(row => !row || typeof row.sessionId !== 'string' || typeof row.editToken !== 'string' || !Number.isSafeInteger(row.revision) || (row.writeToken !== undefined && typeof row.writeToken !== 'string'))) return;
    if (value.base !== null && (!value.base || !Number.isSafeInteger(value.base.revision) || typeof value.base.sessionId !== 'string')) return;
    return value;
  } catch { return; }
}

/** Synchronous reload protection only. IndexedDB remains the canonical draft. */
export function stageVisionCheckpoint(datasetId: string, chapterId: string, draft: VisionDraft, base?: SavedDraft<VisionDraft>, storage = storageForTab()) {
  if (!storage) return;
  const previous = readCheckpoint(datasetId, chapterId, storage);
  const sameSession = previous?.draft.sessionId === draft.sessionId && previous?.draft.expectedProfileUpdatedAt === draft.expectedProfileUpdatedAt;
  const ancestors = sameSession ? [...previous.ancestors, identity(previous.draft)] : [];
  if (base?.data.version === 2 && typeof base.data.editToken === 'string') ancestors.push(identity(base.data));
  const checkpoint: Checkpoint = {
    version: 1, id: crypto.randomUUID(), datasetId, chapterId,
    base: base ? { revision: base.revision, sessionId: base.sessionId } : sameSession ? previous.base : null,
    ancestors: ancestors.filter((row, index) => ancestors.findIndex(other => sameIdentity(row, other)) === index),
    draft,
  };
  storage.setItem(visionCheckpointKey(datasetId, chapterId), JSON.stringify(checkpoint));
  return checkpoint.id;
}

/** An earlier queued commit must never erase the checkpoint for newer typing. */
export function acknowledgeVisionCheckpoint(datasetId: string, chapterId: string, checkpointId: string | undefined, saved: SavedDraft<VisionDraft>, storage = storageForTab()) {
  if (!storage || !checkpointId) return;
  const current = readCheckpoint(datasetId, chapterId, storage);
  if (!current) return;
  const key = visionCheckpointKey(datasetId, chapterId);
  if (current.id === checkpointId) { storage.removeItem(key); return; }
  if (current.ancestors.some(row => sameIdentity(row, identity(saved.data)))) {
    storage.setItem(key, JSON.stringify({ ...current, base: { revision: saved.revision, sessionId: saved.sessionId } }));
  }
}

export async function recoverVisionCheckpoint(datasetId: string, chapterId: string, database: LifeDB = db, storage = storageForTab()): Promise<'none' | 'recovered' | 'conflict' | 'obsolete'> {
  const checkpoint = readCheckpoint(datasetId, chapterId, storage);
  if (!checkpoint || !storage) return 'none';
  const outcome = await database.transaction('rw', database.meta, database.drafts, database.profiles, database.aiOperations, async () => {
    const meta = await database.meta.get('singleton');
    if (!meta || meta.activeDatasetId !== datasetId || meta.currentChapterId !== chapterId) return 'obsolete' as const;
    const profile = await database.profiles.where('chapterId').equals(chapterId).filter(row => row.datasetId === datasetId).first();
    if ((profile?.updatedAt ?? null) !== checkpoint.draft.expectedProfileUpdatedAt) return 'obsolete' as const;
    if (checkpoint.draft.operationId) {
      const operation = await database.aiOperations.get(checkpoint.draft.operationId);
      if (operation && (operation.datasetId !== datasetId || operation.chapterId !== chapterId || ['saved', 'abandoned'].includes(operation.status))) return 'obsolete' as const;
    }
    const saved = await readDraft<VisionDraft>('vision', datasetId, chapterId, database);
    if (saved) {
      const savedDraft = restoreVisionDraft(saved.data, profile);
      const matchesBase = checkpoint.base?.revision === saved.revision && checkpoint.base?.sessionId === saved.sessionId;
      const matchesOwnWrite = savedDraft && [identity(checkpoint.draft), ...checkpoint.ancestors].some(row => sameIdentity(row, identity(savedDraft)));
      if (!matchesBase && !matchesOwnWrite) return 'conflict' as const;
    } else if (checkpoint.base) {
      // A formerly durable draft was explicitly cleared elsewhere.
      return 'obsolete' as const;
    }
    if (readCheckpoint(datasetId, chapterId, storage)?.id !== checkpoint.id) return 'conflict' as const;
    await saveDraft({ kind: 'vision', datasetId, chapterId, scopeId: chapterId, data: checkpoint.draft, expectedRevision: saved?.revision ?? 0 }, database);
    return 'recovered' as const;
  });
  if (outcome !== 'conflict' && readCheckpoint(datasetId, chapterId, storage)?.id === checkpoint.id) storage.removeItem(visionCheckpointKey(datasetId, chapterId));
  return outcome;
}
