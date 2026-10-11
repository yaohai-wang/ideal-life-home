import { test, expect } from './fixtures';
import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

test('P9 完整 ZIP 包含真实图片；修改记录后恢复可核对积分、物品、快照和图片', async ({ page }) => {
  await page.goto('/#/space');
  await page.getByRole('heading', { name: '我的空间' }).waitFor();
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { completeTask, purchaseItem, saveRoomLayout } = await import(new URL('/src/domain/actions.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const now = new Date().toISOString();
    const goalId = crypto.randomUUID(); const taskId = crypto.randomUUID();
    await db.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '健康生活', direction: '健康', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await db.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title: '散步', kind: 'once', reward: 100, status: 'active', createdAt: now });
    await completeTask({ taskId, operationId: 'backup-task-1' });
    const bought = await purchaseItem({ catalogId: 'fern', operationId: 'backup-buy-1' });
    await saveRoomLayout({ chapterId: meta.currentChapterId, expectedRevision: 0, placements: [{ itemId: bought.item.id, state: 'placed', x: 3, y: 4 }] });
  });
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  await expect(page.locator('.room-finished')).toContainText('辛苦了');
  await page.goto('/#/settings');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载备份 ZIP' }).click();
  const download = await downloadPromise;
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  const zip = await JSZip.loadAsync(bytes);
  expect(zip.file('manifest.json')).not.toBeNull();
  expect(zip.file('data.json')).not.toBeNull();
  expect(Object.keys(zip.files).filter((name) => name.startsWith('images/') && !name.endsWith('/'))).toHaveLength(1);
  expect(Object.keys(zip.files).join(' ')).not.toContain('.env');
  expect(await zip.file('data.json')!.async('string')).not.toContain('OPENAI_API_KEY');
  const missingImage = await JSZip.loadAsync(bytes);
  const imagePath = Object.keys(missingImage.files).find((name) => name.startsWith('images/') && !name.endsWith('/'))!;
  missingImage.remove(imagePath);
  await page.locator('input[type=file]').setInputFiles({ name: 'missing-image.zip', mimeType: 'application/zip', buffer: await missingImage.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.getByRole('alert')).toContainText('备份缺少必要图片');
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { completeTask } = await import(new URL('/src/domain/actions.ts', location.href).href);
    const meta = await db.meta.get('singleton'); const now = new Date().toISOString();
    const goalId = crypto.randomUUID(); const taskId = crypto.randomUUID();
    await db.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '临时目标', direction: '学习', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await db.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title: '临时任务', kind: 'once', reward: 20, status: 'active', createdAt: now });
    await completeTask({ taskId, operationId: 'backup-task-after' });
  });
  await expect(page.locator('.topbar')).toContainText('可用积分 90');
  await page.locator('input[type=file]').setInputFiles({ name: 'restore.zip', mimeType: 'application/zip', buffer: bytes });
  await expect(page.getByText('备份检查通过')).toBeVisible();
  await expect(page.locator('.restore-preview')).toContainText('可用积分70');
  await page.getByRole('button', { name: '确认整份替换' }).click();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  const restored = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const wallet = await db.wallets.get(meta.activeDatasetId);
    const items = await db.items.where('datasetId').equals(meta.activeDatasetId).toArray();
    const snapshots = await db.snapshots.where('datasetId').equals(meta.activeDatasetId).toArray();
    const images = await db.images.where('datasetId').equals(meta.activeDatasetId).toArray();
    return { wallet, items, snapshots: snapshots.length, images: images.length, imageSize: images[0]?.size, ledger: await db.ledger.where('datasetId').equals(meta.activeDatasetId).count(), datasets: await db.datasets.count() };
  });
  expect(restored.wallet).toMatchObject({ lifetimeGrowth: 100, spendable: 70 });
  expect(restored.items).toHaveLength(1);
  expect(restored.items[0]).toMatchObject({ state: 'placed', x: 3, y: 4 });
  expect(restored).toMatchObject({ snapshots: 1, images: 1, ledger: 2, datasets: 1 });
  expect(restored.imageSize).toBeGreaterThan(1000);
});

