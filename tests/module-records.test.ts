import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LifeDB, ensureInitialized } from '../src/storage/db';
import { addPocketEntry, updatePocketEntry, summarizePocket } from '../src/domain/pocket-wallet';
import { toggleFavorite, saveInspirationDraft } from '../src/domain/inspiration';
import { savePreferences } from '../src/domain/preferences';
import { readDraft } from '../src/domain/drafts';
import { startNewChapter } from '../src/domain/chapters';
import { captureRoomPhoto, saveRoomPhoto } from '../src/domain/photos';

let database: LifeDB;
beforeEach(async () => { database = new LifeDB(`module-records-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });

describe('short module persistence', () => {
  it('edits real-money records in place without changing game points; rejects a stale second edit', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const first = await addPocketEntry({ database, datasetId: meta.activeDatasetId, type: 'expense', amount: '12.30', category: '餐饮', note: '午饭', date: '2026-10-11', operationId: 'meal-1' });
    const request = { database, datasetId: meta.activeDatasetId, entryId: first.entry.id, expectedUpdatedAt: first.entry.createdAt, type: 'expense' as const, amount: '15.70', category: '餐饮', note: '午饭与茶', date: '2026-10-11' };
    const edited = await updatePocketEntry(request);
    expect(edited.id).toBe(first.entry.id);
    expect(edited.operationId).toBe('meal-1');
    expect(edited.amountCents).toBe(1570);
    expect(summarizePocket(await database.pocketEntries.toArray()).balance).toBe(-1570);
    expect(await database.wallets.get(meta.activeDatasetId)).toMatchObject({ lifetimeGrowth: 0, spendable: 0 });
    await expect(updatePocketEntry({ ...request, amount: '99' })).rejects.toThrow('已在别处修改');
    expect(await database.pocketEntries.count()).toBe(1);
  });
  it('rejects invalid money without mutating the existing record', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const { entry } = await addPocketEntry({ database, datasetId: meta.activeDatasetId, type: 'income', amount: '50', category: '礼物', note: '', date: '2026-10-11', operationId: 'gift-1' });
    await expect(updatePocketEntry({ database, datasetId: meta.activeDatasetId, entryId: entry.id, expectedUpdatedAt: entry.createdAt, type: 'income', amount: '1.999', category: '礼物', note: '', date: entry.date })).rejects.toThrow('两位小数');
    expect((await database.pocketEntries.get(entry.id))?.amountCents).toBe(5000);
  });
  it('favorites are dataset scoped and toggle without duplicates', async () => {
    const meta = (await database.meta.get('singleton'))!;
    expect(await toggleFavorite(meta.activeDatasetId, 'health', database)).toBe(true);
    expect(await database.favorites.count()).toBe(1);
    await expect(toggleFavorite('another-dataset', 'health', database)).rejects.toThrow('记录已切换');
    expect(await toggleFavorite(meta.activeDatasetId, 'health', database)).toBe(false);
    expect(await database.favorites.count()).toBe(0);
  });
  it('inspiration accumulates only in a draft and leaves the saved vision untouched', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const input = { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, exampleId: 'learning', text: '留一个阅读角落' };
    await saveInspirationDraft(input, database);
    await saveInspirationDraft(input, database);
    await saveInspirationDraft({ ...input, exampleId: 'health', text: '窗边留出伸展空间' }, database);
    const draft = await readDraft<{ text: string }>('inspiration', meta.activeDatasetId, meta.currentChapterId, database);
    expect(draft?.data.text).toBe('留一个阅读角落\n\n窗边留出伸展空间');
    expect(await database.profiles.count()).toBe(0);
    expect(await database.goals.count()).toBe(0);
  });
  it('preferences preserve unrelated fields and support system motion default', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await savePreferences(meta.activeDatasetId, { quality: 'high', reducedMotion: true }, database);
    await savePreferences(meta.activeDatasetId, { reducedMotion: undefined }, database);
    expect(await database.preferences.get(meta.activeDatasetId)).toMatchObject({ quality: 'high', reducedMotion: undefined });
  });
  it('chapter archive includes a photo and layout snapshot and removes only the submitted chapter draft', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await database.drafts.add({ id: 'chapter-draft', datasetId: meta.activeDatasetId, kind: 'chapter', data: {}, updatedAt: new Date().toISOString() });
    const result = await startNewChapter({ database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 0, operationId: 'next-chapter', selectedItemIds: [], selectedGoalIds: [], title: '新的生活', directions: [], description: '', roomImage: new Blob([new Uint8Array(300)], { type: 'image/png' }), draftId: 'chapter-draft' });
    const photo = (await database.roomPhotos.toArray())[0];
    expect(photo.chapterId).toBe(meta.currentChapterId);
    expect(photo.captureId).toBe('chapter:next-chapter');
    expect(await database.layoutSnapshots.get(photo.layoutSnapshotId)).toBeDefined();
    expect(await database.images.get(photo.imageId)).toBeDefined();
    expect(await database.drafts.get('chapter-draft')).toBeUndefined();
    expect((await database.meta.get('singleton'))?.currentChapterId).toBe(result.chapterId);
  });
  it('a new chapter abandons unfinished AI requests and preserves clean architectural topology', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const room = (await database.rooms.where('chapterId').equals(meta.currentChapterId).first())!;
    await database.rooms.update(room.id, { regions: [{ id: 'living', floorLevel: 1, cells: ['0,0'], wallItemId: 'old-paint', wallCatalogId: 'old-paint' }], inactiveFloors: [{ floorLevel: 2, walls: [], windows: [], regions: [{ id: 'upper', floorLevel: 2, cells: ['1,1'], floorItemId: 'old-floor' }] }] });
    for (const [index, status] of (['pending', 'running', 'unknown', 'received', 'failed', 'saved'] as const).entries()) await database.aiOperations.add({ id: `request-${index}`, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, kind: 'daily', status, inputSnapshot: { day: '2026-10-11', text: 'private source' }, result: { text: 'late result' }, createdAt: meta.updatedAt, updatedAt: meta.updatedAt });
    const result = await startNewChapter({ database, fromChapterId: meta.currentChapterId, expectedRoomRevision: room.revision, operationId: 'clean-chapter', reviewedAiOperations: (await database.aiOperations.toArray()).filter(operation => operation.status !== 'saved').map(({ id, status, updatedAt }) => ({ id, status, updatedAt })), selectedItemIds: [], selectedGoalIds: [], title: '下一章', directions: [], description: '', roomImage: new Blob([new Uint8Array(300)], { type: 'image/png' }) });
    const next = (await database.rooms.where('chapterId').equals(result.chapterId).first())!;
    expect(next.regions).toEqual([{ id: 'living', floorLevel: 1, cells: ['0,0'] }]);
    expect(next.inactiveFloors?.[0].regions).toEqual([{ id: 'upper', floorLevel: 2, cells: ['1,1'] }]);
    for (let index = 0; index < 5; index++) expect(await database.aiOperations.get(`request-${index}`)).toMatchObject({ status: 'abandoned', result: undefined, inputSnapshot: { day: '2026-10-11' } });
    expect((await database.aiOperations.get('request-5'))?.status).toBe('saved');
    expect((await database.layoutSnapshots.toArray())[0].regions?.[0].wallItemId).toBe('old-paint');
  });
  it('chapter archive reuses the layout but saves the fresh image, current vision and shutter metadata', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const room = (await database.rooms.where('chapterId').equals(meta.currentChapterId).first())!;
    await database.rooms.update(room.id, { floors: 2 });
    const oldImage = new Blob([new Uint8Array(300).fill(1)], { type: 'image/png' });
    const first = await captureRoomPhoto({ chapterId: room.chapterId, expectedRevision: room.revision, capture: async () => oldImage, floorLevel: 1, resolvedEnvironment: { season: 'spring', hour: 8 } }, database);
    const { photo: oldPhoto } = await saveRoomPhoto({ draft: first, name: '原来的角度' }, database);
    await database.profiles.add({ id: 'current-vision', datasetId: meta.activeDatasetId, chapterId: room.chapterId, directions: ['学习'], description: '', background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', idealSummary: '新的已确认愿景', updatedAt: meta.updatedAt });
    const image = new Blob([new Uint8Array(350).fill(2)], { type: 'image/png' });
    const captureMetadata = { floorLevel: 2, camera: { position: [1, 6, 8], target: [1, 3, 2], mode: 'room', fov: 35, aspect: 16 / 9, quaternion: [0, 0, 0, 1] }, resolvedEnvironment: { season: 'autumn', hour: 19 } };
    const request = { database, fromChapterId: room.chapterId, expectedRoomRevision: room.revision, operationId: 'fresh-archive', selectedItemIds: [], selectedGoalIds: [], title: '新篇章', directions: [], description: '', roomImage: image, captureMetadata };
    await startNewChapter(request);
    await startNewChapter(request);
    const photo = (await database.roomPhotos.where('captureId').equals('chapter:fresh-archive').first())!;
    expect(photo).toMatchObject({ layoutSnapshotId: oldPhoto.layoutSnapshotId, ...captureMetadata, profile: { idealSummary: '新的已确认愿景' } });
    expect(photo.imageId).not.toBe(oldPhoto.imageId);
    const savedImage = (await database.images.get(photo.imageId))!;
    expect(await savedImage.blob.arrayBuffer()).toEqual(await image.arrayBuffer());
    expect((await database.chapters.get(room.chapterId))?.coverImageId).toBe(photo.imageId);
    expect((await database.snapshots.get(oldPhoto.layoutSnapshotId))?.imageId).toBe(oldPhoto.imageId);
    expect((await database.roomPhotos.get(oldPhoto.id))?.profile).toBeNull();
    expect(await database.layoutSnapshots.count()).toBe(1);
    expect(await database.roomPhotos.count()).toBe(2);
    expect(await database.images.count()).toBe(2);
  });
  it('keeps the old chapter and draft when a new AI task appears after review', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await database.drafts.add({ id: 'pending-chapter-draft', datasetId: meta.activeDatasetId, kind: 'chapter', data: { title: '下一章' }, updatedAt: meta.updatedAt });
    const reviewedAiOperations: [] = [];
    await database.aiOperations.add({ id: 'late-task', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, kind: 'daily', status: 'running', inputSnapshot: { day: '2026-10-11', text: '未确认输入' }, createdAt: meta.updatedAt, updatedAt: meta.updatedAt });
    await expect(startNewChapter({ database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 0, operationId: 'late-review', reviewedAiOperations, selectedItemIds: [], selectedGoalIds: [], title: '下一章', directions: [], description: '', roomImage: new Blob([new Uint8Array(300)], { type: 'image/png' }), draftId: 'pending-chapter-draft' })).rejects.toThrow('重新核对确认页');
    expect((await database.meta.get('singleton'))?.currentChapterId).toBe(meta.currentChapterId);
    expect((await database.aiOperations.get('late-task'))?.status).toBe('running');
    expect(await database.drafts.get('pending-chapter-draft')).toBeDefined();
    expect(await database.chapters.count()).toBe(1);
    expect(await database.roomPhotos.count()).toBe(0);
  });
  it('requires another review when an already listed AI task receives a result', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const updatedAt = new Date(Date.parse(meta.updatedAt) + 1000).toISOString();
    const operation = { id: 'reviewed-task', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, kind: 'daily' as const, status: 'running' as const, inputSnapshot: { day: '2026-10-11' }, createdAt: meta.updatedAt, updatedAt: meta.updatedAt };
    await database.aiOperations.add(operation);
    const reviewedAiOperations = [{ id: operation.id, status: operation.status, updatedAt: operation.updatedAt }];
    await database.aiOperations.update(operation.id, { status: 'received', updatedAt, result: { candidates: [] } });
    await expect(startNewChapter({ database, fromChapterId: meta.currentChapterId, expectedRoomRevision: 0, operationId: 'changed-review', reviewedAiOperations, selectedItemIds: [], selectedGoalIds: [], title: '下一章', directions: [], description: '', roomImage: new Blob([new Uint8Array(300)], { type: 'image/png' }) })).rejects.toThrow('重新核对确认页');
    expect((await database.meta.get('singleton'))?.currentChapterId).toBe(meta.currentChapterId);
    expect(await database.aiOperations.get(operation.id)).toMatchObject({ status: 'received', result: { candidates: [] } });
    expect(await database.chapters.count()).toBe(1);
    expect(await database.transitions.count()).toBe(0);
  });
});
