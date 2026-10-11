import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

type Locale = 'en' | 'ja';
const dictionary: Record<string, string[]> = JSON.parse(readFileSync(new URL('../../src/i18n/messages.json', import.meta.url), 'utf8'));
const copy = (source: string, locale: Locale) => dictionary[source]?.[locale === 'en' ? 0 : 1] ?? source;
const models = { goal: 'gpt-6-luna', room: 'gpt-6-luna', future: 'gpt-6.1-sol', image: 'gpt-image-2.5-sunburst', imageQuality: 'high' };
const quota = 'OpenAI API 项目余额不足，请先检查项目额度。';

async function boot(page: Page, locale: Locale, options: { loginRequired?: boolean; catalogError?: boolean; failPlan?: boolean } = {}) {
  const requests: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(language => {
    localStorage.setItem('life-workshop-language', language);
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (['webgl', 'webgl2', 'experimental-webgl'].includes(type)) return null;
      return Reflect.apply(original, this, [type, ...args]);
    } as typeof original;
  }, locale);
  // Every API request is intercepted; the test never touches a real account or AI service.
  await page.route('**/api/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const body = request.postData() ? request.postDataJSON() : undefined;
    requests.push({ path, method: request.method(), body });
    const result = path === '/api/account/session' ? { configured: Boolean(options.loginRequired), user: null }
      : path === '/api/health' ? { aiConfigured: true, models }
      : path === '/api/ai/status' ? { configured: true, models, textModels: [{ id: models.goal, label: models.goal, available: options.catalogError ? null : true }], imageModels: [{ id: models.image, label: models.image, available: options.catalogError ? null : true }], ...(options.catalogError ? { error: '暂时无法连接 OpenAI 服务。请检查网络后手动重试。' } : { checkedAt: '2026-10-11T03:00:00.000Z' }) }
      : path === '/api/life/plan' && options.failPlan ? { id: body.operationId, kind: 'life', status: 'running' }
      : path.startsWith('/api/operations/') && options.failPlan ? { id: decodeURIComponent(path.split('/')[3]), kind: 'life', status: 'failed', error: quota }
      : { error: 'Unexpected API request in isolated UI test.' };
    return route.fulfill({ status: path === '/api/life/plan' ? 202 : 200, contentType: 'application/json', body: JSON.stringify(result) });
  });
  await page.goto('/#/settings');
  await page.getByRole('button', { name: locale === 'en' ? 'Explore a local home' : 'ローカルの家を体験する' }).click();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page.locator('.module-shell--settings')).toBeVisible();
  return requests;
}

for (const locale of ['en', 'ja'] as const) {
  test(`AI service is read-only, localized and clear about directory checks (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const requests = await boot(page, locale);
    await page.getByRole('button', { name: new RegExp(copy('AI 服务', locale)) }).click();
    const panel = page.getByRole('region', { name: copy('AI 服务', locale), exact: true });
    await expect(panel.getByText(copy('已读取模型目录；实际可用性以任务调用结果为准。', locale))).toBeVisible();
    await expect(panel.getByText(copy('愿景与行动分析', locale), { exact: true })).toBeVisible();
    await expect(panel.getByText(copy('房屋图片渲染', locale), { exact: true })).toBeVisible();
    await expect(panel.getByText(copy('高质量', locale), { exact: true })).toBeVisible();
    await expect(panel.getByRole('combobox')).toHaveCount(0);
    await expect(panel.getByRole('button')).toHaveCount(1);
    const readsBefore = requests.filter(request => request.path === '/api/ai/status').length;
    await panel.getByRole('button', { name: copy('重新检查', locale), exact: true }).click();
    await expect.poll(() => requests.filter(request => request.path === '/api/ai/status').length).toBe(readsBefore + 1);
    expect(requests.filter(request => request.method !== 'GET')).toEqual([]);
    const preference = await page.evaluate(async () => {
      const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
      const meta = await db.meta.get('singleton');
      return await db.preferences.get(meta.activeDatasetId);
    });
    expect(preference?.aiModel).toBeUndefined();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (locale === 'en') expect((await panel.innerText()).match(/[\u3400-\u9fff]/g)).toBeNull();
    await page.screenshot({ path: `artifacts/ai-service-mobile-${locale}.png`, fullPage: true });
  });

  test(`vision keeps the specific asynchronous failure after reopening (${locale})`, async ({ page }) => {
    const requests = await boot(page, locale, { failPlan: true });
    await page.evaluate(() => { location.hash = '#/life'; });
    const panel = page.locator('.vision-panel');
    await panel.getByRole('textbox', { name: copy('想做成什么', locale), exact: true }).fill('Draw every weekend');
    await panel.getByRole('button', { name: copy('下一步', locale), exact: true }).click();
    await expect(panel.getByText(copy('分析模型：{p0}', locale).replace('{p0}', models.goal))).toBeVisible();
    await panel.getByRole('button', { name: copy('整理愿景', locale), exact: true }).click();
    await expect(panel.getByRole('alert')).toHaveText(copy(quota, locale));
    expect(requests.filter(request => request.path === '/api/life/plan')).toHaveLength(1);
    await page.evaluate(() => { location.hash = '#/settings'; });
    await expect(page.locator('.module-shell--settings')).toBeVisible();
    await page.evaluate(() => { location.hash = '#/life'; });
    await expect(panel.getByRole('alert')).toHaveText(copy(quota, locale));
    await expect(panel.getByRole('button', { name: copy('整理愿景', locale), exact: true })).toBeEnabled();
    await panel.getByRole('button', { name: copy('上一步', locale), exact: true }).click();
    await expect(panel.getByRole('textbox', { name: copy('想做成什么', locale), exact: true })).toHaveValue('Draw every weekend');
  });
}

test('unknown catalog access stays unconfirmed and never triggers inference', async ({ page }) => {
  const requests = await boot(page, 'en', { catalogError: true });
  await page.getByRole('button', { name: /AI service/ }).click();
  const panel = page.getByRole('region', { name: copy('AI 服务', 'en'), exact: true });
  await expect(panel.getByText(copy('已配置 AI，模型权限尚未确认。', 'en'))).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveText(copy('暂时无法连接 OpenAI 服务。请检查网络后手动重试。', 'en'));
  await expect(panel.getByText(/This project cannot access/)).toHaveCount(0);
  expect(requests.filter(request => request.method !== 'GET')).toEqual([]);
});

test('Google-protected guest can keep the vision draft and return to sign-in without AI requests', async ({ page }) => {
  const requests = await boot(page, 'en', { loginRequired: true });
  await page.evaluate(() => { location.hash = '#/life'; });
  const panel = page.locator('.vision-panel');
  await panel.getByRole('textbox', { name: copy('想做成什么', 'en'), exact: true }).fill('Keep this local vision draft');
  await panel.getByRole('button', { name: copy('下一步', 'en'), exact: true }).click();
  await expect(panel.getByText(copy('登录 Google 账户后即可使用 AI，本地草稿会保留。', 'en'), { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: copy('整理愿景', 'en'), exact: true }).click();
  expect(requests.filter(request => request.path === '/api/life/plan')).toHaveLength(0);
  await panel.getByRole('button', { name: copy('前往登录', 'en'), exact: true }).click();
  await expect(page.locator('.google-login')).toBeVisible();
  const drafts = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return await db.drafts.toArray();
  });
  expect(drafts.some((draft: { data?: { goalsText?: string } }) => draft.data?.goalsText === 'Keep this local vision draft')).toBe(true);
});
