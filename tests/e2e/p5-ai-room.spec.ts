import { test, expect } from './fixtures';

test('P5 房间完成后后台发送真实截图和冻结布局，反馈始终只有辛苦了', async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route('**/api/rooms/analyze', async (route) => {
    submitted = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ id: submitted.operationId, kind: 'room', status: 'running' }) });
  });
  await page.route('**/api/operations/*', async (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: route.request().url().split('/').at(-1), kind: 'room', status: 'completed', result: { summary: '窗边留有活动空间', lifestyleSignals: ['健康', '留白'] } }) }));
  await page.goto('/#/space');
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  const feedback = page.locator('.room-finished');
  await expect(feedback.locator('strong')).toHaveText('辛苦了');
  await expect.poll(() => Boolean(submitted)).toBe(true);
  expect(String(submitted?.imageDataUrl)).toMatch(/^data:image\/png;base64,/);
  expect((submitted?.snapshot as { roomRevision: number }).roomRevision).toBe(0);
  expect(Array.isArray(submitted?.goals)).toBe(true);
  await expect.poll(async () => page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return (await db.aiOperations.toArray())[0]?.status; })).toBe('received');
  await expect(feedback).not.toContainText('分析');
  await expect(feedback).not.toContainText('依据');
  await expect(feedback).not.toContainText('恭喜');
});
