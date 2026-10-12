import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import type { BackupData } from '../../src/domain/backup';

test.use({ launchOptions: { args: ['--disable-webgl'] } });

async function blockCloudStorage(page: Page) {
  const requests: string[] = [];
  await page.route(/\/api\/account\/(data|history)(?:\?|$)/, async route => {
    requests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.fulfill({ status: 409, json: { error: 'Local storage only', code: 'local_storage_only' } });
  });
  return requests;
}

async function openSettings(page: Page) {
  await page.goto('/#/settings');
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings')).toBeVisible();
}

async function preferences(page: Page, accountId?: string) {
  return page.evaluate(async id => {
    const { LifeDB } = await import(new URL('/src/storage/db.ts', location.href).href);
    const database = new LifeDB(id ? `ideal-life-account-${encodeURIComponent(id)}` : 'ideal-life-v1');
    try {
      const meta = await database.meta.get('singleton');
      return { database: database.name, ...(await database.preferences.get(meta.activeDatasetId)) };
    } finally { database.close(); }
  }, accountId);
}

test('local-only direct play persists preferences and restores a downloaded backup without cloud requests', async ({ page }) => {
  const requests = await blockCloudStorage(page);
  await page.route('**/api/account/session', route => route.fulfill({ json: { configured: false, storage: 'local', user: null } }));
  await openSettings(page);
  await expect(page.locator('.login-page')).toHaveCount(0);
  await expect(page.locator('.account-settings')).toContainText('仅保存在当前浏览器');
  await expect(page.getByRole('button', { name: '立即同步', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '最近同步记录', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '返回登录页', exact: true })).toHaveCount(0);
  await page.locator('.account-settings .character-card').nth(1).click();
  await expect.poll(async () => (await preferences(page)).character).toBe('female');
  await page.reload();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings .character-card').nth(1)).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: /备份与恢复/ }).click();
  await expect(page.locator('.settings-short')).toContainText('记录会自动保存在当前浏览器');
  await expect(page.locator('.settings-short')).not.toContainText('登录后通过账户同步');
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('button', { name: /下载备份 ZIP/ }).click();
  const download = await downloadReady;
  const backupPath = await download.path();
  expect(backupPath).not.toBeNull();

  await page.reload();
  await page.locator('.welcome__skip').click();
  await page.locator('.account-settings .character-card').nth(0).click();
  await expect.poll(async () => (await preferences(page)).character).toBe('male');
  await page.getByRole('button', { name: /备份与恢复/ }).click();
  await page.getByRole('button', { name: /恢复备份/ }).click();
  await page.locator('input[type="file"]').setInputFiles(backupPath!);
  await expect(page.getByRole('heading', { name: '备份检查通过' })).toBeVisible();
  const restored = page.waitForEvent('load');
  await page.getByRole('button', { name: '确认替换并恢复', exact: true }).click();
  await restored;
  await page.locator('.welcome__skip').click();
  await expect.poll(async () => (await preferences(page)).character).toBe('female');
  expect(requests).toEqual([]);
});