test('P9 缺图、篡改账目和不支持版本均拒绝导入且不动当前记录', async ({ page }) => {
  await page.goto('/#/settings');
  const bytes = await page.evaluate(async () => {
    const { exportBackup } = await import(new URL('/src/domain/backup.ts', location.href).href);
    const { blob } = await exportBackup();
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  const base = Buffer.from(bytes);
  const badVersion = await JSZip.loadAsync(base);
  const versionManifest = JSON.parse(await badVersion.file('manifest.json')!.async('string'));
  versionManifest.version = 999;
  badVersion.file('manifest.json', JSON.stringify(versionManifest));
  await page.locator('input[type=file]').setInputFiles({ name: 'bad-version.zip', mimeType: 'application/zip', buffer: await badVersion.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.getByRole('alert')).toContainText('备份版本不支持');
  const badLedger = await JSZip.loadAsync(base);
  const ledgerData = JSON.parse(await badLedger.file('data.json')!.async('string'));
  ledgerData.wallets[0].spendable = 999;
  const dataText = JSON.stringify(ledgerData);
  const ledgerManifest = JSON.parse(await badLedger.file('manifest.json')!.async('string'));
  ledgerManifest.dataSha256 = createHash('sha256').update(dataText).digest('hex');
  badLedger.file('data.json', dataText); badLedger.file('manifest.json', JSON.stringify(ledgerManifest));
  await page.locator('input[type=file]').setInputFiles({ name: 'bad-ledger.zip', mimeType: 'application/zip', buffer: await badLedger.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.getByRole('alert')).toContainText('积分账目不一致');
  const state = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return { datasets: await db.datasets.count(), chapters: await db.chapters.count(), balance: (await db.wallets.toArray())[0].spendable };
  });
  expect(state).toEqual({ datasets: 1, chapters: 1, balance: 0 });
});

test('P9 待恢复写入失败不会切换当前数据集', async ({ page }) => {
  await page.goto('/#/settings');
  const result = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { exportBackup, inspectBackup, restoreBackup } = await import(new URL('/src/domain/backup.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const { blob } = await exportBackup();
    const preview = await inspectBackup(blob);
    let failed = false;
    try { await restoreBackup(preview, meta.revision, db, { onStagedTable(name: string) { if (name === 'rooms') throw new Error('模拟房间写入失败'); } }); } catch { failed = true; }
    const after = await db.meta.get('singleton');
    return { failed, sameDataset: after.activeDatasetId === meta.activeDatasetId, datasets: await db.datasets.count(), rooms: await db.rooms.count() };
  });
  expect(result).toEqual({ failed: true, sameDataset: true, datasets: 1, rooms: 1 });
});

test('P9 两个章节、继承记录、房间和 Future Home 图片可整份恢复', async ({ page }) => {
  await page.goto('/#/space');
  const result = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { completeTask, purchaseItem, saveRoomLayout, verifyLedger } = await import(new URL('/src/domain/actions.ts', location.href).href);
    const { roomPng } = await import(new URL('/src/room/draw.ts', location.href).href);
    const { startNewChapter } = await import(new URL('/src/domain/chapters.ts', location.href).href);
    const { completeRoom } = await import(new URL('/src/domain/room-completion.ts', location.href).href);
    const { exportBackup, inspectBackup, restoreBackup } = await import(new URL('/src/domain/backup.ts', location.href).href);
    const firstMeta = await db.meta.get('singleton'); const now = new Date().toISOString();
    for (let index = 0; index < 2; index++) {
      const goalId = crypto.randomUUID(); const taskId = crypto.randomUUID();
      await db.goals.add({ id: goalId, datasetId: firstMeta.activeDatasetId, chapterId: firstMeta.currentChapterId, sourceId: goalId, title: `成长目标${index}`, direction: '学习', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
      await db.tasks.add({ id: taskId, datasetId: firstMeta.activeDatasetId, chapterId: firstMeta.currentChapterId, goalId, sourceId: taskId, title: `成长行动${index}`, kind: 'once', reward: 100, status: 'active', createdAt: now });
      await completeTask({ taskId, operationId: `earn-${index}` });
    }
    const purchased = [];
    for (let index = 0; index < 10; index++) purchased.push((await purchaseItem({ catalogId: 'cactus', operationId: `buy-${index}` })).item);
    const placements = purchased.map((item, index) => ({ itemId: item.id, state: index === 0 ? 'placed' : 'inventory', x: index === 0 ? 3 : undefined, y: index === 0 ? 4 : undefined }));
    const oldRoom = await saveRoomLayout({ chapterId: firstMeta.currentChapterId, expectedRevision: 0, placements });
    const oldImage = await roomPng(oldRoom, purchased, placements);
    await startNewChapter({ fromChapterId: firstMeta.currentChapterId, expectedRoomRevision: 1, operationId: 'second-chapter', selectedItemIds: [purchased[0].id], selectedGoalIds: [], title: '第二章', directions: ['自由'], description: '新尝试', roomImage: oldImage });
    const secondMeta = await db.meta.get('singleton');
    const newRoom = await db.rooms.where('chapterId').equals(secondMeta.currentChapterId).first();
    const newItems = await db.items.where('chapterId').equals(secondMeta.currentChapterId).toArray();
    const snapshot = (await completeRoom({ chapterId: secondMeta.currentChapterId, expectedRevision: 0, image: await roomPng(newRoom, newItems, newItems.map((item: { id: string; state: string }) => ({ itemId: item.id, state: item.state }))) })).snapshot;
    const futureBlob = await (await fetch('/examples/health-future.jpg')).blob();
    const futureImageId = crypto.randomUUID();
    await db.images.add({ id: futureImageId, datasetId: secondMeta.activeDatasetId, kind: 'future', mimeType: 'image/jpeg', blob: futureBlob, size: futureBlob.size, createdAt: now });
    await db.futures.add({ id: crypto.randomUUID(), datasetId: secondMeta.activeDatasetId, chapterId: secondMeta.currentChapterId, snapshotId: snapshot.id, imageId: futureImageId, version: 1, style: '自然', futureDegree: '适中', reflection: '这样的家很温暖', createdAt: now });
    const exported = await exportBackup();
    const preview = await inspectBackup(exported.blob);
    await restoreBackup(preview, (await db.meta.get('singleton')).revision);
    const meta = await db.meta.get('singleton');
    const future = (await db.futures.where('datasetId').equals(meta.activeDatasetId).toArray())[0];
    const image = await db.images.get(future.imageId);
    return { chapters: await db.chapters.where('datasetId').equals(meta.activeDatasetId).count(), transitions: await db.transitions.where('datasetId').equals(meta.activeDatasetId).count(), snapshots: await db.snapshots.where('datasetId').equals(meta.activeDatasetId).count(), images: await db.images.where('datasetId').equals(meta.activeDatasetId).count(), items: await db.items.where('datasetId').equals(meta.activeDatasetId).count(), wallet: await db.wallets.get(meta.activeDatasetId), ledgerValid: (await verifyLedger()).valid, futureReflection: future.reflection, futureImageType: image.mimeType, datasets: await db.datasets.count() };
  });
  expect(result).toMatchObject({ chapters: 2, transitions: 1, snapshots: 2, images: 3, items: 10, ledgerValid: true, futureReflection: '这样的家很温暖', futureImageType: 'image/jpeg', datasets: 1 });
  expect(result.wallet).toMatchObject({ lifetimeGrowth: 200, spendable: 0 });
});

test('P9 浏览器容量不足时预检阻止恢复且保留原记录', async ({ page }) => {
  await page.goto('/#/settings');
  const result = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { exportBackup, inspectBackup, restoreBackup } = await import(new URL('/src/domain/backup.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const preview = await inspectBackup((await exportBackup()).blob);
    Object.defineProperty(navigator.storage, 'estimate', { configurable: true, value: async () => ({ quota: 1000, usage: 999 }) });
    let reason = '';
    try { await restoreBackup(preview, meta.revision); } catch (error) { reason = (error as Error).message; }
    return { reason, currentDataset: (await db.meta.get('singleton')).activeDatasetId, originalDataset: meta.activeDatasetId, datasets: await db.datasets.count() };
  });
  expect(result.reason).toContain('剩余空间不足');
  expect(result.currentDataset).toBe(result.originalDataset);
  expect(result.datasets).toBe(1);
});
