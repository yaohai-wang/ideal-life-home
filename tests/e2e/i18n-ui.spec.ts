import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
const translations = JSON.parse(readFileSync(new URL('../../src/i18n/messages.json', import.meta.url), 'utf8'));

type Locale = 'en' | 'ja';
const dictionary: Record<string, string[]> = translations;
const copy = (source: string, locale: Locale) => dictionary[source]?.[locale === 'en' ? 0 : 1] ?? source;

async function boot(page: Page, locale: Locale) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((language: Locale) => {
    localStorage.setItem('life-workshop-language', language);
    const original = HTMLCanvasElement.prototype.getContext;
    // UI localization is independent from WebGL; retain real 2D canvas behavior.
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...options: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return Reflect.apply(original, this, [type, ...options]);
    } as typeof original;
  }, locale);
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const body = path === '/api/account/session' ? { configured: false, user: null }
      : path === '/api/health' ? { aiConfigured: false, models: {} }
      : { error: 'AI generation is disabled in this UI test.' };
    return route.fulfill({ status: path === '/api/account/session' || path === '/api/health' ? 200 : 503, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/#/space');
  await page.getByRole('button', { name: locale === 'en' ? 'Explore a local home' : 'ローカルの家を体験する' }).click();
  await expect(page.locator('.welcome__skip')).toBeVisible();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page.locator('.game-toolbar button')).toHaveCount(9);
}
async function navigate(page: Page, route: string) {
  await page.evaluate(next => { location.hash = `#/${next}`; }, route);
  if (route === 'furnish') await expect(page.locator('.furnish-workbench')).toBeVisible();
  else if (route !== 'space') await expect(page.locator(`.module-shell--${route}`)).toBeVisible();
}
async function expectEnglishInterface(page: Page) {
  const remaining = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const findings: string[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode, parent = node.parentElement;
      if (!parent || ['SCRIPT', 'STYLE', 'OPTION', 'TEXTAREA'].includes(parent.tagName) || parent.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
      if (!parent.getClientRects().length || getComputedStyle(parent).visibility === 'hidden') continue;
      const text = (node.textContent ?? '').replace(/第一章|中文|日本語/g, '').trim();
      if (/[\u3400-\u9fff]/.test(text)) findings.push(text);
    }
    for (const element of document.querySelectorAll<HTMLElement>('[aria-label], [placeholder]')) {
      if (!element.getClientRects().length || element.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
      for (const attr of ['aria-label', 'placeholder']) {
        const text = (element.getAttribute(attr) ?? '').replace(/第一章|中文|日本語/g, '');
        if (/[\u3400-\u9fff]/.test(text)) findings.push(`${attr}: ${text}`);
      }
    }
    return [...new Set(findings)];
  });
  expect(remaining, `Untranslated system text at ${page.url()}`).toEqual([]);
}

async function roomSnapshot(page: Page) {
  return page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return JSON.stringify(await db.rooms.toArray());
  });
}