test('Google identities keep separate local records without sync controls or account uploads', async ({ page }) => {
  const requests = await blockCloudStorage(page);
  let userId: string | null = 'a';
  await page.route('**/api/account/session', route => route.fulfill({ json: {
    configured: true, storage: 'local', csrfToken: 'local-mode-test-csrf',
    user: userId ? { id: userId, name: `Person ${userId}`, email: `${userId}@example.test` } : null,
  } }));
  await page.route('**/api/account/logout', async route => { userId = null; await route.fulfill({ json: { ok: true } }); });
  await openSettings(page);
  await expect(page.locator('.account-settings')).toContainText('Person a');
  await expect(page.locator('.account-settings')).toContainText('仅保存在当前浏览器');
  await page.locator('.account-settings .character-card').nth(1).click();
  await page.locator('.account-settings').getByRole('button', { name: 'EN', exact: true }).click();
  await expect.poll(async () => {
    const value = await preferences(page, 'a');
    return { character: value.character, locale: value.locale };
  }).toEqual({ character: 'female', locale: 'en' });
  await expect(page.getByRole('button', { name: 'Sync now', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recent sync history', exact: true })).toHaveCount(0);
  await page.locator('.account-settings-actions').getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.login-page')).toBeVisible();
  await expect(page.locator('.login-card-description')).toContainText('stay on this device');

  userId = 'b';
  await page.reload();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('.account-settings')).toContainText('Person b');
  await page.locator('.account-settings .character-card').nth(0).click();
  await page.locator('.account-settings').getByRole('button', { name: '日本語', exact: true }).click();
  await expect.poll(async () => {
    const value = await preferences(page, 'b');
    return { character: value.character, locale: value.locale };
  }).toEqual({ character: 'male', locale: 'ja' });
  userId = 'a';
  await page.reload();
  await page.locator('.welcome__skip').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.locator('.account-settings .character-card').nth(1)).toHaveAttribute('aria-pressed', 'true');
  expect((await preferences(page, 'a')).database).not.toBe((await preferences(page, 'b')).database);
  expect(requests).toEqual([]);
});

test('manual backup link saves intact account records and image bytes when automatic downloads are blocked', async ({ page }) => {
  await page.addInitScript(() => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      // Reproduce a browser host that drops programmatic download clicks.
      if (!this.download) click.call(this);
    };
  });
  await page.route('**/api/account/session', route => route.fulfill({ json: {
    configured: true, storage: 'local', csrfToken: 'backup-link-test',
    user: { id: 'backup-owner', name: 'Backup owner', email: 'backup@example.test' },
  } }));
  const cloudRequests = await blockCloudStorage(page);
  await openSettings(page);
  await page.locator('.account-settings .character-card').nth(1).click();
  await expect.poll(async () => (await preferences(page, 'backup-owner')).character).toBe('female');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lN8AAAAASUVORK5CYII=';
  const seeded = await page.evaluate(async encoded => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const imageId = crypto.randomUUID();
    await db.transaction('rw', db.meta, db.chapters, db.images, async () => {
      await db.images.put({ id: imageId, datasetId: meta.activeDatasetId, kind: 'thumbnail', mimeType: 'image/png',
        blob: new Blob([bytes], { type: 'image/png' }), size: bytes.length, createdAt: new Date().toISOString() });
      await db.chapters.update(meta.currentChapterId, { title: 'Manual backup keeps my home', coverImageId: imageId });
      await db.meta.update('singleton', { revision: meta.revision + 1 });
    });
    return { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, imageId };
  }, png);
  await page.getByRole('button', { name: /备份与恢复/ }).click();
  await page.clock.install();
  let automaticDownloads = 0;
  page.on('download', () => { automaticDownloads++; });
  await page.getByRole('button', { name: /下载备份 ZIP/ }).click();
  const saveLink = page.getByRole('link', { name: '保存备份 ZIP', exact: true });
  await expect(saveLink).toBeVisible();
  await expect(saveLink).toHaveAttribute('href', /^data:application\/zip;base64,/);
  await expect(page.getByRole('status')).toContainText('备份已生成');
  await page.clock.fastForward(2_000);
  expect(automaticDownloads).toBe(0);
  const downloadReady = page.waitForEvent('download');
  await saveLink.click();
  const download = await downloadReady;
  const path = await download.path();
  expect(path).not.toBeNull();
  const archive = await JSZip.loadAsync(await readFile(path!));
  const raw = await archive.file('data.json')!.async('string');
  const data = JSON.parse(raw) as BackupData;
  const manifest = JSON.parse(await archive.file('manifest.json')!.async('string'));
  expect(data.meta.activeDatasetId).toBe(seeded.datasetId);
  expect(data.chapters.find(chapter => chapter.id === seeded.chapterId)).toMatchObject({ title: 'Manual backup keeps my home', coverImageId: seeded.imageId });
  expect(data.preferences?.find(preference => preference.datasetId === seeded.datasetId)?.character).toBe('female');
  expect(manifest.dataSha256).toBe(createHash('sha256').update(raw).digest('hex'));
  expect(await archive.file(`images/${seeded.imageId}.bin`)!.async('nodebuffer')).toEqual(Buffer.from(png, 'base64'));
  expect(cloudRequests).toEqual([]);
});
