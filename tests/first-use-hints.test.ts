import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LifeDB, ensureInitialized } from '../src/storage/db';
import { hintNames, migrateFirstUseHints, updateFirstUseHints } from '../src/hooks/useFirstUseHints';
import { savePreferences } from '../src/domain/preferences';
import { exportBackup, inspectBackup, restoreBackup } from '../src/domain/backup';

let database: LifeDB, datasetId: string;
beforeEach(async () => { database = new LifeDB(`hints-${crypto.randomUUID()}`); datasetId = (await ensureInitialized(database)).activeDatasetId; });
afterEach(async () => { vi.restoreAllMocks(); await database.delete(); });
function storageFor(values: Record<string, string>): Storage {
  const valuesMap = new Map(Object.entries(values));
  return { get length() { return valuesMap.size; }, key: index => [...valuesMap.keys()][index] ?? null, getItem: key => valuesMap.get(key) ?? null, setItem: (key, value) => { valuesMap.set(key, value); }, removeItem: key => { valuesMap.delete(key); }, clear: () => valuesMap.clear() };
}
const keyFor = (id: string) => `ideal-life:seen-hints:${id}`;

describe('数据集首次提示偏好', () => {
  it('迁移已读标记，保留其它偏好和积分，仅在成功写入后删除旧键', async () => {
    const key = keyFor(datasetId), storage = storageFor({ [key]: JSON.stringify({ points: true, prices: true, models: false, arbitrary: true }), [keyFor('another')]: '{"points":true}' });
    await savePreferences(datasetId, { quality: 'high', reducedMotion: true }, database);
    const wallet = await database.wallets.get(datasetId);
    await migrateFirstUseHints(datasetId, database, storage);
    expect(await database.preferences.get(datasetId)).toMatchObject({ quality: 'high', reducedMotion: true, hints: { enabled: true, points: true, prices: true, models: false } });
    expect((await database.preferences.get(datasetId))?.hints).not.toHaveProperty('arbitrary');
    expect(storage.getItem(key)).toBeNull(); expect(storage.getItem(keyFor('another'))).toBe('{"points":true}');
    expect(await database.wallets.get(datasetId)).toEqual(wallet);
  });
  it('明确重置或关闭的持久偏好优先，旧浏览器标记不能覆盖恢复结果', async () => {
    await updateFirstUseHints(datasetId, { enabled: false, points: false, prices: false, models: false }, database);
    await migrateFirstUseHints(datasetId, database, storageFor({ [keyFor(datasetId)]: '{"points":true,"prices":true,"models":true}' }));
    expect((await database.preferences.get(datasetId))?.hints).toEqual({ enabled: false, points: false, prices: false, models: false });
  });
  it('不同模块并发关闭提示不相互覆盖，重置后保留画面设置', async () => {
    await savePreferences(datasetId, { quality: 'standard' }, database);
    await Promise.all([updateFirstUseHints(datasetId, { points: true }, database), updateFirstUseHints(datasetId, { prices: true }, database)]);
    expect((await database.preferences.get(datasetId))?.hints).toMatchObject({ points: true, prices: true });
    await updateFirstUseHints(datasetId, { enabled: true, ...Object.fromEntries(hintNames.map(name => [name, false])) }, database);
    expect(await database.preferences.get(datasetId)).toMatchObject({ quality: 'standard', hints: { enabled: true, points: false, prices: false, models: false } });
  });
  it('备份恢复将提示归到新数据集，保持开关与已读状态', async () => {
    await updateFirstUseHints(datasetId, { enabled: false, points: true, prices: true, models: false }, database);
    const { blob } = await exportBackup(database), inspected = await inspectBackup(blob);
    await restoreBackup(inspected, (await database.meta.get('singleton'))!.revision, database);
    const restoredId = (await database.meta.get('singleton'))!.activeDatasetId;
    expect(restoredId).not.toBe(datasetId);
    expect(await database.preferences.get(restoredId)).toMatchObject({ id: restoredId, datasetId: restoredId, hints: { enabled: false, points: true, prices: true, models: false } });
    expect(await database.preferences.get(datasetId)).toBeUndefined();
  });
  it('数据集切换或写入失败时保留旧键，不把标记迁入新记录', async () => {
    const storage = storageFor({ [keyFor(datasetId)]: '{"points":true}' });
    const put = vi.spyOn(database.preferences, 'put').mockRejectedValueOnce(new Error('存储写入失败'));
    await expect(migrateFirstUseHints(datasetId, database, storage)).rejects.toThrow('存储写入失败');
    expect(storage.getItem(keyFor(datasetId))).toBe('{"points":true}'); expect(await database.preferences.count()).toBe(0);
    put.mockRestore();
    await database.meta.update('singleton', { activeDatasetId: 'new-dataset' });
    await expect(migrateFirstUseHints(datasetId, database, storage)).rejects.toThrow('记录已切换');
    expect(storage.getItem(keyFor(datasetId))).toBe('{"points":true}'); expect(await database.preferences.count()).toBe(0);
  });
});