async function expectWallShortcuts(page: Page, locale: Locale) {
  const before = await roomSnapshot(page);
  const sources = ['功能挂件', '愿景任务板', '墙面', '沿墙位置 · 米', '壁挂', '功能挂件贴墙摆放，不占用地面。',
    '拖动功能挂件可自动贴墙，或用画墙工具划分房间。', '所在墙面', '沿墙移动',
    '功能挂件挂在墙上，不占用地面。可按 0.1 或 0.5 米沿墙调整。'];
  for (const source of sources) expect(copy(source, locale), `${locale} translation: ${source}`).not.toBe(source);
  const category = page.getByRole('combobox', { name: copy('家具分类', locale), exact: true });
  await expect(category.locator('option[value="stations"]')).toHaveText(copy('功能挂件', locale));
  await category.selectOption('stations');
  await expect(page.locator('.furnish-tray > button')).toHaveCount(7);
  await page.locator('.furnish-tray > button').filter({ has: page.getByText(copy('愿景任务板', locale), { exact: true }) }).click();
  const actions = page.locator('.furnish-action-strip');
  await expect(actions.locator('strong')).toHaveText(`${copy('愿景任务板', locale)} · ${copy('壁挂', locale)}`);
  await expect(actions.getByRole('combobox', { name: copy('墙面', locale), exact: true })).toBeVisible();
  await expect(actions.getByRole('spinbutton', { name: copy('沿墙位置 · 米', locale), exact: true })).toBeVisible();
  await expect(actions.getByText(copy('功能挂件贴墙摆放，不占用地面。', locale), { exact: true })).toBeVisible();
  for (const [value, label] of [['north', '北墙'], ['east', '东墙'], ['south', '南墙'], ['west', '西墙']]) {
    await expect(actions.locator(`option[value="${value}"]`)).toHaveText(copy(label, locale));
  }
  if (locale === 'en') await expectEnglishInterface(page);
  await actions.getByRole('button', { name: copy('在平面图移动', locale), exact: true }).click();
  await expect(page.locator('.furnish-workbench')).toHaveAttribute('data-tool', 'plan');
  await expect(page.getByRole('img', { name: copy('户型平面图', locale), exact: true })).toBeVisible();
  await expect(page.locator('.house-plan-legend')).toContainText(copy('功能挂件', locale));
  await expect(page.locator('.house-plan-help')).toHaveText(copy('拖动功能挂件可自动贴墙，或用画墙工具划分房间。', locale));
  // Select the visible plaque icon without dragging it or committing a room change.
  const vision = page.locator('[data-station-id="vision"]');
  await vision.locator(':scope > g > rect').click();
  const inspector = page.locator('.house-plan-inspector');
  await expect(inspector.locator('strong')).toHaveText(copy('愿景任务板', locale));
  await expect(inspector.getByRole('combobox', { name: copy('所在墙面', locale), exact: true })).toBeVisible();
  const nudges = inspector.getByRole('group', { name: copy('沿墙移动', locale), exact: true });
  await expect(nudges.getByRole('button')).toHaveCount(4);
  const side = await vision.getAttribute('data-wall-side');
  const directions = side === 'north' || side === 'south' ? ['左', '右'] : ['上', '下'];
  for (const [index, amount] of [.5, .1, .1, .5].entries()) {
    const label = copy('沿墙向{p0}移动 {p1} 米', locale).replace('{p0}', copy(directions[index < 2 ? 0 : 1], locale)).replace('{p1}', String(amount));
    await expect(nudges.getByRole('button').nth(index)).toHaveAttribute('aria-label', label);
  }
  await expect(inspector.locator('small')).toContainText(copy('功能挂件挂在墙上，不占用地面。可按 0.1 或 0.5 米沿墙调整。', locale));
  await expect(page.locator('.house-plan-help')).toHaveText(copy('拖到另一面墙可换墙，松开保存；Esc 取消。', locale));
  if (locale === 'en') await expectEnglishInterface(page);
  expect(await roomSnapshot(page)).toBe(before);
}

