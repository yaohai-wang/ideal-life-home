import { test, expect } from './fixtures';

test('P7 10 件取 1 件开启新章，保留积分并冻结旧房间与未完成目标', async ({ page }) => {
  await page.goto('/#/space');
  await page.getByRole('heading', { name: '我的空间' }).waitFor();
  const fixture = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { completeTask } = await import(new URL('/src/domain/actions.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    if (!meta) throw new Error('没有当前章节');
    const now = new Date().toISOString();
    const itemIds: string[] = [];
    for (let index = 0; index < 10; index++) {
      const id = crypto.randomUUID(); itemIds.push(id);
      await db.items.add({ id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, catalogId: 'cactus', purchaseOperationId: `fixture-${index}`, state: index === 0 ? 'placed' : 'inventory', x: index === 0 ? 3 : undefined, y: index === 0 ? 4 : undefined, acquiredAt: now });
    }
    const goalId = crypto.randomUUID();
    const doneId = crypto.randomUUID();
    const activeId = crypto.randomUUID();
    await db.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '练习健康生活', direction: '健康', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await db.tasks.bulkAdd([
      { id: doneId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: doneId, title: '散步', kind: 'once', reward: 40, status: 'active', createdAt: now },
      { id: activeId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: activeId, title: '早睡', kind: 'once', reward: 20, status: 'active', createdAt: now },
    ]);
    await completeTask({ taskId: doneId, operationId: 'fixture-reward' });
    return { oldChapterId: meta.currentChapterId, itemId: itemIds[0], activeId };
  });
  await page.goto('/#/archive');
  await page.getByRole('button', { name: '开启新的章节' }).click();
  const wizard = page.getByRole('dialog', { name: '开启新的章节' });
  await expect(wizard).toContainText('可带入 1 件');
  await wizard.getByRole('button', { name: '下一步' }).click();
  await wizard.locator('.wizard-options label').filter({ hasText: '已摆放' }).getByRole('checkbox').check();
  await expect(wizard).toContainText('已选择 1 / 1 件');
  await expect(wizard.locator('.wizard-options label').filter({ hasText: '库存' }).first().getByRole('checkbox')).toBeDisabled();
  await wizard.getByRole('button', { name: '下一步' }).click();
  await wizard.getByRole('checkbox').check();
  await wizard.getByRole('button', { name: '下一步' }).click();
  await wizard.getByRole('textbox', { name: '章节名称' }).fill('第二章');
  await wizard.getByRole('textbox', { name: /理想生活方向/ }).fill('自律,学习');
  await wizard.getByRole('textbox', { name: '想写下的一句话' }).fill('继续尝试');
  await wizard.getByRole('button', { name: '下一步' }).click();
  await expect(wizard).toContainText('带入物品：1 件');
  await wizard.getByRole('button', { name: '确认开启新章节' }).click();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await expect(page.getByText('0 件物品正在房间里')).toBeVisible();
  await expect(page.locator('.topbar')).toContainText('可用积分 40');
  const data = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const items = await db.items.where('chapterId').equals(meta.currentChapterId).toArray();
    const tasks = await db.tasks.where('chapterId').equals(meta.currentChapterId).toArray();
    const oldChapter = (await db.chapters.toArray()).find((entry: { status: string }) => entry.status === 'archived');
    const oldSnapshot = await db.snapshots.where('chapterId').equals(oldChapter.id).first();
    return { item: items[0], itemCount: items.length, tasks, snapshotItems: oldSnapshot.items.length, oldImage: !!(await db.images.get(oldSnapshot.imageId)), wallet: await db.wallets.get(meta.activeDatasetId) };
  });
  expect(data.item).toMatchObject({ id: fixture.itemId, state: 'inventory' });
  expect(data.itemCount).toBe(1);
  expect(data.tasks).toHaveLength(1);
  expect(data.tasks[0]).toMatchObject({ sourceId: fixture.activeId });
  expect(data.snapshotItems).toBe(10);
  expect(data.oldImage).toBe(true);
  expect(data.wallet).toMatchObject({ lifetimeGrowth: 40, spendable: 40 });
  await page.goto('/#/archive');
  await page.getByRole('button', { name: /第一章/ }).click();
  await expect(page.getByRole('img', { name: '第一章的像素房间' })).toBeVisible();
});

test('P7 取消新章节向导不会改变当前房间或章节', async ({ page }) => {
  await page.goto('/#/archive');
  await page.getByRole('button', { name: '开启新的章节' }).click();
  const wizard = page.getByRole('dialog', { name: '开启新的章节' });
  await wizard.getByRole('button', { name: '下一步' }).click();
  await wizard.getByRole('button', { name: '关闭新章节向导' }).click();
  await expect(wizard).not.toBeVisible();
  const counts = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return { chapters: await db.chapters.count(), snapshots: await db.snapshots.count(), current: (await db.chapters.toArray())[0].status };
  });
  expect(counts).toEqual({ chapters: 1, snapshots: 0, current: 'current' });
});
