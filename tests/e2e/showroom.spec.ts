import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

test.describe.configure({ timeout: 180_000 });

async function savedState(page: Page) {
  return page.evaluate(async () => {
    const { db, readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { room, wallet } = await readCurrentContext();
    return { room, wallet, items: await db.items.toArray(), drafts: await db.drafts.toArray() };
  });
}

async function enterLocal(page: Page, path = '/#/space') {
  await page.route('**/api/account/session', route => route.fulfill({ json: { configured: false, user: null } }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(path);
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await page.evaluate(async () => {
    const { db, readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { grantStarterPoints } = await import(new URL('/src/domain/life-journal.ts', location.href).href);
    await grantStarterPoints();
    const { meta } = await readCurrentContext();
    await db.preferences.update(meta.activeDatasetId, { quality: 'standard', reducedMotion: true });
  });
}

test('从房间进入完整样板，切换视角、走动、返回，存档不变', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await enterLocal(page);
  const before = await savedState(page);
  await page.screenshot({ path: 'artifacts/showroom-entry.png' });
  await expect(page.locator('.game-toolbar button').first()).toHaveText('样板间');
  await page.locator('.game-toolbar button').first().click();
  await expect(page).toHaveURL(/#\/showroom$/);
  await expect(page.locator('.showroom')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: '理想公寓' })).toBeVisible();
  await expect(page.locator('.room-world')).toHaveAttribute('data-furnished-count', '53');
  await expect(page.locator('.room-world canvas')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '全景观看', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'artifacts/showroom-desktop.png' });
  // The entrance cabinet cannot swing through the adjacent partition.
  // Its existing collision protection must also hold in the showroom.
  await page.getByRole('button', { name: /打开柜门/ }).click();
  await expect(page.getByRole('alert')).toHaveText('柜门前没有足够空间，请退开或调整附近家具。');
  expect(await savedState(page)).toEqual(before);
  await page.getByRole('button', { name: '第一视角', exact: true }).click();
  await expect(page.locator('.room-world')).toHaveAttribute('data-camera-mode', 'first-person');
  const position = await page.locator('.room-world').getAttribute('data-player-z');
  // Focus the actual scene so the game's keyboard movement is enabled.
  await page.locator('.room-world canvas').click();
  await page.keyboard.down('s');
  await expect.poll(() => page.locator('.room-world').getAttribute('data-player-z')).not.toBe(position);
  await page.keyboard.up('s');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '全景观看', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '返回我的房间', exact: true }).click();
  await expect(page.getByRole('heading', { name: '我的房间', exact: true })).toBeVisible();
  expect(await savedState(page)).toEqual(before);
  await page.getByRole('button', { name: '参观样板间' }).click();
  await expect(page.locator('.showroom')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: /打开柜门/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: '我的房间', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('手机可直达和刷新样板间，触屏入口与返回按钮可用', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterLocal(page, '/#/showroom');
  await expect(page.locator('.showroom')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.reload();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page.locator('.showroom')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.getByRole('group', { name: '小人移动方向' })).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByRole('button', { name: '返回我的房间', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '第一视角', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `artifacts/showroom-mobile-${width}.png` });
  }
  await page.getByRole('button', { name: '返回我的房间', exact: true }).click();
  await expect(page.getByRole('button', { name: '参观样板间' })).toBeInViewport();
  await expect(page.locator('.game-toolbar button').first()).toBeInViewport();
  await page.getByRole('button', { name: '参观样板间' }).click();
  await expect(page.getByRole('heading', { name: '理想公寓' })).toBeVisible();
});
