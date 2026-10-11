import { test, expect } from './fixtures';

test('P3 引导草稿刷新后继续，缺行动时不能确认，完成后生活设定和任务可见', async ({ page }) => {
  await page.goto('/#/onboarding');
  await expect(page.getByRole('heading', { name: '你想怎样生活？' })).toBeVisible();
  await page.getByRole('checkbox', { name: '健康' }).check();
  await page.getByRole('textbox', { name: '理想生活的一句话' }).fill('每天都能照顾身体');
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('textbox', { name: '现在的生活背景' }).fill('工作时间较长');
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('textbox', { name: /具体目标/ }).fill('每周散步三次');
  await page.reload();
  await expect(page.getByRole('heading', { name: '先从哪一步开始？' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /具体目标/ })).toHaveValue('每周散步三次');
  await page.getByRole('button', { name: '确认计划，开始生活' }).click();
  await expect(page.getByRole('alert')).toContainText('可以执行的行动');
  await page.getByRole('textbox', { name: /第一项现实行动/ }).fill('今天散步二十分钟');
  await page.getByRole('button', { name: '确认计划，开始生活' }).click();
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await expect(page.getByText('今天散步二十分钟')).toBeVisible();
  await page.getByRole('navigation', { name: '主要页面' }).getByRole('link', { name: '理想生活', exact: true }).click();
  await expect(page.getByText('每天都能照顾身体')).toBeVisible();
  await expect(page.getByText('工作时间较长')).toBeVisible();
  await page.reload();
  await expect(page.getByText('每天都能照顾身体')).toBeVisible();
});

test('P3 手动添加目标及行动后可以完成并查看记录，不冒充 AI 建议', async ({ page }) => {
  await page.goto('/#/goals');
  await page.getByRole('button', { name: '添加目标' }).click();
  const dialog = page.getByRole('dialog', { name: '添加目标' });
  await expect(dialog).toContainText('这是你手动填写的行动');
  await expect(dialog).toContainText('经你确认后才会加入');
  await dialog.getByRole('textbox', { name: /具体目标/ }).fill('学会一道新菜');
  await dialog.getByRole('textbox', { name: /第一项现实行动/ }).fill('今天做番茄炒蛋');
  await dialog.getByRole('spinbutton', { name: '完成后获得积分' }).fill('40');
  await dialog.getByRole('button', { name: '保存目标与行动' }).click();
  await expect(page.getByRole('heading', { name: '学会一道新菜' })).toBeVisible();
  await page.getByRole('tab', { name: '今日行动' }).click();
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('获得 40 积分');
  await page.getByRole('tab', { name: '完成记录' }).click();
  await expect(page.getByText('今天做番茄炒蛋')).toBeVisible();
  await page.reload();
  await expect(page.locator('.topbar')).toContainText('可用积分 40');
});
