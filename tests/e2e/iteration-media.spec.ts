import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

async function enter(page: Page, path = '/#/space') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/health', route => route.fulfill({ json: { aiConfigured: true, models: {} } }));
  await page.goto(path);
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await page.getByRole('button', { name: '进屋坐坐' }).click();
  await expect(page.getByRole('img', { name: '可旋转的三维房间' })).toBeVisible();
}
async function shoot(page: Page, name: string) {
  if (!await page.getByRole('button', { name: '拍摄照片', exact: true }).isVisible()) await page.getByRole('button', { name: '拍照', exact: true }).click();
  await page.getByRole('button', { name: '拍摄照片', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '保存照片' })).toBeVisible();
  await page.getByLabel('照片名称').fill(name);
  await page.getByRole('button', { name: '保存照片', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '保存照片' })).toHaveCount(0);
}

test('同一布局保存两张照片，未保存预览刷新后保留，正式照片不随改房变化', async ({ page }) => {
  await enter(page);
  await shoot(page, '书桌视角');
  await page.getByRole('button', { name: '拍摄照片', exact: true }).click();
  await page.getByLabel('照片名称').fill('窗边视角');
  await page.reload();
  await page.getByRole('button', { name: '进屋坐坐' }).click();
  await expect(page.getByLabel('照片名称')).toHaveValue('窗边视角');
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const room = (await db.rooms.toArray())[0];
    await db.rooms.update(room.id, { width: 14, revision: room.revision + 1 });
  });
  await page.getByRole('button', { name: '保存照片', exact: true }).click();
  await expect.poll(() => page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return db.roomPhotos.count();
  })).toBe(2);
  const frozen = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const photos = await db.roomPhotos.toArray(), layouts = await db.layoutSnapshots.toArray();
    return { photos: photos.map((photo: { name: string; layoutSnapshotId: string; camera: unknown }) => ({ name: photo.name, layoutSnapshotId: photo.layoutSnapshotId, camera: photo.camera })), widths: layouts.map((layout: { width: number }) => layout.width) };
  });
  expect(frozen.photos.map((photo: { name: string }) => photo.name).sort()).toEqual(['书桌视角', '窗边视角']);
  expect(new Set(frozen.photos.map((photo: { layoutSnapshotId: string }) => photo.layoutSnapshotId)).size).toBe(1);
  expect(frozen.widths).toEqual([12]);
  expect(frozen.photos[0].camera).toBeTruthy();
  await page.evaluate(() => { location.hash = '#/archive'; });
  await page.locator('.archive-chapter-card').click();
  await page.getByRole('button', { name: '房间照片', exact: true }).click();
  await expect(page.getByLabel('照片布局分组').getByRole('button')).toHaveCount(1);
  await page.getByLabel('照片布局分组').getByRole('button').click();
  await expect(page.locator('.archive-photo-grid > button')).toHaveCount(2);
  await page.getByRole('button', { name: /窗边视角/ }).click();
  await expect(page.locator('.archive-image-view img')).toHaveAttribute('alt', '窗边视角');
  await page.keyboard.press('Escape');
  await expect(page.locator('.archive-photo-grid > button')).toHaveCount(2);
});

test('历史照片生成当前章作品，关闭模块仍自动保存，同画框对比不串来源', async ({ page }) => {
  await enter(page);
  await shoot(page, '第一章留影');
  const setup = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton'), source = (await db.roomPhotos.toArray())[0], image = await db.images.get(source.imageId);
    const { startNewChapter } = await import(new URL('/src/domain/chapters.ts', location.href).href);
    const room = (await db.rooms.toArray())[0];
    const next = await startNewChapter({ fromChapterId: meta.currentChapterId, expectedRoomRevision: room.revision, operationId: crypto.randomUUID(), selectedItemIds: [], selectedGoalIds: [], title: '第二章', directions: ['学习'], description: '当下的愿景是明亮阅读与锻炼', roomImage: image.blob });
    await db.goals.add({ id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: next.chapterId, sourceId: 'read', title: '每天读书', direction: '学习', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: new Date().toISOString() });
    const base64 = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.readAsDataURL(image.blob); });
    return { sourcePhotoId: source.id, base64, chapterId: next.chapterId };
  });
  let requested = 0;
  await page.route('**/api/future-homes', async route => {
    requested++;
    const body = route.request().postDataJSON();
    expect(body.sourcePhotoId).toBe(setup.sourcePhotoId);
    expect(body.currentProfile.description).toBe('当下的愿景是明亮阅读与锻炼');
    await new Promise(resolve => setTimeout(resolve, 350));
    await route.fulfill({ json: { id: body.operationId, kind: 'future', status: 'completed', result: { base64: setup.base64, mimeType: 'image/png', responseId: 'mock-future' } } });
  });
  await page.route('**/api/operations/**/ack', route => route.fulfill({ json: { ok: true } }));
  await page.evaluate(() => { location.hash = '#/future'; });
  await page.getByRole('button', { name: /第一章留影/ }).click();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '画出未来的家', exact: true }).click();
  await page.getByRole('button', { name: '关闭未来的家', exact: true }).click();
  await expect.poll(() => page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return db.futures.count();
  })).toBe(1);
  await page.getByRole('navigation', { name: '房间中的模块入口' }).getByRole('button', { name: '未来的家', exact: true }).click();
  await expect(page.getByAltText('未来的家第 1 版')).toBeVisible();
  await page.getByRole('button', { name: '原照片', exact: true }).click();
  await expect(page.getByAltText('本次使用的原照片')).toBeVisible();
  expect(requested).toBe(1);
  const result = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return (await db.futures.toArray())[0];
  });
  expect(result).toMatchObject({ chapterId: setup.chapterId, sourcePhotoId: setup.sourcePhotoId, profileSnapshot: { description: '当下的愿景是明亮阅读与锻炼' } });
});

test('真实照片 ZIP 经校验恢复，积分与未保存照片草稿完整保留', async ({ page }, testInfo) => {
  await enter(page);
  await shoot(page, '可恢复的照片');
  await page.getByRole('button', { name: '拍摄照片', exact: true }).click();
  await page.getByLabel('照片名称').fill('还未保存的角度');
  await page.getByRole('button', { name: '关闭保存照片', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: /备份与恢复/ }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /下载备份 ZIP/ }).click();
  const download = await downloadPromise;
  const path = testInfo.outputPath('life-v2-backup.zip'); await download.saveAs(path);
  await page.getByRole('button', { name: /恢复备份/ }).click();
  await page.locator('input[type=file]').setInputFiles(path);
  await expect(page.getByRole('heading', { name: '备份检查通过' })).toBeVisible();
  const oldDataset = await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return (await db.meta.get('singleton')).activeDatasetId; });
  await page.getByRole('button', { name: '确认替换并恢复', exact: true }).click();
  await page.getByRole('button', { name: '进屋坐坐' }).click();
  const restored = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    return { datasetId: meta.activeDatasetId, photos: await db.roomPhotos.count(), wallet: await db.wallets.get(meta.activeDatasetId), draft: (await db.drafts.where('kind').equals('photo').first())?.data };
  });
  expect(restored.datasetId).not.toBe(oldDataset);
  expect(restored.photos).toBe(1);
  expect(restored.wallet.spendable).toBe(300);
  expect(restored.draft.name).toBe('还未保存的角度');
});
