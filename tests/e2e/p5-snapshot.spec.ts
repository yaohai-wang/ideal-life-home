import { test, expect } from './fixtures';

test('P5 房间完成保存独立截图，反馈只有辛苦了且重复点击不增加快照', async ({ page }) => {
  await page.goto('/#/space');
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  const feedback = page.locator('.room-finished');
  await expect(feedback).toBeVisible();
  await expect(feedback.locator('strong')).toHaveText('辛苦了');
  await expect(feedback).not.toContainText('依据');
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  await expect(feedback.locator('strong')).toHaveText('辛苦了');
  await page.reload();
  const data = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const snapshot = (await db.snapshots.toArray())[0];
    const image = await db.images.get(snapshot.imageId);
    return { snapshots: await db.snapshots.count(), images: await db.images.count(), imageSize: image?.size, roomRevision: snapshot.roomRevision, roomComplete: !!(await db.rooms.toArray())[0].completedAt };
  });
  expect(data).toMatchObject({ snapshots: 1, images: 1, roomRevision: 0, roomComplete: true });
  expect(data.imageSize).toBeGreaterThan(1000);
});
