import { test, expect, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const screenshotDir = 'artifacts/redesign-ui';
async function boot(page: Page, route = 'space') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ status: path === '/api/account/session' || path === '/api/health' ? 200 : 503, json: path === '/api/account/session' ? { configured: false, user: null } : path === '/api/health' ? { aiConfigured: false, models: {} } : { error: 'UI tests do not call AI.' } });
  });
  await page.goto(`/#/${route}`);
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await expect(page.locator('.welcome[data-assets-ready="true"][data-room-ready="true"]')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}
async function navigate(page: Page, route: string) { await page.evaluate(route => { location.hash = `#/${route}`; }, route); }
for (const width of [1440, 1280, 390, 320]) test(`${width}px eight entries and settings stay within the viewport`, async ({ page }) => {
  const height = width === 1440 ? 1000 : width === 1280 ? 800 : width === 390 ? 844 : 740;
  const mobile = width < 760;
  await page.setViewportSize({ width, height });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mkdir(screenshotDir, { recursive: true }); await boot(page);
  await expect(page.getByRole('navigation', { name: '房间中的模块入口' }).getByRole('button')).toHaveCount(9);
  const accountBox = await page.locator('.account-indicator').boundingBox();
  const photoBox = await page.getByRole('button', { name: '拍照', exact: true }).boundingBox();
  expect(accountBox).not.toBeNull(); expect(photoBox).not.toBeNull();
  expect(accountBox!.x < photoBox!.x + photoBox!.width && accountBox!.x + accountBox!.width > photoBox!.x && accountBox!.y < photoBox!.y + photoBox!.height && accountBox!.y + accountBox!.height > photoBox!.y).toBe(false);

  await page.screenshot({ path: `${screenshotDir}/room-${width}.png` });
  const modules = [['life','愿景板'],['goals','今日手记'],['shop','家具商店'],['furnish','布置房间'],['future','未来的家'],['archive','生活档案'],['gallery','灵感小屋'],['wallet','零钱包'],['settings','设置']];
  for (const [route, title] of modules) {
    await navigate(page, route);
    if (route === 'furnish') await expect(page.getByRole('region', { name: '布置工作台' })).toBeVisible();
    else await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
    if (route === 'shop') await expect(page.locator('.shop-short-card')).toHaveCount(mobile ? 6 : 12);
    if (route === 'settings') await expect(page.locator('.settings-menu > button')).toHaveCount(4);
    if (route === 'wallet') await expect(page.locator('.wallet-balance-card')).toBeVisible();
    if (route === 'gallery') await expect(page.locator('.inspiration-cover')).toHaveCount(3);
    if (route === 'archive') await expect(page.locator('.archive-chapter-card')).toHaveCount(1);
    await page.waitForTimeout(250);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (route !== 'furnish') {
      const box = (await page.locator('.module-shell').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      expect(box.height).toBeLessThanOrEqual((mobile ? height : height * .85) + 1);
    }
    await page.screenshot({ path: `${screenshotDir}/${route}-${width}.png` });
  }
  expect(errors).toEqual([]);
});
test('wallet draft survives return, edits in place, and real money stays separate', async ({ page }) => {
  await boot(page, 'wallet');
  await page.getByRole('button', { name: '＋ 记一笔', exact: true }).click();
  await page.getByLabel('金额（元）', { exact: true }).fill('36.50');
  await page.getByLabel('备注（选填）', { exact: true }).fill('界面测试午饭');
  await navigate(page, 'space'); await navigate(page, 'wallet');
  await page.getByRole('button', { name: '继续记账草稿', exact: true }).click();
  await expect(page.getByLabel('金额（元）', { exact: true })).toHaveValue('36.50');
  await page.getByRole('button', { name: '保存账目', exact: true }).click();
  await page.getByRole('button', { name: /界面测试午饭/ }).click();
  await page.getByRole('button', { name: '编辑账目', exact: true }).click();
  await page.getByLabel('金额（元）', { exact: true }).fill('40');
  await page.getByRole('button', { name: '保存账目', exact: true }).click();
  const result = await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return { entries: await db.pocketEntries.toArray(), wallets: await db.wallets.toArray() }; });
  expect(result.entries).toHaveLength(1); expect(result.entries[0].amountCents).toBe(4000); expect(result.wallets[0].spendable).toBe(300);
});
test('purchase moves directly into selected placement; photos return to future with source selected', async ({ page }) => {
  await boot(page, 'shop');
  await page.getByRole('button', { name: '购买好眠小床', exact: true }).click();
  await expect(page.getByRole('button', { name: '立即摆放', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '立即摆放', exact: true }).click();
  await expect(page).toHaveURL(/#\/furnish$/);
  await expect(page.getByRole('region', { name: '布置工作台' })).toBeVisible();
  await navigate(page, 'future'); await page.getByRole('button', { name: '去拍新照片', exact: true }).click();
  await expect(page.getByLabel('房间取景', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: '房间中的模块入口' })).toHaveCount(0);
  await page.getByRole('button', { name: '拍摄照片', exact: true }).click();
  await page.getByLabel('照片名称').fill('选中的新角度');
  await page.getByRole('button', { name: '保存照片', exact: true }).click();
  await expect(page).toHaveURL(/#\/future$/);
  await expect(page.locator('.future-sources button[aria-pressed=true]')).toContainText('选中的新角度');
  await page.screenshot({ path: `${screenshotDir}/photo-return-future.png` });
});
test('new chapter resumes its five-step draft and enters the new interior directly', async ({ page }) => {
  await boot(page, 'archive');
  await page.getByRole('button', { name: '开启新篇章', exact: true }).click();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByLabel('篇章名称', { exact: true }).fill('慢慢向前');
  await navigate(page, 'space'); await navigate(page, 'archive');
  await page.getByRole('button', { name: '开启新篇章', exact: true }).click();
  await expect(page.getByLabel('篇章名称', { exact: true })).toHaveValue('慢慢向前');
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '确认开启新篇章', exact: true }).click();
  await expect(page).toHaveURL(/#\/space$/);
  await expect(page.locator('.room-scene-heading')).toContainText('慢慢向前');
  await expect(page.locator('.welcome')).toHaveCount(0);
  const result = await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return { chapters: await db.chapters.toArray(), photos: await db.roomPhotos.count(), drafts: await db.drafts.where('kind').equals('chapter').count() }; });
  expect(result.chapters).toHaveLength(2); expect(result.photos).toBe(1); expect(result.drafts).toBe(0);
});
test('inspiration favorites are local and bringing text opens a vision draft', async ({ page }) => {
  await boot(page, 'gallery');
  await page.getByRole('button', { name: '查看让身体慢慢舒展的家', exact: true }).click();
  await page.getByRole('button', { name: '收藏', exact: true }).click();
  await page.getByRole('button', { name: '带走灵感', exact: true }).click();
  await page.getByRole('textbox', { name: '想带到愿景板的话', exact: true }).fill('窗边留一个阅读与伸展的角落');
  await page.getByRole('button', { name: '带入愿景草稿', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '愿景板', exact: true })).toBeVisible();
  const records = await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return { favorites: await db.favorites.toArray(), drafts: await db.drafts.where('kind').equals('inspiration').toArray(), profiles: await db.profiles.count() }; });
  expect(records.favorites).toHaveLength(1); expect(records.drafts[0].data.text).toBe('窗边留一个阅读与伸展的角落'); expect(records.profiles).toBe(0);
});

