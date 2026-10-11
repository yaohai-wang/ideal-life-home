import { test, expect } from './fixtures';

const roomCanvas = '.welcome__room-ui .room-world canvas';

async function freezeTime(page: import('@playwright/test').Page) {
  await page.clock.install({ time: new Date('2026-10-07T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-10-07T00:00:01Z'));
}

test('默认庭院预热真实房间，走完门框动画后平滑显露同一个三维画布', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /欢迎回到/ })).toBeVisible();
  await expect(page.locator('.welcome')).toHaveAttribute('data-assets-ready', 'true');
  await expect(page.locator('.welcome')).toHaveAttribute('data-room-ready', 'true');
  await expect(page.locator('.welcome__room-ui')).toHaveAttribute('inert', '');
  await expect(page.getByRole('heading', { name: '我的房间', exact: true })).toHaveCount(0);
  await page.locator(roomCanvas).evaluate((canvas) => { canvas.setAttribute('data-persistent-room', 'same-canvas'); });
  await freezeTime(page);
  await page.getByRole('button', { name: '进屋坐坐' }).click();
  await expect(page.getByRole('button', { name: '跳过动画' })).toBeFocused();
  await page.clock.runFor(2050);
  await expect(page.locator('[data-door]')).toHaveAttribute('data-open', 'true');
  await page.clock.runFor(2800);
  await expect(page.locator('[data-interior-player]')).toHaveAttribute('data-steps', '2');
  await expect(page.locator('.welcome')).toHaveCSS('opacity', '1');
  await page.clock.runFor(850);
  const progress = Number(await page.locator('.welcome').getAttribute('data-reveal'));
  expect(progress).toBeGreaterThan(.4);
  expect(progress).toBeLessThan(.7);
  await expect(page.locator('.welcome__room-ui')).toHaveAttribute('inert', '');
  await page.screenshot({ path: 'artifacts/entry-transition-blend.png' });
  await page.clock.runFor(850);
  await expect(page).toHaveURL(/#\/space$/);
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page.locator(roomCanvas)).toHaveAttribute('data-persistent-room', 'same-canvas');
  await expect(page.locator('.welcome__room-ui')).not.toHaveAttribute('inert');
  await expect(page.getByRole('heading', { name: '我的房间', exact: true })).toBeVisible();
});

test('房间直达和返回庭院重播保留同一个房间实例，键盘可跳过', async ({ page }) => {
  await page.goto('/#/space');
  await expect(page.locator('.welcome')).toHaveCount(0);
  await page.locator(roomCanvas).evaluate((canvas) => { canvas.setAttribute('data-persistent-room', 'return-visit'); });
  await page.evaluate(() => { location.hash = '#/welcome'; });
  await expect(page.getByRole('heading', { name: /欢迎回到/ })).toBeVisible();
  await page.getByRole('button', { name: '进屋坐坐' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '跳过动画' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/space$/);
  await expect(page.locator(roomCanvas)).toHaveAttribute('data-persistent-room', 'return-visit');
  await expect(page.locator('.welcome__room-ui')).toBeFocused();
});

test('入场素材等待期间可跳过，完成加载不会再覆盖当前房间', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/welcome/cottage-interior-v3.png', async (route) => {
    await pending;
    await route.continue();
  });
  try {
    await page.goto('/#/welcome', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: '进屋坐坐' }).click();
    await expect(page.locator('.welcome')).toHaveAttribute('data-phase', 'preparing');
    await page.getByRole('button', { name: '跳过动画' }).click();
    await expect(page.getByRole('heading', { name: '我的房间', exact: true })).toBeVisible();
    release();
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/#\/space$/);
  } finally { release(); }
});

test('窄屏不溢出，素材失败和减少动态效果都能进入房间', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/welcome/garden-world-v3.png', (route) => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByText('场景画面暂时无法显示，仍可进屋坐坐。')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: '进屋坐坐' }).click();
  await expect(page).toHaveURL(/#\/space$/);
  await expect(page.locator('.welcome')).toHaveCount(0);
});

test('播放中离开庭院取消旧动画，不会延迟跳转回房间', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.welcome')).toHaveAttribute('data-assets-ready', 'true');
  await freezeTime(page);
  await page.getByRole('button', { name: '进屋坐坐' }).click();
  await page.clock.runFor(800);
  await page.evaluate(() => { location.hash = '#/gallery'; });
  await expect(page.locator('.welcome')).toHaveCount(0);
  await page.clock.runFor(8000);
  await expect(page).toHaveURL(/#\/gallery$/);
});

test('播放期间开启减少动态效果立即进入房间', async ({ page }) => {
  await page.goto('/#/welcome');
  await page.getByRole('button', { name: '进屋坐坐' }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page).toHaveURL(/#\/space$/);
  await expect(page.locator('.welcome')).toHaveCount(0);
});
