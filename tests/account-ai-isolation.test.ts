import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LifeDB, db, ensureInitialized, selectAccountDatabase } from '../src/storage/db';
import { beginAiOperation } from '../src/domain/ai-operations';
import { recoverAiTask, startAiTask } from '../src/ai/task-coordinator';
import { analyzeRoomSnapshot } from '../src/domain/room-analysis';
import * as client from '../src/ai/client';

const databases: LifeDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  selectAccountDatabase(null);
  for (const database of databases.splice(0)) await database.delete();
});
async function selectNewAccount() {
  const database = selectAccountDatabase(`coordinator-account-${crypto.randomUUID()}`);
  databases.push(database);
  await ensureInitialized(database);
  return database;
}
async function createOperation(id: string, kind: 'daily' | 'future' = 'daily') {
  await beginAiOperation({ id, kind, inputSnapshot: { text: 'Private account input', day: '2026-10-11' } });
}
const response = (id: string, result: unknown, kind: 'daily' | 'future' = 'daily') => Response.json({ id, kind, status: 'completed', result });

describe('AI tasks cannot cross account boundaries', () => {
  it('keeps imported identical operation IDs independent and ignores a late result after switching accounts', async () => {
    const alice = await selectNewAccount();
    const id = crypto.randomUUID();
    await createOperation(id);
    const finish: ((value: Response) => void)[] = [];
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const aliceTask = startAiTask(id, '/api/daily/evaluate', { operationId: id });
    await vi.waitFor(() => expect(finish).toHaveLength(1));
    const bob = await selectNewAccount();
    await createOperation(id);
    const bobTask = startAiTask(id, '/api/daily/evaluate', { operationId: id });
    await vi.waitFor(() => expect(finish).toHaveLength(2));
    expect(fetcher).toHaveBeenCalledTimes(2);
    finish[0](response(id, [{ title: 'Alice private result' }]));
    await aliceTask;
    expect((await bob.aiOperations.get(id))?.status).toBe('running');
    expect((await bob.aiOperations.get(id))?.result).toBeUndefined();
    finish[1](response(id, [{ title: 'Bob private result' }]));
    await bobTask;
    expect((await bob.aiOperations.get(id))?.result).toEqual([{ title: 'Bob private result' }]);
    const original = new LifeDB(alice.name);
    databases.push(original);
    expect((await original.aiOperations.get(id))?.status).toBe('running');
    expect((await original.aiOperations.get(id))?.result).toBeUndefined();
    original.close();
  });

  it('does not change the new account operation when an old account request rejects late', async () => {
    await selectNewAccount();
    const id = crypto.randomUUID();
    await createOperation(id);
    let reject!: (cause: Error) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((_resolve, rejectRequest) => { reject = rejectRequest; }));
    const oldTask = startAiTask(id, '/api/daily/evaluate', { operationId: id });
    await vi.waitFor(() => expect(reject).toBeTypeOf('function'));
    await selectNewAccount();
    await createOperation(id);
    reject(new TypeError('Old account network failure'));
    await expect(oldTask).rejects.toThrow('Old account network failure');
    expect((await db.aiOperations.get(id))?.status).toBe('pending');
    expect((await db.aiOperations.get(id))?.error).toBeUndefined();
  });

  it('stops legacy room analysis before storing a response into a different account', async () => {
    await selectNewAccount();
    const meta = (await db.meta.get('singleton'))!;
    const id = crypto.randomUUID(), imageId = crypto.randomUUID();
    await db.images.add({ id: imageId, datasetId: meta.activeDatasetId, kind: 'room', mimeType: 'image/png', blob: new Blob(['image']), size: 5, createdAt: new Date().toISOString() });
    await db.snapshots.add({ id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, roomRevision: 0, width: 12, height: 10, items: [], profile: null, imageId, createdAt: new Date().toISOString() });
    vi.spyOn(client, 'blobToDataUrl').mockResolvedValue('data:image/png;base64,AAAA');
    let finish!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const oldAnalysis = analyzeRoomSnapshot(id);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await selectNewAccount();
    await beginAiOperation({ id, kind: 'room', inputSnapshot: { snapshotId: id } });
    finish(Response.json({ id, kind: 'room', status: 'completed', result: { summary: 'Private old account room', lifestyleSignals: [] } }));
    await expect(oldAnalysis).rejects.toThrow();
    expect((await db.aiOperations.get(id))?.status).toBe('pending');
    expect((await db.aiOperations.get(id))?.result).toBeUndefined();
  });

  it('never saves an old account recovered future image into a newly selected account', async () => {
    await selectNewAccount();
    const id = crypto.randomUUID();
    await createOperation(id, 'future');
    await db.aiOperations.update(id, { status: 'unknown' });
    let finish!: (value: Response) => void;
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const recovery = recoverAiTask(id);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await selectNewAccount();
    await createOperation(id, 'future');
    finish(response(id, { base64: 'AAAA', mimeType: 'image/png' }, 'future'));
    await recovery;
    expect(fetcher.mock.calls[0][0]).toBe(`/api/operations/${id}`);
    expect((await db.aiOperations.get(id))?.status).toBe('pending');
    expect((await db.aiOperations.get(id))?.result).toBeUndefined();
    expect(await db.images.count()).toBe(0);
    expect(await db.futures.count()).toBe(0);
  });
});
