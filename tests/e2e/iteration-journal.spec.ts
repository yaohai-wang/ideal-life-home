import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

async function boot(page: Page) {
  await page.goto('/#/goals');
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await page.getByRole('button', { name: '进屋坐坐', exact: true }).click();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(page.getByRole('dialog', { name: '今日手记', exact: true })).toBeVisible();
}
async function navigate(page: Page, route: string) { await page.evaluate((value) => { location.hash = `#/${value}`; }, route); }
async function seedVision(page: Page) {
  return page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { beginAiOperation, updateAiOperation } = await import(new URL('/src/domain/ai-operations.ts', location.href).href);
    const { saveLifePlan } = await import(new URL('/src/domain/life-journal.ts', location.href).href);
    const id = crypto.randomUUID();
    await beginAiOperation({ id, kind: 'life', inputSnapshot: { goalsText: '完成作品集', idealLife: '', horizonYears: 2 } });
    await updateAiOperation(id, 'received', { result: { summary: '认真创作，也照顾日常。', goals: [{ title: '完成作品集', direction: '创作', importance: 5, reason: '选择的方向。' }] } });
    await saveLifePlan(id);
    return (await db.goals.toArray())[0].id;
  });
}
async function accounting(page: Page) {
  return page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return { completions: await db.completions.toArray(), wallet: (await db.wallets.toArray())[0], operations: await db.aiOperations.toArray(), drafts: await db.drafts.toArray(), ledger: await db.ledger.toArray() }; });
}

test('手记草稿离开保留，有效愿景前置；后台整理后勾选才计分，历史更正与删除显示差额', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const originalText = '这是尚未提交的整段原文，里面包含今天做过的四件事。';
  let dailyCalls = 0, correctionCalls = 0;
  const remote = new Map<string, unknown>();
  await page.route('**/api/operations/**', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[3];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(remote.get(id) ?? { ok: true }) });
  });
  await boot(page);
  await page.getByLabel('今天我做了这些事', { exact: true }).fill(originalText);
  await expect(page.getByRole('button', { name: '完善愿景', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '整理这段手记', exact: true })).toHaveCount(0);
  await navigate(page, 'space'); await navigate(page, 'goals');
  await expect(page.getByLabel('今天我做了这些事', { exact: true })).toHaveValue(originalText);
  const goalId = await seedVision(page);
  await page.route('**/api/daily/evaluate', async (route) => {
    dailyCalls++; const body = route.request().postDataJSON();
    remote.set(body.operationId, { id: body.operationId, kind: 'daily', status: 'completed', result: Array.from({ length: 4 }, (_, index) => ({ title: `完成作品集页面 ${index + 1}`, goalId, category: 'goal', importance: 5, effort: 4, reason: '推进自己的目标。' })) });
    await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ id: body.operationId, kind: 'daily', status: 'running' }) });
  });
  await page.route('**/api/daily/re-evaluate', async (route) => {
    correctionCalls++; const body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: body.operationId, kind: 'daily-correction', status: 'completed', result: { action: { title: body.description, goalId, category: 'goal', importance: 5, effort: 1, reason: '按更正后的描述重新计算。' } } }) });
  });
  await page.getByRole('button', { name: '整理这段手记', exact: true }).click();
  await navigate(page, 'space');
  await expect.poll(async () => (await accounting(page)).operations.find((entry: { kind: string }) => entry.kind === 'daily')?.status).toBe('received');
  expect((await accounting(page)).completions).toHaveLength(0);
  await navigate(page, 'goals');
  await expect(page.locator('.journal-candidate')).toHaveCount(3);
  await page.locator('.journal-candidate input').first().uncheck();
  await page.getByRole('button', { name: '下一组', exact: true }).click();
  await expect(page.locator('.journal-candidate')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '保存所选并计分', exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: '保存所选并计分', exact: true }).click();
  await expect(page.getByRole('heading', { name: '记下这一小步' })).toBeVisible();
  let result = await accounting(page);
  expect(result.completions).toHaveLength(3); expect(result.wallet.spendable).toBe(438);
  expect(JSON.stringify({ operations: result.operations, drafts: result.drafts })).not.toContain(originalText);
  await page.getByRole('button', { name: '看看记录', exact: true }).click();
  await page.getByRole('button', { name: '更正描述', exact: true }).first().click();
  await page.getByLabel('更正行动描述', { exact: true }).fill('修正后的行动描述');
  await page.getByRole('button', { name: '复评这条行动', exact: true }).click();
  await expect(page.locator('.journal-correction-summary')).toContainText('-12');
  expect((await accounting(page)).wallet.spendable).toBe(438);
  await page.getByRole('button', { name: '确认更正与差额', exact: true }).click();
  await expect(page.getByRole('heading', { name: '修正后的行动描述', exact: true })).toBeVisible();
  await page.locator('.journal-history__list article').filter({ hasText: '修正后的行动描述' }).getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '查看扣回积分', exact: true }).click();
  await expect(page.locator('.journal-correction-summary')).toContainText('-34');
  await page.getByRole('button', { name: '确认删除并扣回', exact: true }).click();
  result = await accounting(page);
  expect(result.wallet.spendable).toBe(392); expect(result.completions.filter((row: { status: string }) => row.status === 'active')).toHaveLength(2);
  expect(dailyCalls).toBe(1); expect(correctionCalls).toBe(1);
  await page.screenshot({ path: 'artifacts/redesign-ui/journal-history-mobile.png' });
});

