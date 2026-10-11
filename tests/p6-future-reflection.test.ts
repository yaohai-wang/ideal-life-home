import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveFutureReflection } from '../src/domain/future';
import { LifeDB, ensureInitialized } from '../src/storage/db';

let database: LifeDB;

beforeEach(async () => { database = new LifeDB(`p6-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });

describe('P6 已保存作品的反思', () => {
  it('只更新当前章节作品，保留原图片与版本', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const now = new Date().toISOString();
    await database.futures.add({ id: 'future-1', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, snapshotId: 'snapshot-1', imageId: 'image-1', version: 2, style: '自然温暖', futureDegree: '适度未来', reflection: '', createdAt: now });
    await saveFutureReflection('future-1', '想要更温暖的家', database);
    expect(await database.futures.get('future-1')).toMatchObject({ imageId: 'image-1', version: 2, reflection: '想要更温暖的家' });
    expect((await database.meta.get('singleton'))?.revision).toBe(meta.revision + 1);
  });

  it('拒绝过长内容和非当前章节作品，不改动原记录', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await database.futures.add({ id: 'old-future', datasetId: meta.activeDatasetId, chapterId: 'old-chapter', snapshotId: 'snapshot-1', imageId: 'image-1', version: 1, style: '自然温暖', futureDegree: '适度未来', reflection: '原来的想法', createdAt: new Date().toISOString() });
    await expect(saveFutureReflection('old-future', '新想法', database)).rejects.toThrow('当前章节找不到');
    await expect(saveFutureReflection('old-future', '字'.repeat(3001), database)).rejects.toThrow('3000');
    expect((await database.futures.get('old-future'))?.reflection).toBe('原来的想法');
    expect((await database.meta.get('singleton'))?.revision).toBe(meta.revision);
  });
});