test('wallet keeps new and per-record drafts separate and returns to the originating ledger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await boot(page, 'wallet');
  const ids = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { addPocketEntry } = await import(new URL('/src/domain/pocket-wallet.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    const a = await addPocketEntry({ datasetId: meta.activeDatasetId, type: 'expense', amount: '10', category: '餐饮', note: '账目甲', date: '2026-10-11', operationId: 'draft-a' });
    const b = await addPocketEntry({ datasetId: meta.activeDatasetId, type: 'expense', amount: '20', category: '餐饮', note: '账目乙', date: '2026-10-11', operationId: 'draft-b' });
    return { datasetId: meta.activeDatasetId, a: a.entry.id, b: b.entry.id };
  });
  await page.getByRole('button', { name: '＋ 记一笔', exact: true }).click();
  await page.getByLabel('金额（元）', { exact: true }).fill('11');
  await page.getByLabel('备注（选填）', { exact: true }).fill('新账目还没保存');
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByRole('button', { name: '全部账目', exact: true }).click();
  await page.getByRole('button', { name: '全部时间', exact: true }).click();
  await page.getByRole('button', { name: /账目甲/ }).click();
  await page.getByRole('button', { name: '编辑账目', exact: true }).click();
  await page.getByLabel('金额（元）', { exact: true }).fill('13');
  await expect(page.getByText('修改后记账结余：¥-33.00', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.getByRole('heading', { name: '账目详情', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.getByRole('heading', { name: '生活小账本', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /账目乙/ }).click();
  await page.getByRole('button', { name: '编辑账目', exact: true }).click();
  await page.getByLabel('金额（元）', { exact: true }).fill('17');
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByRole('button', { name: /账目甲/ }).click();
  await page.getByRole('button', { name: '编辑账目', exact: true }).click();
  await expect(page.getByLabel('金额（元）', { exact: true })).toHaveValue('13');
  await page.getByRole('button', { name: '保存账目', exact: true }).click();
  await expect(page.getByRole('heading', { name: '账目详情', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.getByRole('heading', { name: '生活小账本', exact: true })).toBeVisible();
  const records = await page.evaluate(async ids => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return { saved: await db.pocketEntries.get(ids.a), fresh: await db.drafts.get(`pocket-entry:${ids.datasetId}:new`), other: await db.drafts.get(`pocket-entry:${ids.datasetId}:${ids.b}`), submitted: await db.drafts.get(`pocket-entry:${ids.datasetId}:${ids.a}`) }; }, ids);
  expect(records.saved.amountCents).toBe(1300); expect(records.fresh.data.amount).toBe('11'); expect(records.other.data.amount).toBe('17'); expect(records.submitted).toBeUndefined();
});

test('each inspiration keeps its own draft and the vision round trip preserves filters and detail', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await boot(page, 'gallery');
  await page.getByRole('button', { name: '查看让身体慢慢舒展的家', exact: true }).click();
  await page.getByRole('button', { name: '带走灵感', exact: true }).click();
  await page.getByRole('textbox', { name: '想带到愿景板的话', exact: true }).fill('健康示例的独立草稿');
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByRole('button', { name: '查看每天都能安静阅读的家', exact: true }).click();
  await page.getByRole('button', { name: '带走灵感', exact: true }).click();
  await page.getByRole('textbox', { name: '想带到愿景板的话', exact: true }).fill('阅读示例的独立草稿');
  await navigate(page, 'space'); await navigate(page, 'gallery');
  await expect(page.getByRole('textbox', { name: '想带到愿景板的话', exact: true })).toHaveValue('阅读示例的独立草稿');
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByText('筛选', { exact: true }).click();
  await page.getByRole('combobox', { name: '生活方向', exact: true }).selectOption('健康');
  await page.getByRole('button', { name: '☆ 收藏', exact: true }).click();
  await page.getByRole('button', { name: '已收藏 · 1', exact: true }).click();
  await page.getByRole('button', { name: '查看让身体慢慢舒展的家', exact: true }).click();
  await page.getByRole('button', { name: '带走灵感', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '想带到愿景板的话', exact: true })).toHaveValue('健康示例的独立草稿');
  await page.getByRole('button', { name: '带入愿景草稿', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '愿景板', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '灵感小屋', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '让身体慢慢舒展的家', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.getByRole('button', { name: '已收藏 · 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByText('筛选', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: '生活方向', exact: true })).toHaveValue('健康');
  await expect(page.locator('.inspiration-cover')).toHaveCount(1);
});

test('mobile shop detail and purchase returns restore the same list position', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await boot(page, 'shop');
  const body = page.locator('.module-shell__body');
  const preview = page.getByRole('button', { name: '查看成长书架详情', exact: true });
  await preview.scrollIntoViewIfNeeded();
  const firstPosition = await body.evaluate(element => element.scrollTop);
  await preview.click();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.locator('.shop-short-card')).toHaveCount(6);
  await expect.poll(async () => Math.abs(await body.evaluate(element => element.scrollTop) - firstPosition)).toBeLessThanOrEqual(2);
  const buy = page.getByRole('button', { name: '购买圆角餐桌', exact: true });
  await buy.scrollIntoViewIfNeeded();
  const purchasePosition = await body.evaluate(element => element.scrollTop);
  await buy.click();
  await expect(page.getByRole('button', { name: '立即摆放', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '家具商店', exact: true })).toBeVisible();
  await expect(page.locator('.shop-short-card')).toHaveCount(6);
  await expect.poll(async () => Math.abs(await body.evaluate(element => element.scrollTop) - purchasePosition)).toBeLessThanOrEqual(2);
});

test('archive shows the confirmed historical vision and read-only inheritance without changing current records', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await boot(page, 'archive');
  const expected = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { startNewChapter } = await import(new URL('/src/domain/chapters.ts', location.href).href);
    const meta = await db.meta.get('singleton'), room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first();
    const oldChapter = await db.chapters.get(meta.currentChapterId), now = new Date().toISOString();
    await db.profiles.add({ id: 'archive-vision', datasetId: meta.activeDatasetId, chapterId: room.chapterId, directions: ['学习'], description: '', background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', idealSummary: '已确认的愿景：每天安静阅读，也照顾好身体。', horizonYears: 2, updatedAt: now });
    await db.goals.add({ id: 'archive-reading-goal', datasetId: meta.activeDatasetId, chapterId: room.chapterId, sourceId: 'archive-reading-goal', title: '继续阅读的目标', direction: '学习', importance: 3, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    for (let index = 0; index < 10; index++) await db.items.add({ id: `archive-plant-${index}`, datasetId: meta.activeDatasetId, chapterId: room.chapterId, catalogId: 'cactus', purchaseOperationId: `archive-purchase-${index}`, state: 'inventory', acquiredAt: now });
    const result = await startNewChapter({ fromChapterId: room.chapterId, expectedRoomRevision: room.revision, operationId: 'archive-reading-transition', selectedItemIds: ['archive-plant-0'], selectedGoalIds: ['archive-reading-goal'], title: '新的阅读篇章', directions: [], description: '', roomImage: new Blob([new Uint8Array(300)], { type: 'image/png' }) });
    return { oldTitle: oldChapter.title, currentChapterId: result.chapterId, summary: '已确认的愿景：每天安静阅读，也照顾好身体。' };
  });
  await expect(page.locator('.archive-chapter-card')).toHaveCount(2);
  await page.locator('.archive-chapter-card').filter({ hasText: expected.oldTitle }).click();
  await expect(page.getByText(expected.summary, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看当时愿景', exact: true }).click();
  await expect(page.getByRole('heading', { name: '当时的愿景', exact: true })).toBeVisible();
  await expect(page.getByText(expected.summary, { exact: true })).toBeVisible();
  await expect(page.locator('.archive-short textarea, .archive-short input')).toHaveCount(0);
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await page.getByRole('button', { name: '查看继承记录', exact: true }).click();
  await expect(page.getByRole('heading', { name: '篇章继承', exact: true })).toBeVisible();
  await expect(page.getByText('物品 · 晴天仙人掌', { exact: true })).toBeVisible();
  await expect(page.getByText('目标 · 继续阅读的目标', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上一级', exact: true }).click();
  await expect(page.getByRole('button', { name: '回顾', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const after = await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); return { current: (await db.meta.get('singleton')).currentChapterId, transitions: await db.transitions.count(), photos: await db.roomPhotos.count() }; });
  expect(after).toEqual({ current: expected.currentChapterId, transitions: 1, photos: 1 });
});
