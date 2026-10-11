import { test, expect } from './fixtures';

test('P10 外部网络不可用时仍能完成行动、购买和保存房间', async ({ page, context }) => {
  await page.goto('/#/space');
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = (await db.meta.get('singleton'))!;
    const now = new Date().toISOString();
    await db.goals.add({ id: 'offline-goal', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: 'offline-goal', title: '照顾身体', direction: '健康', importance: 4, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await db.tasks.add({ id: 'offline-task', datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId: 'offline-goal', sourceId: 'offline-task', title: '散步十分钟', kind: 'once', reward: 100, status: 'active', createdAt: now });
  });
  await expect(page.getByText('散步十分钟')).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.getByText('可用积分').locator('strong')).toHaveText('100');
  await page.getByRole('button', { name: '打开商店' }).click();
  const shop = page.getByRole('dialog', { name: '物品商店' });
  await shop.getByRole('button', { name: '植物' }).click();
  await shop.getByRole('article').filter({ hasText: '慢长蕨叶' }).getByRole('button', { name: '购买' }).click();
  await expect(shop.getByText('可用积分：')).toContainText('70');
  await shop.getByRole('button', { name: '关闭商店' }).click();
  await page.getByRole('button', { name: '布置房间' }).click();
  await page.getByRole('button', { name: /慢长蕨叶/ }).click();
  await page.getByRole('button', { name: '放到坐标' }).click();
  await page.getByRole('button', { name: '保存布置' }).click();
  await expect(page.getByRole('status')).toHaveText('房间已保存。');
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByText('1 件物品正在房间里')).toBeVisible();
  await expect(page.getByText('可用积分').locator('strong')).toHaveText('70');
});
