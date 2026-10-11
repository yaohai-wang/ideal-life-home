import { test, expect } from './fixtures';

test('P3 AI 建议需用户确认；再次分析不覆盖已有计划', async ({ page }) => {
  await page.goto('/#/goals');
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = (await db.meta.get('singleton'))!;
    const id = crypto.randomUUID();
    await db.goals.add({ id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: id, title: '每周散步三次', direction: '健康', importance: 4, urgency: 3, difficulty: 2, status: 'active', createdAt: new Date().toISOString() });
  });
  const goalId = await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return (await db.goals.toArray())[0].id; });
  await page.route('**/api/goals/analyze', async (route) => route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ id: route.request().postDataJSON().operationId, kind: 'goal', status: 'running' }) }));
  await page.route('**/api/operations/*', async (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: route.request().url().split('/').at(-1), kind: 'goal', status: 'completed', result: [{ goalId, priority: 1, reason: '先从小步开始', taskTitle: '散步十分钟', taskKind: 'daily', reward: 20 }] }) }));
  await page.getByRole('button', { name: 'AI 分析目标' }).click();
  const dialog = page.getByRole('dialog', { name: 'AI 目标建议' });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return db.tasks.count(); })).toBe(0);
  await dialog.getByRole('textbox', { name: '建议行动' }).fill('晚饭后走二十分钟');
  await dialog.getByRole('spinbutton', { name: '积分' }).fill('30');
  await dialog.getByRole('button', { name: '确认并加入行动' }).click();
  await expect(page.getByRole('status')).toContainText('AI 建议已加入行动计划');
  expect(await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return (await db.tasks.toArray()).map((item: { title: string; reward: number }) => ({ title: item.title, reward: item.reward })); })).toEqual([{ title: '晚饭后走二十分钟', reward: 30 }]);
  await page.getByRole('button', { name: 'AI 分析目标' }).click();
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return db.tasks.count(); })).toBe(1);
});
