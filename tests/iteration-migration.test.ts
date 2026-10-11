import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, expect, it } from 'vitest';
import { LifeDB } from '../src/storage/db';
let name = '';
afterEach(async () => { if (name) await Dexie.delete(name); });
it('v2 原位升级保留积分、图片及旧光线，生成照片和分区且清理正式手记原文', async () => {
  name = `legacy-v2-${crypto.randomUUID()}`;
  const legacy = new Dexie(name);
  legacy.version(2).stores({
    meta: 'id', datasets: 'id', chapters: 'id,datasetId,[datasetId+status]', profiles: 'id,datasetId,chapterId',
    goals: 'id,datasetId,chapterId,sourceId', tasks: 'id,datasetId,chapterId,goalId,sourceId',
    completions: 'id,datasetId,chapterId,&dedupeKey,taskId,sourceId', ledger: 'id,datasetId,chapterId,&operationId',
    wallets: 'id,datasetId', items: 'id,datasetId,chapterId,catalogId,state', rooms: 'id,datasetId,&chapterId',
    snapshots: 'id,datasetId,chapterId', images: 'id,datasetId,kind', futures: 'id,datasetId,chapterId,snapshotId',
    aiOperations: 'id,datasetId,chapterId,kind', drafts: 'id,datasetId,kind', transitions: 'id,datasetId,fromChapterId,toChapterId',
    pocketEntries: 'id,datasetId,&operationId,date', pocketGoals: 'id,datasetId',
  });
  const base = { datasetId: 'ds', chapterId: 'ch' }, now = new Date().toISOString();
  await legacy.table('datasets').add({ id: 'ds', createdAt: now, schemaVersion: 1 });
  await legacy.table('meta').add({ id: 'singleton', activeDatasetId: 'ds', currentChapterId: 'ch', revision: 5, onboardingDone: true });
  await legacy.table('chapters').add({ id: 'ch', datasetId: 'ds', title: '第一章', status: 'current', startedAt: now });
  await legacy.table('wallets').add({ id: 'ds', datasetId: 'ds', lifetimeGrowth: 30, spendable: 285, revision: 3 });
  await legacy.table('ledger').add({ id: 'starter', ...base, operationId: 'starter-op', type: 'starter', amount: 300, referenceId: 'ds', createdAt: now });
  await legacy.table('goals').add({ id: 'goal', ...base, title: '每天阅读', direction: '学习', importance: 3 });
  await legacy.table('tasks').add({ id: 'task', ...base, goalId: 'goal', title: '读完一章' });
  await legacy.table('completions').add({ id: 'completion', ...base, taskId: 'task', reward: 30, dedupeKey: 'ds:daily:reading:2026-10-11' });
  await legacy.table('items').add({ id: 'wall', ...base, catalogId: 'wall-wood', state: 'wall' });
  await legacy.table('rooms').add({ id: 'room', ...base, width: 12, height: 10, wallItemId: 'wall', windows: [{ id: 'disabled-window', side: 'north', offset: 4, width: 1.8, height: 1.3, sill: 1.1, floorLevel: 2, open: false }], environment: { season: 'winter', hour: 18 }, revision: 4, updatedAt: now });
  await legacy.table('images').add({ id: 'image', datasetId: 'ds', kind: 'room', blob: new Blob(['keep-original']), size: 13, mimeType: 'image/png', createdAt: now });
  await legacy.table('snapshots').add({ id: 'snapshot', ...base, roomRevision: 4, width: 12, height: 10, items: [], profile: null, imageId: 'image', createdAt: now });
  await legacy.table('futures').add({ id: 'future', ...base, snapshotId: 'snapshot', imageId: 'image' });
  await legacy.table('aiOperations').add({ id: 'daily', ...base, kind: 'daily', status: 'saved', inputSnapshot: { day: '2026-10-11', text: '不保留原始输入' }, result: { report: '不保留原始输入' } });
  legacy.close();
  const upgraded = new LifeDB(name);
  await upgraded.open();
  expect((await upgraded.wallets.get('ds'))?.spendable).toBe(285);
  expect(await upgraded.ledger.count()).toBe(1);
  expect((await upgraded.images.get('image'))?.blob.size).toBe(13);
  expect((await upgraded.rooms.get('room'))?.environment).toEqual({ season: 'winter', hour: 18, timeMode: 'manual' });
  expect((await upgraded.rooms.get('room'))?.windows).toEqual([]);
  expect((await upgraded.rooms.get('room'))?.inactiveFloors?.[0]).toMatchObject({ floorLevel: 2, windows: [{ id: 'disabled-window' }] });
  expect((await upgraded.rooms.get('room'))?.regions?.[0]).toMatchObject({ wallItemId: 'wall', wallCatalogId: 'wall-wood' });
  expect(await upgraded.roomPhotos.get('snapshot')).toMatchObject({ imageId: 'image', layoutSnapshotId: 'snapshot', floorLevel: 1 });
  expect(await upgraded.completions.get('completion')).toMatchObject({ description: '读完一章', revision: 0, status: 'active', goalSnapshot: { id: 'goal', title: '每天阅读' } });
  expect(await upgraded.aiOperations.get('daily')).toMatchObject({ inputSnapshot: { day: '2026-10-11' }, result: undefined });
  expect((await upgraded.datasets.get('ds'))?.schemaVersion).toBe(3);
  upgraded.close();
});
