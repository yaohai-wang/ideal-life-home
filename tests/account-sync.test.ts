import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LifeDB, ensureInitialized, selectAccountDatabase } from '../src/storage/db';
import { AccountSync, type SyncView } from '../src/account/sync';
import { readAccountSnapshot, restoreAccountSnapshot, snapshotDigest, validateAccountSnapshot, type AccountDocument, type AccountSnapshot } from '../src/account/snapshot';

const opened: LifeDB[] = [];
const synchronizers: AccountSync[] = [];
let remote: AccountDocument;
let puts: { baseRevision: number; snapshot: AccountSnapshot }[];
const database = () => { const db = new LifeDB(`account-sync-${crypto.randomUUID()}`); opened.push(db); return db; };
function sync(db: LifeDB) {
  const views: SyncView[] = [];
  const result = new AccountSync(db, view => views.push(view));
  synchronizers.push(result);
  return { result, views };
}
function serve(): typeof fetch {
  return async (_input, init) => {
    if (init?.method === 'PUT') {
      const value = JSON.parse(String(init.body));
      puts.push(value);
      if (value.baseRevision !== remote.revision) return Response.json({ code: 'revision_conflict', error: 'Conflict' }, { status: 409 });
      remote = { revision: remote.revision + 1, snapshot: value.snapshot, updatedAt: new Date().toISOString() };
    }
    return Response.json(remote);
  };
}
async function seed(db: LifeDB, revision = 1) {
  await ensureInitialized(db);
  const snapshot = await readAccountSnapshot(db);
  await db.accountSync.put({ id: 'state', revision, digest: await snapshotDigest(snapshot), updatedAt: '2026-10-11T00:00:00.000Z' });
  remote = { revision, snapshot, updatedAt: '2026-10-11T00:00:00.000Z' };
  return snapshot;
}
beforeEach(() => {
  remote = { revision: 0, snapshot: null, updatedAt: null };
  puts = [];
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('fetch', serve());
});
afterEach(async () => {
  synchronizers.splice(0).forEach(value => value.stop());
  for (const db of opened.splice(0)) { try { await db.delete(); } catch { /* Already closed by account switching. */ } }
  vi.unstubAllGlobals();
});

