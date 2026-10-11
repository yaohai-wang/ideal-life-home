import { test, expect, type Page } from '@playwright/test';
import type { AccountDocument, AccountSnapshot } from '../../src/account/snapshot';

// Account navigation must also work on devices without WebGL. Scene rendering
// has its own suite; this avoids GPU contention while testing persistence.
test.use({ launchOptions: { args: ['--disable-webgl'] } });

async function unconfiguredSession(page: Page) {
  await page.route('**/api/account/session', route => route.fulfill({ json: { configured: false, user: null } }));
}

async function enterLocalSettings(page: Page) {
  await page.goto('/#/settings');
  await expect(page.locator('.login-page')).toBeVisible();
  await page.locator('.local-login').click();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings')).toBeVisible();
}

async function preferences(page: Page, accountId?: string) {
  return page.evaluate(async id => {
    const { LifeDB } = await import(new URL('/src/storage/db.ts', location.href).href);
    const database = new LifeDB(id ? `ideal-life-account-${encodeURIComponent(id)}` : 'ideal-life-v1');
    try {
      const meta = await database.meta.get('singleton');
      return { datasetId: meta.activeDatasetId, database: database.name, ...(await database.preferences.get(meta.activeDatasetId)) };
    } finally { database.close(); }
  }, accountId);
}

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const viewportWidth = page.viewportSize()!.width;
  for (const selector of ['.login-header', '.login-card', '.google-login', '.local-login']) {
    const bounds = await page.locator(selector).boundingBox();
    expect(bounds, selector).not.toBeNull();
    expect(bounds!.x, selector).toBeGreaterThanOrEqual(-1);
    expect(bounds!.x + bounds!.width, selector).toBeLessThanOrEqual(viewportWidth + 1);
  }
}

test('login translates in three languages, selects either generated avatar, and explains unavailable Google login', async ({ page }) => {
  await unconfiguredSession(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '欢迎来到你的小屋' })).toBeVisible();
  await expect(page.locator('.google-login')).toBeDisabled();
  await expect(page.getByText('Google 登录待配置。现在可以先体验本地版本。')).toBeVisible();
  const cards = page.locator('.character-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => page.locator('.character-card img').evaluateAll(images => images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true);
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your little home awaits' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '日本語', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'あなたの小さな家へようこそ' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja-JP');
  await page.getByRole('button', { name: '中文', exact: true }).click();
  await page.screenshot({ path: 'artifacts/account-ui-login-desktop.png', fullPage: true });
});

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 740 }]) {
  test(`login has no horizontal overflow in all languages at ${viewport.width}px`, async ({ page }) => {
    await unconfiguredSession(page);
    await page.setViewportSize(viewport);
    await page.goto('/');
    for (const language of ['中文', 'EN', '日本語']) {
      await page.getByRole('button', { name: language, exact: true }).click();
      await expect(page.locator('.login-card')).toBeVisible();
      await noHorizontalOverflow(page);
    }
    await page.locator('.character-card').nth(1).click();
    await page.screenshot({ path: `artifacts/account-ui-login-${viewport.width}.png`, fullPage: true });
  });
}

test('guest preferences persist through reload and settings can return to the login screen', async ({ page }) => {
  await unconfiguredSession(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.locator('.character-card').nth(1).click();
  await page.locator('.local-login').click();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings')).toBeVisible();
  await expect(page.locator('.account-settings .character-card').nth(1)).toHaveAttribute('aria-pressed', 'true');
  const first = await preferences(page);
  expect(first).toMatchObject({ character: 'female', locale: 'en' });

  await page.locator('.account-settings').getByRole('button', { name: '日本語', exact: true }).click();
  await page.locator('.account-settings .character-card').nth(0).click();
  await expect.poll(async () => {
    const value = await preferences(page);
    return { character: value.character, locale: value.locale };
  }).toEqual({ character: 'male', locale: 'ja' });
  expect(await page.evaluate(async () => (await import(new URL('/src/features/characters/character-state.ts', location.href).href)).getCharacter())).toBe('male');
  await page.locator('.module-shell__return').click();
  await expect(page.locator('.account-settings')).toHaveCount(0);
  await page.locator('.account-indicator').click();
  await expect(page.locator('.account-settings')).toBeVisible();
  await expect(page.locator('.account-settings .character-card').nth(0)).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja-JP');
  await expect(page.locator('.login-page')).toHaveCount(0);
  expect(await preferences(page)).toMatchObject({ datasetId: first.datasetId, character: 'male', locale: 'ja' });
  await expect(page.locator('.account-settings .character-card').nth(0)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.account-settings-actions .button').last().click();
  await expect(page.locator('.login-page')).toBeVisible();
  await expect(page.locator('.local-login')).toBeVisible();
});

test('mocked signed-in accounts hydrate and save separate character and language preferences', async ({ page }) => {
  let userId: string | null = null;
  const documents = new Map<string, AccountDocument>();
  await page.route('**/api/account/session', route => route.fulfill({ json: {
    configured: true,
    user: userId ? { id: userId, name: `Person ${userId}`, email: `${userId}@example.test` } : null,
    csrfToken: 'browser-test-csrf',
  } }));
  await page.route('**/api/account/logout', async route => { userId = null; await route.fulfill({ json: { ok: true } }); });
  await page.route('**/api/account/data', async route => {
    if (!userId) { await route.fulfill({ status: 401, json: { error: 'Unauthenticated' } }); return; }
    const existing = documents.get(userId) ?? { snapshot: null, revision: 0, updatedAt: null };
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { baseRevision: number; snapshot: AccountSnapshot };
      if (body.baseRevision !== existing.revision) { await route.fulfill({ status: 409, json: { error: 'Conflict' } }); return; }
      documents.set(userId, { snapshot: body.snapshot, revision: existing.revision + 1, updatedAt: new Date().toISOString() });
    }
    await route.fulfill({ json: documents.get(userId) ?? existing });
  });
  await enterLocalSettings(page);
  const seed = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { readAccountSnapshot } = await import(new URL('/src/account/snapshot.ts', location.href).href);
    return readAccountSnapshot(db);
  }) as AccountSnapshot;
  for (const [id, character, locale] of [['a', 'female', 'en'], ['b', 'male', 'ja']] as const) {
    const snapshot = structuredClone(seed);
    snapshot.tables.preferences[0] = { ...snapshot.tables.preferences[0], character, locale };
    documents.set(id, { snapshot, revision: 1, updatedAt: '2026-10-11T00:00:00.000Z' });
  }

  userId = 'a';
  await page.reload();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings')).toContainText('Person a');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.locator('.account-settings .character-card').nth(1)).toHaveAttribute('aria-pressed', 'true');
  const accountA = await preferences(page, 'a');
  await page.locator('.account-settings .character-card').nth(0).click();
  await expect.poll(() => documents.get('a')?.snapshot?.tables.preferences[0]?.character).toBe('male');
  await page.locator('.account-settings-actions').getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.login-page')).toBeVisible();

  userId = 'b';
  await page.reload();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings')).toContainText('Person b');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja-JP');
  const accountB = await preferences(page, 'b');
  expect(accountB.database).not.toBe(accountA.database);
  expect(accountB).toMatchObject({ character: 'male', locale: 'ja' });
  expect(await preferences(page, 'a')).toMatchObject({ character: 'male', locale: 'en' });
  expect(documents.get('a')?.snapshot?.tables.preferences[0]).toMatchObject({ character: 'male', locale: 'en' });
});
