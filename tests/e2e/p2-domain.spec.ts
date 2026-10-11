import { test, expect } from './fixtures';

test('P2 在真实浏览器 IndexedDB 中完成奖励、购买和布置并在刷新后保留', async ({ page }) => {
  await page.goto('/#/space');
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  const before = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { completeTask, purchaseItem, saveRoomLayout } = await import(new URL('/src/domain/actions.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    if (!meta) throw new Error('没有初始化的数据');
    const goalId = crypto.randomUUID();
    const taskId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '保持健康', direction: '健康', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await db.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title: '完成散步', kind: 'once', reward: 40, status: 'active', createdAt: now });
    const first = await completeTask({ taskId, operationId: 'browser-task-1' });
    const second = await completeTask({ taskId, operationId: 'browser-task-2' });
    const bought = await purchaseItem({ catalogId: 'fern', operationId: 'browser-buy-1' });
    await saveRoomLayout({ chapterId: meta.currentChapterId, expectedRevision: 0, placements: [{ itemId: bought.item.id, state: 'placed', x: 3, y: 4 }] });
    return { first: first.awarded, second: second.awarded, itemId: bought.item.id };
  });
  expect(before).toMatchObject({ first: 40, second: 0 });
  await expect(page.getByText('可用积分')).toBeVisible();
  await page.reload();
  const after = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const wallet = await db.wallets.get(meta.activeDatasetId);
    const item = await db.items.get((await db.items.toArray())[0].id);
    return { growth: wallet.lifetimeGrowth, spendable: wallet.spendable, itemState: item.state, itemX: item.x, itemY: item.y, completions: await db.completions.count() };
  });
  expect(after).toEqual({ growth: 40, spendable: 10, itemState: 'placed', itemX: 3, itemY: 4, completions: 1 });
});
