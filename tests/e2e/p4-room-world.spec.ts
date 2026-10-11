import { test, expect } from './fixtures';

test('室内房间可调整大小和楼层，在二层摆放家具并保留所有模块入口', async ({ page }) => {
  await page.goto('/#/space');
  const shortcuts = page.getByRole('navigation', { name: '房间中的模块入口' });
  for (const name of ['理想生活', '目标与行动', 'Future Home', '大家的家', '生活档案', '设置与备份']) await expect(shortcuts.getByRole('link', { name })).toBeVisible();
  const shape = page.locator('.side-card--shape');
  await shape.getByRole('combobox').first().selectOption('8x8');
  await shape.getByRole('combobox').nth(1).selectOption('2');
  await page.getByRole('button', { name: '保存房间规格' }).click();
  await expect(page.getByRole('heading', { name: '8 × 8 · 2 层' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: '2 层' })).toBeVisible();
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = (await db.meta.get('singleton'))!;
    const now = new Date().toISOString(); const goalId = crypto.randomUUID(); const taskId = crypto.randomUUID();
    await db.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '每天活动', direction: '健康', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await db.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title: '散步', kind: 'once', reward: 40, status: 'active', createdAt: now });
  });
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await page.getByRole('button', { name: '打开商店' }).click();
  const shop = page.getByRole('dialog', { name: '物品商店' });
  await shop.getByRole('button', { name: '植物' }).click();
  await shop.getByRole('article').filter({ hasText: '晴天仙人掌' }).getByRole('button', { name: '购买' }).click();
  await shop.getByRole('button', { name: '关闭商店' }).click();
  await page.getByRole('button', { name: '布置房间' }).click();
  await page.getByRole('button', { name: '2 层' }).click();
  await page.getByRole('button', { name: /晴天仙人掌/ }).click();
  await page.getByRole('spinbutton', { name: 'X 坐标' }).fill('2');
  await page.getByRole('spinbutton', { name: 'Y 坐标' }).fill('3');
  await page.getByRole('button', { name: '放到坐标' }).click();
  await expect(page.getByText('1 件物品正在房间里')).toBeVisible();
  await page.getByRole('button', { name: '保存布置' }).click();
  await expect(page.getByRole('status')).toHaveText('房间已保存。');
  await page.reload();
  const saved = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return { room: (await db.rooms.toArray())[0], item: (await db.items.toArray())[0] };
  });
  expect(saved.room).toMatchObject({ width: 8, height: 8, floors: 2 });
  expect(saved.item).toMatchObject({ state: 'placed', x: 2, y: 3, floorLevel: 2 });
  const backup = await page.evaluate(async () => {
    const { exportBackup, inspectBackup } = await import(new URL('/src/domain/backup.ts', location.href).href);
    const { blob } = await exportBackup();
    const preview = await inspectBackup(blob);
    return { room: preview.data.rooms[0], item: preview.data.items[0] };
  });
  expect(backup.room).toMatchObject({ width: 8, height: 8, floors: 2 });
  expect(backup.item).toMatchObject({ x: 2, y: 3, floorLevel: 2 });
  await shape.getByRole('combobox').nth(1).selectOption('1');
  await page.getByRole('button', { name: '保存房间规格' }).click();
  await expect(page.getByRole('alert')).toContainText('现有家具无法放进所选房间');
  await expect(page.getByRole('heading', { name: '8 × 8 · 2 层' })).toBeVisible();
});
