import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LifeDB, ensureInitialized } from '../src/storage/db';
import { captureRoomPhoto, saveRoomPhoto, discardPhotoDraft, photoDraftId } from '../src/domain/photos';
import { beginAiOperation, updateAiOperation } from '../src/domain/ai-operations';
import { saveFutureResult, saveFutureReflection } from '../src/domain/future';
import { exportBackup, restoreBackup, validateBackupData, type BackupPreview } from '../src/domain/backup';
import { saveDraft } from '../src/domain/drafts';

let database: LifeDB;
const png = () => new Blob([new Uint8Array([137,80,78,71,13,10,26,10]), new Uint8Array(2000)], { type: 'image/png' });
beforeEach(async () => { database = new LifeDB(`iteration-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });
async function photo() {
  const meta = (await database.meta.get('singleton'))!;
  const room = (await database.rooms.where('chapterId').equals(meta.currentChapterId).first())!;
  return captureRoomPhoto({ chapterId: meta.currentChapterId, expectedRevision: room.revision, capture: async () => png(), camera: { position: [10, 12, 8], target: [0, 0, 0] }, floorLevel: 1 }, database);
}
async function backupPreview(): Promise<BackupPreview> {
  const result = await exportBackup(database);
  const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
  const data = JSON.parse(await zip.file('data.json')!.async('string'));
  const imageBlobs = new Map<string, Blob>();
  for (const image of result.manifest.images) imageBlobs.set(image.id, new Blob([await zip.file(image.path)!.async('arraybuffer')], { type: image.mimeType }));
  return { data, manifest: result.manifest, imageBlobs };
}

describe('改版照片与未来作品的数据边界', () => {
  it('同一布局多次快门保存多张照片；同次保存重试只保留一张', async () => {
    const firstDraft = await photo();
    const first = await saveRoomPhoto({ draft: firstDraft, name: '晨光' }, database);
    const retry = await saveRoomPhoto({ draft: firstDraft, name: '晨光' }, database);
    const second = await saveRoomPhoto({ draft: await photo(), name: '窗边' }, database);
    expect(retry.alreadySaved).toBe(true);
    expect(first.photo.id).not.toBe(second.photo.id);
    expect(first.photo.layoutSnapshotId).toBe(second.photo.layoutSnapshotId);
    expect(await database.roomPhotos.count()).toBe(2);
    expect(await database.layoutSnapshots.count()).toBe(1);
    expect(await database.images.count()).toBe(2);
  });
  it('预览后修改房间不改变已冻结照片；写入失败保留照片草稿供重试', async () => {
    const draft = await photo();
    const room = (await database.rooms.where('chapterId').equals(draft.chapterId).first())!;
    await database.rooms.update(room.id, { width: 14, revision: 1 });
    const fail = () => { throw new Error('disk full'); };
    database.roomPhotos.hook('creating', fail);
    await expect(saveRoomPhoto({ draft, name: '旧布局的照片' }, database)).rejects.toThrow('disk full');
    database.roomPhotos.hook('creating').unsubscribe(fail);
    expect(await database.layoutSnapshots.count()).toBe(0);
    expect(await database.drafts.get(photoDraftId(draft.datasetId, draft.chapterId))).toBeDefined();
    const saved = await saveRoomPhoto({ draft, name: '旧布局的照片' }, database);
    expect((await database.layoutSnapshots.get(saved.photo.layoutSnapshotId))?.width).toBe(12);
    expect(saved.photo.camera?.position).toEqual([10,12,8]);
  });
  it('快门渲染中结构发生变化时不生成内容错配的照片', async () => {
    const meta = (await database.meta.get('singleton'))!;
    const room = (await database.rooms.where('chapterId').equals(meta.currentChapterId).first())!;
    await expect(captureRoomPhoto({ chapterId: room.chapterId, expectedRevision: 0, capture: async () => { await database.rooms.update(room.id, { revision: 1 }); return png(); } }, database)).rejects.toThrow('拍摄时房间发生了变化');
    expect(await database.images.count()).toBe(0);
  });
  it('较早快门慢返回或旧预览取消，都不会覆盖另一窗口的新照片草稿', async () => {
    const meta = (await database.meta.get('singleton'))!;
    let release!: (image: Blob) => void;
    let began!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    const slow = captureRoomPhoto({ chapterId: meta.currentChapterId, expectedRevision: 0, capture: () => { began(); return new Promise<Blob>(resolve => { release = resolve; }); } }, database);
    const rejected = expect(slow).rejects.toThrow('另一张照片');
    await started;
    const newer = await photo();
    release(png());
    await rejected;
    await expect(discardPhotoDraft(meta.activeDatasetId, meta.currentChapterId, database, 'old-capture')).rejects.toThrow('旧操作没有删除新照片');
    expect((await database.drafts.get(photoDraftId(meta.activeDatasetId, meta.currentChapterId)))?.data).toMatchObject({ captureId: newer.captureId });
    expect(await database.images.count()).toBe(1);
  });
  it('旧章照片可生成当前章作品，保存当前愿景且不污染来源照片', async () => {
    const draft = await photo();
    const { photo: source } = await saveRoomPhoto({ draft, name: '以前的家' }, database);
    const newChapter = 'new-chapter';
    await database.chapters.update(source.chapterId, { status: 'archived' });
    await database.chapters.add({ id: newChapter, datasetId: source.datasetId, title: '第二章', status: 'current', startedAt: new Date().toISOString() });
    await database.meta.update('singleton', { currentChapterId: newChapter });
    const profile = { id: 'new-profile', datasetId: source.datasetId, chapterId: newChapter, description: '现在向往的生活', directions: ['健康'], background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', updatedAt: new Date().toISOString() };
    await beginAiOperation({ id: 'future-cross-chapter', kind: 'future', inputSnapshot: { snapshotId: source.layoutSnapshotId, sourcePhotoId: source.id, currentProfile: profile, style: '自然温暖', futureDegree: '适度未来' } }, database);
    await updateAiOperation('future-cross-chapter', 'received', {}, database);
    const result = await saveFutureResult({ operationId: 'future-cross-chapter', snapshotId: source.layoutSnapshotId, image: png() }, database);
    expect(result.future.chapterId).toBe(newChapter);
    expect(result.future.profileSnapshot?.description).toBe('现在向往的生活');
    expect((await database.roomPhotos.get(source.id))?.chapterId).toBe(source.chapterId);
    const oldDraft = await saveDraft({ kind: 'future-reflection', datasetId: source.datasetId, chapterId: newChapter, scopeId: result.future.id, data: { text: '旧稿' } }, database);
    const newDraft = await saveDraft({ kind: 'future-reflection', datasetId: source.datasetId, chapterId: newChapter, scopeId: result.future.id, data: { text: '新稿' } }, database);
    await saveFutureReflection(result.future.id, '旧稿', database, oldDraft);
    expect((await database.drafts.get(newDraft.id))?.data).toEqual({ text: '新稿' });
  });
});

describe('改版 v2 备份与恢复', () => {
  it('照片、分区、收藏、草稿及待确认结果全部恢复，重映射所有作用域且保留原请求恢复身份', async () => {
    const { photo: saved } = await saveRoomPhoto({ draft: await photo(), name: '我的角落' }, database);
    const datasetId = saved.datasetId, chapterId = saved.chapterId;
    await saveDraft({ kind: 'journal', datasetId, chapterId, scopeId: `${chapterId}:2026-10-11`, data: { text: `原文保留 ${datasetId}`, chapterId, view: 'input' } }, database);
    await database.favorites.add({ id: 'fav', datasetId, exampleId: 'reading-corner', createdAt: new Date().toISOString() });
    await database.preferences.add({ id: datasetId, datasetId, quality: 'standard', reducedMotion: true, updatedAt: new Date().toISOString() });
    await beginAiOperation({ id: 'received-op', kind: 'life', inputSnapshot: { chapterId, apiKey: 'do-not-export' } }, database);
    await updateAiOperation('received-op', 'received', { result: { text: '待确认想法', chapterId } }, database);
    await beginAiOperation({ id: 'running-op', kind: 'future', inputSnapshot: { sourcePhotoId: saved.id, snapshotId: saved.layoutSnapshotId } }, database);
    await updateAiOperation('running-op', 'running', {}, database);
    const preview = await backupPreview();
    expect(preview.manifest.version).toBe(2);
    expect(JSON.stringify(preview.data)).not.toContain('do-not-export');
    const revision = (await database.meta.get('singleton'))!.revision;
    await restoreBackup(preview, revision, database);
    const meta = (await database.meta.get('singleton'))!;
    expect(meta.activeDatasetId).not.toBe(datasetId);
    expect(await database.datasets.count()).toBe(1);
    expect(await database.roomPhotos.count()).toBe(1);
    const restoredPhoto = (await database.roomPhotos.toArray())[0];
    expect(restoredPhoto.id).not.toBe(saved.id);
    expect(await database.layoutSnapshots.get(restoredPhoto.layoutSnapshotId)).toBeDefined();
    const restoredDraft = await database.drafts.get(`journal:${meta.activeDatasetId}:${meta.currentChapterId}:2026-10-11`);
    expect(restoredDraft?.data).toMatchObject({ chapterId: meta.currentChapterId, text: `原文保留 ${datasetId}` });
    const operations = await database.aiOperations.toArray();
    expect(operations.find(operation => operation.recoveryId === 'received-op')).toMatchObject({ status: 'received', result: { text: '待确认想法', chapterId: meta.currentChapterId } });
    expect(operations.find(operation => operation.recoveryId === 'running-op')).toMatchObject({ status: 'unknown', inputSnapshot: { sourcePhotoId: restoredPhoto.id } });
    expect((await database.preferences.get(meta.activeDatasetId))?.quality).toBe('standard');
    const secondBackup = await backupPreview();
    expect(() => validateBackupData(secondBackup.data, secondBackup.manifest.images)).not.toThrow();
  });
  it('暂存失败不替换旧数据集、不遗留半恢复的数据', async () => {
    const preview = await backupPreview(), before = (await database.meta.get('singleton'))!;
    await expect(restoreBackup(preview, before.revision, database, { onStagedTable: name => { if (name === 'rooms') throw new Error('staging failed'); } })).rejects.toThrow('staging failed');
    expect(await database.meta.get('singleton')).toEqual(before);
    expect(await database.datasets.count()).toBe(1);
    expect(await database.chapters.count()).toBe(1);
  });
  it('旧版没有新表的备份恢复成照片与布局，积分不重新发放', async () => {
    await saveRoomPhoto({ draft: await photo(), name: '旧照片' }, database);
    const preview = await backupPreview();
    preview.manifest.version = 1;
    for (const name of ['layoutSnapshots', 'roomPhotos', 'aiOperations', 'journalCorrections', 'favorites', 'preferences'] as const) delete preview.data[name];
    const revision = (await database.meta.get('singleton'))!.revision;
    await restoreBackup(preview, revision, database);
    expect(await database.roomPhotos.count()).toBe(1);
    expect(await database.layoutSnapshots.count()).toBe(1);
    expect((await database.wallets.toArray())[0].spendable).toBe(0);
    expect(await database.ledger.count()).toBe(0);
  });
});
