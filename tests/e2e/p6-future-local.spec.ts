import { test, expect } from './fixtures';

test('P6 未配置 API 时展示快照与设置，禁用生成且不伪造结果', async ({ page }) => {
  await page.route('**/api/health', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, aiConfigured: false, models: { future: '', image: '' } }) }));
  await page.goto('/#/space');
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  await expect(page.locator('.room-finished')).toContainText('辛苦了');
  await page.goto('/#/future');
  await expect(page.getByRole('heading', { name: 'Future Home' })).toBeVisible();
  await expect(page.getByAltText('本次使用的像素房间快照')).toBeVisible();
  await expect(page.getByText('Future Home 将在这里出现')).toBeVisible();
  await expect(page.getByRole('button', { name: '生成 Future Home' })).toBeDisabled();
  await expect(page.getByText('AI 服务尚未配置或暂时不可用。')).toBeVisible();
  expect(await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return db.futures.count(); })).toBe(0);
});

test('P6 已保存的多版本作品可切换、下载并记录反思', async ({ page }) => {
  await page.goto('/#/space');
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  await expect(page.locator('.room-finished')).toContainText('辛苦了');
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const snapshot = (await db.snapshots.toArray())[0];
    const now = new Date().toISOString();
    for (const version of [1, 2]) {
      const blob = await (await fetch(`/examples/${version === 1 ? 'health' : 'learning'}-future.jpg`)).blob();
      const imageId = crypto.randomUUID();
      await db.images.add({ id: imageId, datasetId: snapshot.datasetId, kind: 'future', mimeType: 'image/jpeg', blob, size: blob.size, createdAt: now });
      await db.futures.add({ id: `future-${version}`, datasetId: snapshot.datasetId, chapterId: snapshot.chapterId, snapshotId: snapshot.id, imageId, version, style: version === 1 ? '自然温暖' : '明亮极简', futureDegree: '适度未来', reflection: version === 1 ? '第一版反思' : '', createdAt: now });
    }
  });
  await page.goto('/#/future');
  await expect(page.getByAltText('Future Home 第 2 版')).toBeVisible();
  await page.getByRole('button', { name: '第 1 版 · 自然温暖' }).click();
  await expect(page.getByAltText('Future Home 第 1 版')).toBeVisible();
  const reflection = page.getByPlaceholder('记下此刻对理想生活的新理解');
  await expect(reflection).toHaveValue('第一版反思');
  await reflection.fill('更喜欢有植物的角落');
  await page.getByRole('button', { name: '保存反思' }).click();
  await expect(page.getByRole('status')).toContainText('反思已保存');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载这一版图片' }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('Future-Home-第1版.jpg');
  await page.reload();
  await page.getByRole('button', { name: '第 1 版 · 自然温暖' }).click();
  await expect(reflection).toHaveValue('更喜欢有植物的角落');
});
