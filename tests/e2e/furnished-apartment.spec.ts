import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

test.describe.configure({ timeout: 180_000 });
const applyUrl = '/?roomLayout=furnished-apartment-v1&account=local#/space';
const existingVision = '每周留两个晚上画画，周末好好休息。';

async function bootLocal(page: Page) {
  await page.route('**/api/account/session', route => route.fulfill({ json: { configured: false, user: null } }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/space');
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  // Use the game's supported standard setting for software-rendered browser CI.
  await page.evaluate(async () => {
    const { db, readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { meta } = await readCurrentContext();
    await db.preferences.update(meta.activeDatasetId, { quality: 'standard', reducedMotion: true });
  });
}

async function saved(page: Page) {
  return page.evaluate(async () => {
    const { db, readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { meta, room, wallet } = await readCurrentContext();
    return {
      room, wallet,
      items: await db.items.where('chapterId').equals(meta.currentChapterId).toArray(),
      profiles: await db.profiles.where('chapterId').equals(meta.currentChapterId).toArray(),
      goals: await db.goals.where('chapterId').equals(meta.currentChapterId).toArray(),
    };
  });
}

async function applyApartment(page: Page) {
  await page.goto(applyUrl);
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page).toHaveURL(/\/#\/space$/);
  await expect.poll(async () => {
    const state = await saved(page);
    return { width: state.room.width, height: state.room.height, floors: state.room.floors };
  }).toEqual({ width: 12, height: 24, floors: 1 });
  await expect(page.locator('.room-world')).toHaveAttribute('data-furnished-count', '53');
  const state = await saved(page);
  expect(state.items.filter((item: { state: string }) => item.state === 'placed')).toHaveLength(53);
  expect(state.items.filter((item: { state: string }) => item.state === 'floor')).toHaveLength(2);
}

async function expectNormalRoom(page: Page) {
  await expect(page.getByRole('heading', { name: '我的房间', exact: true })).toBeVisible();
  await expect(page.locator('.home-game')).toBeVisible();
  await expect(page.locator('.room-world')).toHaveAttribute('data-floor', '1');
  await expect(page.locator('.room-world')).toHaveAttribute('data-player-model', 'voxel-3d');
  await expect(page.locator('.room-world')).toHaveAttribute('data-player-floor', '1');
  await expect(page.locator('.room-pin')).toHaveCount(7);
  await expect(page.locator('.apartment-demo')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '参考样板间', exact: true })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: '房间中的模块入口' }).getByRole('button')).toHaveCount(8);
  await expect.poll(() => page.locator('.room-world canvas').evaluate(canvas => {
    const rendered = canvas as HTMLCanvasElement;
    return rendered.width > 0 && rendered.height > 0 && rendered.toDataURL('image/png').length > 20_000;
  })).toBe(true);
}

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}

test('现有存档正式应用单层住宅，保留钱包与愿景，原模块可用且重复应用不新增家具', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await bootLocal(page);
  await page.evaluate(async summary => {
    const { db, readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { purchaseItem } = await import(new URL('/src/domain/actions.ts', location.href).href);
    const { meta } = await readCurrentContext();
    const scope = { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId };
    await db.profiles.put({ id: 'existing-vision', ...scope, directions: ['创作'], description: '已有愿景', background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', updatedAt: '2026-10-11T00:00:00.000Z', horizonYears: 1, idealSummary: summary, goalsText: '每周画画' });
    await db.goals.put({ id: 'existing-goal', ...scope, sourceId: 'existing-vision', title: '每周画两次画', direction: '创作', importance: 3, urgency: 2, difficulty: 2, status: 'active', priority: 0, horizonYears: 1, createdAt: '2026-10-11T00:00:00.000Z' });
    await purchaseItem({ catalogId: 'fern', operationId: 'existing-furniture-purchase' });
  }, existingVision);
  const before = await saved(page);
  expect(before.items).toHaveLength(1);
  await applyApartment(page);
  await expectNormalRoom(page);
  const after = await saved(page);
  expect(after.wallet).toEqual(before.wallet);
  expect(after.profiles).toEqual(before.profiles);
  expect(after.goals).toEqual(before.goals);
  expect(after.items.find((item: { id: string }) => item.id === before.items[0].id)).toEqual(before.items[0]);
  expect(after.items).toHaveLength(56);
  expect(after.room.stations).toHaveLength(7);
  expect(after.room.stations.every((station: { state?: string; floorLevel: number }) => station.state !== 'inventory' && station.floorLevel === 1)).toBe(true);
  await page.screenshot({ path: 'artifacts/furnished-apartment-desktop.png', fullPage: true });

  const navigation = page.getByRole('navigation', { name: '房间中的模块入口' });
  await navigation.getByRole('button', { name: '愿景板', exact: true }).click();
  const vision = page.getByRole('dialog', { name: '愿景板', exact: true });
  await expect(vision.locator('.vision-summary')).toHaveText(existingVision);
  await page.screenshot({ path: 'artifacts/furnished-apartment-vision.png', fullPage: true });
  await vision.getByRole('button', { name: '关闭愿景板', exact: true }).click();
  for (const name of ['今日手记', '家具商店']) {
    await navigation.getByRole('button', { name, exact: true }).click();
    const panel = page.getByRole('dialog', { name, exact: true });
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: `关闭${name}`, exact: true }).click();
  }

  await page.reload();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expectNormalRoom(page);
  expect(await saved(page)).toEqual(after);
  await applyApartment(page);
  expect(await saved(page)).toEqual(after);
  expect(errors).toEqual([]);
});

test('正式住宅可使用原布置工作台旋转收回撤销，刷新保持编辑，手机保留游戏界面', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await bootLocal(page);
  await applyApartment(page);
  await expectNormalRoom(page);
  const before = await saved(page);
  await page.getByRole('navigation', { name: '房间中的模块入口' }).getByRole('button', { name: '布置房间', exact: true }).click();
  const editor = page.getByRole('region', { name: '布置工作台', exact: true });
  await expect(editor).toBeVisible();
  await editor.getByLabel('家具分类', { exact: true }).selectOption('plant');
  await editor.locator('.furnish-tray button').filter({ hasText: '陶盆散尾葵' }).first().click();
  await editor.getByRole('button', { name: '旋转 90°', exact: true }).click();
  await expect.poll(async () => (await saved(page)).items.filter((item: { catalogId: string; rotation?: number }) => item.catalogId === 'cottage-palm' && item.rotation === 90).length).toBe(1);
  const rotated = (await saved(page)).items.find((item: { catalogId: string; rotation?: number }) => item.catalogId === 'cottage-palm' && item.rotation === 90)!;
  await editor.getByRole('button', { name: '收回家具库', exact: true }).click();
  await expect.poll(async () => (await saved(page)).items.find((item: { id: string }) => item.id === rotated.id)?.state).toBe('inventory');
  await editor.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await saved(page)).items.find((item: { id: string }) => item.id === rotated.id)).toEqual(rotated);
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/furnished-apartment-editor.png', fullPage: true });
  await editor.getByRole('button', { name: '完成布置', exact: true }).click();
  const edited = await saved(page);
  expect(edited.wallet).toEqual(before.wallet);
  expect(edited.items).toHaveLength(55);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expectNormalRoom(page);
  expect(await saved(page)).toEqual(edited);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/furnished-apartment-mobile.png', fullPage: true });
  expect(errors).toEqual([]);
});