for (const locale of ['en', 'ja'] as const) test(`${locale}: eight modules and mobile settings localize without changing stored IDs`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1200, height: 900 });
  await boot(page, locale);
  const modules = [['life', '愿景板'], ['goals', '今日手记'], ['shop', '家具商店'], ['furnish', '布置房间'], ['future', '未来的家'], ['archive', '生活档案'], ['gallery', '灵感小屋'], ['wallet', '零钱包'], ['settings', '设置']];
  for (const [route, title] of modules) {
    await navigate(page, route);
    if (route !== 'furnish') await expect(page.getByRole('dialog', { name: copy(title, locale), exact: true })).toBeVisible();
    if (route === 'shop') await expect(page.locator('.shop-short-card')).toHaveCount(12);
    if (route === 'furnish') await expectWallShortcuts(page, locale);
    if (route === 'archive') await expect(page.locator('.archive-chapter-card')).toHaveCount(1);
    if (route === 'gallery') await expect(page.locator('.inspiration-cover')).toHaveCount(3);
    if (route === 'wallet') await expect(page.locator('.wallet-balance-card')).toBeVisible();
    if (locale === 'en') await expectEnglishInterface(page);
  }
  // Collection IDs stay stable, while displayed labels and product names translate.
  await navigate(page, 'shop');
  await page.locator('.shop-filter-details > summary').click();
  await page.getByRole('combobox', { name: copy('家具系列', locale), exact: true }).selectOption('浴室与洗衣');
  await expect(page.locator('.shop-short-card')).toHaveCount(12);
  await page.getByRole('searchbox', { name: copy('搜索家具', locale), exact: true }).fill(locale === 'en' ? 'toilet' : 'トイレ');
  await expect(page.locator('.shop-short-card').first()).toBeVisible();
  const matchingNames = await page.locator('.shop-short-card h3').allTextContents();
  expect(matchingNames.length).toBeGreaterThan(0);
  if (locale === 'en') await expectEnglishInterface(page);
  // Saved gallery filters also survive switching the interface language.
  await navigate(page, 'gallery');
  await page.locator('.module-more > summary').click();
  await page.getByRole('combobox', { name: copy('生活方向', locale), exact: true }).selectOption('健康');
  await expect(page.locator('.inspiration-cover')).toHaveCount(1);
  await navigate(page, 'settings');
  await page.setViewportSize({ width: 390, height: 844 });
  const other: Locale = locale === 'en' ? 'ja' : 'en';
  await page.locator('.account-languages').getByRole('button', { name: other === 'en' ? 'EN' : '日本語', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', other === 'en' ? 'en-US' : 'ja-JP');
  await expect(page.getByRole('dialog', { name: copy('设置', other), exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  if (other === 'en') await expectEnglishInterface(page);
  await navigate(page, 'gallery');
  await expect(page.locator('.inspiration-cover')).toHaveCount(1);
  await page.locator('.module-more > summary').click();
  await expect(page.getByRole('combobox', { name: copy('生活方向', other), exact: true })).toHaveValue('健康');
  if (other === 'en') await expectEnglishInterface(page);
  const savedLocale = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    return (await db.preferences.get(meta.activeDatasetId)).locale;
  });
  expect(savedLocale).toBe(other);
  expect(errors).toEqual([]);
});


test('second-floor entry stays in view controls and opens the stairs tool without saving', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const locale = 'en';
  await boot(page, locale);
  const before = await roomSnapshot(page);
  const addFloor = page.getByRole('button', { name: copy('开启二层', locale), exact: true });
  await expect(addFloor).toHaveCount(0);
  const viewControls = page.getByRole('button', { name: copy('视角与楼层', locale), exact: true });
  await expect(viewControls).toHaveAttribute('aria-expanded', 'false');
  await viewControls.click();
  await expect(viewControls).toHaveAttribute('aria-expanded', 'true');
  await expect(addFloor).toBeVisible();
  await addFloor.click();
  await expect(page.locator('.furnish-workbench')).toHaveAttribute('data-tool', 'stairs');
  await expect(page.getByRole('navigation', { name: copy('布置工具', locale), exact: true }).getByRole('button', { name: copy('楼梯', locale), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: copy('楼梯方向', locale), exact: true })).toBeVisible();
  await expect(page.getByText(copy('添加楼梯将同时开启二层，应用前不会修改房屋。', locale), { exact: true })).toBeVisible();
  await expectEnglishInterface(page);
  expect(await roomSnapshot(page)).toBe(before);
  expect(errors).toEqual([]);
});

test('welcome language changes immediately, persists preferences and labels the first showroom entry', async ({ page }) => {
  await page.route('**/api/account/session', route => route.fulfill({ json: { configured: false, user: null } }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  const picker = page.locator('.welcome__languages select');
  for (const [locale, lang, entry] of [['ja', 'ja-JP', 'モデルルーム'], ['en', 'en-US', 'Showroom'], ['zh', 'zh-CN', '样板间']]) {
    await picker.selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('.welcome__enter span')).toHaveText(locale === 'zh' ? '进屋坐坐' : dictionary['进屋坐坐'][locale === 'en' ? 0 : 1]);
    await expect.poll(() => page.evaluate(async () => {
      const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
      const meta = await db.meta.get('singleton');
      return (await db.preferences.get(meta.activeDatasetId)).locale;
    })).toBe(locale);
    await page.reload();
    await expect(picker).toHaveValue(locale);
    await page.locator('.welcome__skip').click();
    const first = page.locator('.game-toolbar button').first();
    await expect(first).toHaveText(entry);
    await expect(first.locator('svg')).toHaveCount(1);
    await first.click();
    await expect(page).toHaveURL(/#\/showroom$/);
    await expect(page.locator('.showroom')).toBeVisible();
    await page.evaluate(() => { location.hash = '#/welcome'; });
    await expect(picker).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(picker).toBeInViewport();
  const brand = await page.locator('.welcome__header').boundingBox();
  const languages = await page.locator('.welcome__languages').boundingBox();
  expect(brand!.x + brand!.width).toBeLessThanOrEqual(languages!.x);
  await page.screenshot({ path: 'artifacts/welcome-language-mobile.png' });
});