describe('account snapshots and synchronization', () => {
  it('restores every table and Blob, and keeps account sync metadata out of uploaded snapshots', async () => {
    const original = database();
    const meta = await ensureInitialized(original);
    const bytes = new Uint8Array([0, 5, 127, 255]);
    await original.images.add({ id: 'image-1', datasetId: meta.activeDatasetId, kind: 'room', mimeType: 'image/png', blob: new Blob([bytes], { type: 'image/png' }), size: bytes.length, createdAt: new Date().toISOString() });
    await original.accountSync.put({ id: 'state', revision: 3, digest: 'private-local-state', updatedAt: null });
    const snapshot = await readAccountSnapshot(original);
    expect(snapshot.tables.accountSync).toBeUndefined();
    const copy = database();
    await restoreAccountSnapshot(copy, snapshot, { revision: 3, digest: await snapshotDigest(snapshot), updatedAt: null });
    const image = await copy.images.get('image-1');
    expect(image!.blob.type).toBe('image/png');
    expect(new Uint8Array(await image!.blob.arrayBuffer())).toEqual(bytes);
    expect(await readAccountSnapshot(copy)).toEqual(snapshot);
  });

  it('rejects missing tables, duplicate IDs, invalid dataset ownership and broken encoded blobs before clearing existing data', async () => {
    const db = database();
    const good = await seed(db);
    const malformed: AccountSnapshot[] = [];
    const missing = structuredClone(good); delete missing.tables.goals; malformed.push(missing);
    const duplicate = structuredClone(good); duplicate.tables.meta.push(duplicate.tables.meta[0]); malformed.push(duplicate);
    const crossDataset = structuredClone(good); crossDataset.tables.rooms[0].datasetId = 'someone-else'; malformed.push(crossDataset);
    const brokenBlob = structuredClone(good); brokenBlob.tables.images.push({ id: 'broken', datasetId: good.tables.datasets[0].id, blob: { __lifeBlob: 'invalid!base64', type: 'image/png' } }); malformed.push(brokenBlob);
    for (const snapshot of malformed) {
      expect(() => validateAccountSnapshot(snapshot, db)).toThrow();
      await expect(restoreAccountSnapshot(db, snapshot)).rejects.toThrow();
      expect(await readAccountSnapshot(db)).toEqual(good);
    }
  });

  it('does not overwrite a local edit committed after a remote reconciliation check', async () => {
    const db = database();
    const good = await seed(db);
    const expectedDigest = await snapshotDigest(good);
    await db.chapters.update(good.tables.chapters[0].id as string, { title: 'Latest local edit' });
    expect(await restoreAccountSnapshot(db, good, { revision: 2, digest: expectedDigest, updatedAt: remote.updatedAt }, expectedDigest)).toBe(false);
    expect((await db.chapters.toArray())[0].title).toBe('Latest local edit');
    expect((await db.accountSync.get('state'))!.revision).toBe(1);
  });

  it('keeps local caches separate when switching account IDs', async () => {
    const first = selectAccountDatabase(`test-alice-${crypto.randomUUID()}`); opened.push(first);
    const alice = await ensureInitialized(first);
    const second = selectAccountDatabase(`test-bob-${crypto.randomUUID()}`); opened.push(second);
    const bob = await ensureInitialized(second);
    expect(first.name).not.toBe(second.name);
    expect(alice.activeDatasetId).not.toBe(bob.activeDatasetId);
    expect(await second.datasets.get(alice.activeDatasetId)).toBeUndefined();
    selectAccountDatabase(null);
  });

  it('initializes a new account and saves later committed changes with increasing revisions', async () => {
    const db = database();
    const { result } = sync(db);
    await result.start();
    expect(result.status).toBe('saved');
    expect(remote.revision).toBe(1);
    const chapter = (await db.chapters.toArray())[0];
    await db.chapters.update(chapter.id, { title: 'Changed title' });
    await result.flush();
    expect(remote.revision).toBe(2);
    expect(remote.snapshot!.tables.chapters[0].title).toBe('Changed title');
    expect((await db.accountSync.get('state'))!.revision).toBe(2);
  });

  it('retains and uploads edits made while an earlier upload is in flight', async () => {
    const db = database();
    await seed(db);
    const { result } = sync(db);
    await result.start();
    let release!: () => void;
    let received!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const firstPut = new Promise<void>(resolve => { received = resolve; });
    const normal = serve();
    let first = true;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT' && first) { first = false; received(); await pending; }
      return normal(input, init);
    });
    const chapter = (await db.chapters.toArray())[0];
    await db.chapters.update(chapter.id, { title: 'First edit' });
    const flushing = result.flush();
    await firstPut;
    await db.chapters.update(chapter.id, { title: 'Later edit' });
    release();
    await flushing;
    expect(puts).toHaveLength(2);
    expect(puts.map(value => value.baseRevision)).toEqual([1, 2]);
    expect(remote.snapshot!.tables.chapters[0].title).toBe('Later edit');
    expect(result.status).toBe('saved');
  });

  it('joins concurrent flushes without looping on failures and never marks failed writes saved', async () => {
    const db = database();
    await seed(db);
    const { result } = sync(db);
    await result.start();
    const previousState = await db.accountSync.get('state');
    await db.chapters.update((await db.chapters.toArray())[0].id, { title: 'Unsaved edit' });
    let attempts = 0;
    vi.stubGlobal('fetch', async () => { attempts++; await Promise.resolve(); throw new TypeError('Offline'); });
    await Promise.all([result.flush(), result.flush(), result.flush()]);
    expect(attempts).toBe(1);
    expect(result.status).toBe('offline');
    expect(await db.accountSync.get('state')).toEqual(previousState);
    expect((await db.chapters.toArray())[0].title).toBe('Unsaved edit');
  });

  it('detects remote divergence after an offline reload and preserves unsaved local changes', async () => {
    const db = database();
    const original = await seed(db);
    await db.chapters.update((await db.chapters.toArray())[0].id, { title: 'Offline local edit' });
    remote = { revision: 2, snapshot: structuredClone(original), updatedAt: '2026-10-11T01:00:00.000Z' };
    remote.snapshot!.tables.chapters[0].title = 'Other device edit';
    vi.stubGlobal('fetch', async () => { throw new TypeError('Offline'); });
    const { result } = sync(db);
    await result.start();
    expect(result.status).toBe('offline');
    vi.stubGlobal('fetch', serve());
    await result.flush();
    expect(result.status).toBe('conflict');
    expect(puts).toHaveLength(0);
    expect((await db.chapters.toArray())[0].title).toBe('Offline local edit');
    expect(remote.snapshot!.tables.chapters[0].title).toBe('Other device edit');
  });

  it('refreshes unchanged local data after reconnecting from an offline reload', async () => {
    const db = database();
    const original = await seed(db);
    remote = { revision: 2, snapshot: structuredClone(original), updatedAt: '2026-10-11T01:00:00.000Z' };
    remote.snapshot!.tables.chapters[0].title = 'New cloud title';
    vi.stubGlobal('fetch', async () => { throw new TypeError('Offline'); });
    const { result } = sync(db);
    await result.start();
    vi.stubGlobal('fetch', serve());
    await result.flush();
    expect(result.status).toBe('saved');
    expect((await db.chapters.toArray())[0].title).toBe('New cloud title');
    expect((await db.accountSync.get('state'))!.revision).toBe(2);
    expect(puts).toHaveLength(0);
  });

  it('requires an explicit conflict choice before replacing cloud or local data', async () => {
    const db = database();
    const original = await seed(db);
    await db.chapters.update((await db.chapters.toArray())[0].id, { title: 'Keep local' });
    remote = { revision: 2, snapshot: structuredClone(original), updatedAt: '2026-10-11T01:00:00.000Z' };
    remote.snapshot!.tables.chapters[0].title = 'Keep cloud';
    const { result } = sync(db);
    await result.start();
    expect(result.status).toBe('conflict');
    await result.flush();
    expect(puts).toHaveLength(0);
    await result.resolveConflict('local');
    expect(puts[0].baseRevision).toBe(2);
    expect(remote.snapshot!.tables.chapters[0].title).toBe('Keep local');
    expect(remote.revision).toBe(3);
    expect(result.status).toBe('saved');
  });

  it('rejects malformed save acknowledgements without advancing local sync state', async () => {
    const db = database();
    await seed(db);
    const { result } = sync(db);
    await result.start();
    await db.chapters.update((await db.chapters.toArray())[0].id, { title: 'Unsaved' });
    vi.stubGlobal('fetch', async () => Response.json({ revision: 'not-a-number', snapshot: {}, updatedAt: null }));
    await result.flush();
    expect(result.status).toBe('offline');
    expect((await db.accountSync.get('state'))!.revision).toBe(1);
  });
});
