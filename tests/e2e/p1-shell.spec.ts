import { test, expect } from './fixtures';

test('P1 固定本地入口、欢迎跳转和刷新后章节保持', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /欢迎搭建/ })).toBeVisible();
  await page.getByRole('button', { name: '进入世界' }).click();
  await expect(page.locator('.welcome--playing')).toBeVisible();
  await page.getByRole('button', { name: '跳过动画' }).click();
  await expect(page).toHaveURL(/#\/space$/);
  await page.getByRole('link', { name: '开始生活设定' }).click();
  await expect(page).toHaveURL(/#\/onboarding$/);
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('textbox', { name: /具体目标/ }).fill('每周散步三次');
  await page.getByRole('textbox', { name: /第一项现实行动/ }).fill('今天散步二十分钟');
  await page.getByRole('button', { name: '确认计划，开始生活' }).click();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await expect(page.getByText('第一章')).toBeVisible();
  await expect(page.getByText('可用积分')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await expect(page.getByText('第一章')).toBeVisible();
  await page.getByRole('navigation', { name: '房间中的模块入口' }).getByRole('link', { name: '大家的家' }).click();
  await expect(page).toHaveTitle('大家的家 — 理想生活');
});
