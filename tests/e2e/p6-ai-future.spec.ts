import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures';

test('P6 参考快照真实提交一次，模拟生成结果原子保存且刷新后仍可看', async ({ page }) => {
  const imageBase64 = (await readFile('public/examples/health-pixel.png')).toString('base64');
  let calls = 0;
  let input: Record<string, unknown> | undefined;
  await page.route('**/api/health', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, aiConfigured: true, models: { future: 'gpt-6.1-sol', image: 'gpt-image-2.5-flare' } }) }));
  await page.route('**/api/future-homes', async (route) => { calls++; input = route.request().postDataJSON() as Record<string, unknown>; await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ id: input.operationId, kind: 'future', status: 'running' }) }); });
  await page.route('**/api/operations/*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: route.request().url().split('/').at(-1), kind: 'future', status: 'completed', result: { base64: imageBase64, mimeType: 'image/png', responseId: 'mock-response' } }) }));
  await page.goto('/#/space');
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  await expect(page.locator('.room-finished')).toContainText('辛苦了');
  await page.goto('/#/future');
  const generate = page.getByRole('button', { name: '生成 Future Home', exact: true });
  await expect(generate).toBeEnabled();
  await generate.click();
  await expect(page.getByAltText('Future Home 第 1 版')).toBeVisible();
  expect(calls).toBe(1);
  expect(String(input?.imageDataUrl)).toMatch(/^data:image\/png;base64,/);
  expect((input?.snapshot as { id: string }).id).toBeTruthy();
  const state = await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return { futures: await db.futures.count(), images: await db.images.count(), operations: (await db.aiOperations.toArray()).filter((item: { kind: string }) => item.kind === 'future').map((item: { status: string }) => item.status) }; });
  expect(state).toEqual({ futures: 1, images: 2, operations: ['saved'] });
  await page.reload();
  await expect(page.getByAltText('Future Home 第 1 版')).toBeVisible();
  await expect(page.getByRole('button', { name: '第 1 版 · 自然温暖' })).toBeVisible();
});

test('P6 结果未知时不重复提交，保留风格设置并提供查询入口', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/health', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, aiConfigured: true, models: { future: 'gpt-6.1-sol', image: 'gpt-image-2.5-flare' } }) }));
  await page.route('**/api/future-homes', (route) => { calls++; return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ id: route.request().postDataJSON().operationId, kind: 'future', status: 'running' }) }); });
  await page.route('**/api/operations/*', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: '结果状态无法确认。' }) }));
  await page.goto('/#/space');
  await page.getByRole('button', { name: '我的房间完成了' }).click();
  await expect(page.locator('.room-finished')).toContainText('辛苦了');
  await page.goto('/#/future');
  await page.getByRole('combobox', { name: '审美风格' }).selectOption('明亮极简');
  await page.getByRole('button', { name: '生成 Future Home', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('结果状态无法确认');
  expect(calls).toBe(1);
  await expect(page.getByRole('button', { name: '查询上次生成结果' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('combobox', { name: '审美风格' })).toHaveValue('明亮极简');
  expect(await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return db.futures.count(); })).toBe(0);
});
