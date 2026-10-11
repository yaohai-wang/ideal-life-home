import 'fake-indexeddb/auto';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { beginAiOperation, updateAiOperation } from '../src/domain/ai-operations';
import { saveFutureResult } from '../src/domain/future';
import { LifeDB, ensureInitialized } from '../src/storage/db';

let database: LifeDB;
const png = () => new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), new Uint8Array(2000)], { type: 'image/png' });
beforeEach(async () => { database = new LifeDB(`p6-save-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });

describe('P6 生成结果保存', () => {
  it('图片、作品、版本和操作状态原子保存，重复保存只保留一个版本', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await database.snapshots.add({ id: 'snapshot-1', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, roomRevision: 0, width: 12, height: 10, items: [], profile: null, imageId: 'room-image', createdAt: new Date().toISOString() });
    await beginAiOperation({ id: 'future-op-1', kind: 'future', inputSnapshot: { snapshotId: 'snapshot-1', style: '自然温暖', futureDegree: '适度未来' } }, database);
    await updateAiOperation('future-op-1', 'received', { result: { base64: 'temporary' } }, database);
    const first = await saveFutureResult({ operationId: 'future-op-1', snapshotId: 'snapshot-1', image: png(), responseId: 'resp-1' }, database);
    const second = await saveFutureResult({ operationId: 'future-op-1', snapshotId: 'snapshot-1', image: png(), responseId: 'resp-1' }, database);
    expect(first).toMatchObject({ alreadySaved: false, future: { version: 1, style: '自然温暖', snapshotId: 'snapshot-1' } });
    expect(second).toMatchObject({ alreadySaved: true, future: { id: 'future-op-1' } });
    expect(await database.futures.count()).toBe(1);
    expect(await database.images.count()).toBe(1);
    expect(await database.aiOperations.get('future-op-1')).toMatchObject({ status: 'saved', result: undefined, providerResponseId: 'resp-1' });
  });
  it('无效图片和旧章节结果都不能写入', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await database.snapshots.add({ id: 'snapshot-2', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, roomRevision: 0, width: 12, height: 10, items: [], profile: null, imageId: 'room-image', createdAt: new Date().toISOString() });
    await beginAiOperation({ id: 'future-op-2', kind: 'future', inputSnapshot: { snapshotId: 'snapshot-2', style: '明亮极简', futureDegree: '贴近现实' } }, database);
    await updateAiOperation('future-op-2', 'received', { result: { base64: 'temporary' } }, database);
    await expect(saveFutureResult({ operationId: 'future-op-2', snapshotId: 'snapshot-2', image: new Blob([new Uint8Array(2000)], { type: 'image/png' }) }, database)).rejects.toThrow('PNG');
    await database.meta.update('singleton', { currentChapterId: 'different-chapter' });
    await expect(saveFutureResult({ operationId: 'future-op-2', snapshotId: 'snapshot-2', image: png() }, database)).rejects.toThrow('当前章节');
    expect(await database.futures.count()).toBe(0);
    expect(await database.images.count()).toBe(0);
  });
  it('新布局产生第二版本，旧图和旧快照保留', async () => {
    const meta = (await database.meta.get('singleton'))!;
    for (const [index, style] of ['自然温暖', '明亮极简'].entries()) {
      const snapshotId = `snapshot-version-${index + 1}`;
      await database.snapshots.add({ id: snapshotId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, roomRevision: index, width: 12, height: 10, items: [], profile: null, imageId: `room-${index}`, createdAt: new Date().toISOString() });
      const operationId = `future-version-${index + 1}`;
      await beginAiOperation({ id: operationId, kind: 'future', inputSnapshot: { snapshotId, style, futureDegree: '适度未来' } }, database);
      await updateAiOperation(operationId, 'received', { result: { base64: 'temporary' } }, database);
      await saveFutureResult({ operationId, snapshotId, image: png() }, database);
    }
    const versions = (await database.futures.toArray()).sort((a, b) => a.version - b.version);
    expect(versions.map(({ version, snapshotId, style }) => ({ version, snapshotId, style }))).toEqual([
      { version: 1, snapshotId: 'snapshot-version-1', style: '自然温暖' },
      { version: 2, snapshotId: 'snapshot-version-2', style: '明亮极简' },
    ]);
    expect(new Set(versions.map((row) => row.imageId)).size).toBe(2);
    expect(await database.snapshots.count()).toBe(2);
  });
  it('图片写入失败时作品和操作状态整体回滚，收到的图片仍可重存', async () => {
    const meta = (await database.meta.get('singleton'))!;
    await database.snapshots.add({ id: 'snapshot-failure', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, roomRevision: 0, width: 12, height: 10, items: [], profile: null, imageId: 'room-image', createdAt: new Date().toISOString() });
    await beginAiOperation({ id: 'future-failure', kind: 'future', inputSnapshot: { snapshotId: 'snapshot-failure', style: '自然温暖', futureDegree: '适度未来' } }, database);
    await updateAiOperation('future-failure', 'received', { result: { base64: 'still-here' } }, database);
    const fail = () => { throw new Error('模拟磁盘写入失败'); };
    database.images.hook('creating', fail);
    await expect(saveFutureResult({ operationId: 'future-failure', snapshotId: 'snapshot-failure', image: png() }, database)).rejects.toThrow('模拟磁盘写入失败');
    database.images.hook('creating').unsubscribe(fail);
    expect(await database.futures.count()).toBe(0);
    expect(await database.images.count()).toBe(0);
    expect(await database.aiOperations.get('future-failure')).toMatchObject({ status: 'received', result: { base64: 'still-here' } });
  });
});
