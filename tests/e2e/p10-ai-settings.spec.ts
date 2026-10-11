import { test, expect } from './fixtures';

test('P10 设置页显示独立模型分工，健康接口不暴露密钥', async ({ page }) => {
  await page.route('**/api/health', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, aiConfigured: true, models: { goal: 'gpt-6-luna', room: 'gpt-6.1-sol', future: 'gpt-6.1-sol', image: 'gpt-image-2.5-flare', imageQuality: 'medium' } }) }));
  await page.goto('/#/settings');
  const routing = page.locator('.model-routing');
  await expect(routing).toContainText('目标分析');
  await expect(routing).toContainText('房间理解');
  await expect(routing).toContainText('gpt-6-luna');
  await expect(routing).toContainText('gpt-6.1-sol');
  await expect(routing).not.toContainText('OPENAI_API_KEY');
  await expect(page.getByText('密钥不会显示在网页里')).toBeVisible();
});