test('归档篇章手记可明确更正，原日期原目标与原章账目固定', async ({ page }) => {
  await boot(page); const goalId = await seedVision(page);
  const original = await page.evaluate(async (goalId) => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { beginAiOperation, updateAiOperation } = await import(new URL('/src/domain/ai-operations.ts', location.href).href);
    const { confirmDailySelection } = await import(new URL('/src/domain/life-journal.ts', location.href).href);
    const meta = await db.meta.get('singleton'), id = crypto.randomUUID();
    await beginAiOperation({ id, kind: 'daily', inputSnapshot: { text: '只保存候选', day: '2026-10-07', goals: await db.goals.toArray() } });
    await updateAiOperation(id, 'received', { result: [{ title: '归档章的行动', goalId, category: 'goal', importance: 5, effort: 5, reason: '目标行动。' }] });
    await confirmDailySelection({ operationId: id, selectedIds: [`${id}:0`] });
    const nextChapterId = crypto.randomUUID(), room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first();
    await db.chapters.update(meta.currentChapterId, { title: '已归档测试章', status: 'archived' });
    await db.chapters.add({ id: nextChapterId, datasetId: meta.activeDatasetId, title: '新的篇章', status: 'current', startedAt: new Date().toISOString() });
    await db.rooms.add({ ...room, id: crypto.randomUUID(), chapterId: nextChapterId });
    await db.meta.update('singleton', { currentChapterId: nextChapterId });
    return { chapterId: meta.currentChapterId, goalId };
  }, goalId);
  await page.route('**/api/daily/re-evaluate', async (route) => { const input = route.request().postDataJSON(); await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: input.operationId, kind: 'daily-correction', status: 'completed', result: { action: { title: input.description, goalId: input.goal.id, category: 'goal', importance: 5, effort: 1, reason: '根据实际行动修正。' } } }) }); });
  await navigate(page, 'archive');
  await page.getByRole('button', { name: /已归档测试章/ }).click();
  await page.getByRole('button', { name: '手记', exact: true }).click();
  await page.getByRole('button', { name: '更正描述', exact: true }).click();
  await page.getByLabel('更正行动描述').fill('归档后明确更正的描述');
  await page.getByRole('button', { name: '复评这条行动', exact: true }).click();
  await page.getByRole('button', { name: '确认更正与差额', exact: true }).click();
  const result = await accounting(page);
  expect(result.completions[0]).toMatchObject({ chapterId: original.chapterId, goalId: original.goalId, localDate: '2026-10-07', reward: 34, description: '归档后明确更正的描述' });
  expect(result.ledger.find((entry: { type: string }) => entry.type === 'reward_adjustment')).toMatchObject({ chapterId: original.chapterId, amount: -16 });
});
