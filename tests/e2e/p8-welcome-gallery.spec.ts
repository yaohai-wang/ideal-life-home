import { test, expect } from '@playwright/test';

test('P8 室内素材未完成加载时不播放门框转场，加载期间可跳过', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/welcome/cottage-interior-v3.png', async (route) => { await pending; await route.continue(); });
  await page.goto('/');
  await page.getByRole('button', { name: '进入世界' }).waitFor();
  await page.clock.install({ time: new Date('2026-10-07T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-10-07T00:00:01Z'));
  await page.getByRole('button', { name: '进入世界' }).click();
  await page.clock.runFor(3500);
  await expect(page.locator('.welcome')).toHaveAttribute('data-phase', 'preparing');
  await expect(page.locator('[data-portal]')).toHaveAttribute('data-portal', 'hidden');
  await expect(page.getByRole('button', { name: '跳过动画' })).toBeFocused();
  await page.getByRole('button', { name: '跳过动画' }).click();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  release();
  await page.clock.runFor(8000);
  await expect(page).toHaveURL(/#\/space$/);
});

test('P8 庭院融合场景与草帽人物加载，去掉动物和拼块', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /欢迎搭建/ })).toBeVisible();
  await expect(page.locator('[data-world="garden"]')).toHaveCount(1);
  await expect(page.locator('[data-player="you"] [data-sprite="gardener"]')).toHaveCount(1);
  await expect(page.locator('[data-animal], [data-building-piece], [data-building-gap]')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  const failures = await page.evaluate(async () => {
    const sources = ['/welcome/garden-world-v3.png', '/welcome/gardener-sprites-v3.png', '/welcome/cottage-interior-v3.png'];
    return Promise.all(sources.map((src) => new Promise<boolean>((resolve) => {
      const image = new Image();
      image.onload = () => resolve(image.naturalWidth > 100);
      image.onerror = () => resolve(false);
      image.src = src;
    })));
  });
  expect(failures).toEqual([true, true, true]);
});

test('P8 入场可以跳过，新用户在房间继续生活设定', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '进入世界' }).click();
  await expect(page.locator('.welcome--playing')).toBeVisible();
  await expect(page.getByRole('button', { name: '正在进入…' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '跳过动画' })).toBeFocused();
  await page.getByRole('button', { name: '跳过动画' }).click();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await expect(page).toHaveURL(/#\/space$/);
  await page.getByRole('link', { name: '开始生活设定' }).click();
  await expect(page.getByRole('heading', { name: '你想怎样生活？' })).toBeVisible();
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    await db.meta.update('singleton', { onboardingDone: true });
  });
  await page.goto('/#/welcome');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '进入世界' }).click();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await expect(page.getByRole('link', { name: '开始生活设定' })).toHaveCount(0);
});

test('P8 自动开门、门框全屏遮罩、玄关两步和房间 UI 按次序出现', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '进入世界' }).waitFor();
  await page.waitForLoadState('networkidle');
  await page.clock.install({ time: new Date('2026-10-07T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-10-07T00:00:01Z'));
  await page.getByRole('button', { name: '进入世界' }).click();
  await page.clock.runFor(2050);
  await expect(page.locator('[data-door]')).toHaveAttribute('data-open', 'true');
  await expect(page.locator('[data-portal]')).toHaveAttribute('data-portal', 'hidden');
  await page.clock.runFor(450);
  await expect(page.locator('[data-player]')).toHaveAttribute('data-entering', 'true');
  await expect(page.locator('[data-portal]')).toHaveAttribute('data-portal', 'active');
  await page.clock.runFor(1000);
  await expect(page.locator('[data-mask-fullscreen]')).toHaveAttribute('data-mask-fullscreen', 'true');
  await expect(page.locator('[data-world]')).toHaveCSS('opacity', '0');
  await expect(page.locator('[data-interior-player]')).toHaveAttribute('data-steps', '0');
  await page.clock.runFor(900);
  await expect(page.locator('[data-interior-player]')).toHaveAttribute('data-steps', '1');
  await expect(page.locator('.welcome__room-ui')).toHaveCSS('opacity', '0');
  await page.clock.runFor(400);
  await expect(page.locator('[data-interior-player]')).toHaveAttribute('data-steps', '2');
  await expect(page.locator('.welcome__room-ui')).toHaveCSS('opacity', '0');
  await page.clock.runFor(600);
  expect(Number(await page.locator('.welcome__room-ui').evaluate((element) => getComputedStyle(element).opacity))).toBeGreaterThan(0);
  await page.clock.runFor(600);
  await expect(page).toHaveURL(/#\/space$/);
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
});

test('P8 键盘可进入和跳过，窄屏不溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /欢迎搭建/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '进入世界' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '跳过动画' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/space$/);
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
});

test('P8 场景素材失败仍能进入房间，系统减少动态效果直接进入', async ({ page }) => {
  await page.route('**/welcome/garden-world-v3.png', (route) => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByText('场景画面暂时无法显示，仍可进入世界。')).toBeVisible();
  await page.getByRole('button', { name: '进入世界' }).click();
  await expect(page).toHaveURL(/#\/space$/);
});

test('P8 离开入场页取消动画，不会发生延迟跳转', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: '进入世界' }).click();
  await page.evaluate(() => { location.hash = '#/gallery'; });
  await expect(page.getByRole('heading', { name: '大家的家' })).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(page).toHaveURL(/#\/gallery$/);
});

test('P8 离线播放时开启减少动态效果，直接进入本地房间', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '进入世界' }).click();
  await expect(page.locator('.welcome--playing')).toBeVisible();
  await context.setOffline(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await expect(page).toHaveURL(/#\/space$/);
});

test('P8 示例作品成对展示，筛选和详情返回后仍保留筛选', async ({ page }) => {
  await page.goto('/#/gallery');
  await expect(page.getByRole('heading', { name: '大家的家' })).toBeVisible();
  await expect(page.locator('.gallery-card')).toHaveCount(3);
  await expect(page.locator('.gallery-card img')).toHaveCount(6);
  await expect.poll(async () => page.locator('.gallery-card img').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
  await page.getByRole('combobox', { name: '生活方向' }).selectOption('健康');
  await expect(page.locator('.gallery-card')).toHaveCount(1);
  await page.getByRole('button', { name: '查看让身体慢慢舒展的家' }).click();
  const dialog = page.getByRole('dialog', { name: '让身体慢慢舒展的家' });
  await expect(dialog.locator('img')).toHaveCount(2);
  await expect(dialog).toContainText('像素空间');
  await expect(dialog).toContainText('Future Home');
  await dialog.getByRole('button', { name: '返回示例列表' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('combobox', { name: '生活方向' })).toHaveValue('健康');
  await expect(page.locator('.gallery-card')).toHaveCount(1);
  await page.getByRole('combobox', { name: '生活方向' }).selectOption('学习');
  await page.getByRole('combobox', { name: '空间风格' }).selectOption('自然');
  await expect(page.getByText('暂时没有符合条件的示例')).toBeVisible();
  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect(page.locator('.gallery-card')).toHaveCount(3);
});

test('P8 示例图片加载失败时只替换对应图片', async ({ page }) => {
  await page.route('**/examples/health-future.jpg', (route) => route.abort());
  await page.goto('/#/gallery');
  await expect(page.locator('.gallery-image-fallback')).toContainText('图片暂时无法显示');
  await expect(page.locator('.gallery-card')).toHaveCount(3);
  await expect(page.locator('.gallery-card img').first()).toBeVisible();
});
