import { test, expect } from './fixtures';

async function seedAction(page: import('@playwright/test').Page, reward = 100) {
  await page.evaluate(async (points) => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    if (!meta) throw new Error('没有当前章节');
    const now = new Date().toISOString();
    const goalId = crypto.randomUUID();
    const taskId = crypto.randomUUID();
    await db.goals.add({ id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: '每天更健康', direction: '健康', importance: 4, urgency: 3, difficulty: 2, status: 'active', createdAt: now });
    await db.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title: '去公园散步', kind: 'once', reward: points, status: 'active', createdAt: now });
  }, reward);
}

async function isoPosition(page: import('@playwright/test').Page, x: number, y: number) {
  return page.evaluate(async ({ x, y }) => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { roomMetrics, roomPoint } = await import(new URL('/src/room/draw.ts', location.href).href);
    const room = (await db.rooms.toArray())[0];
    const canvas = document.querySelector('.room-canvas') as HTMLCanvasElement;
    const bounds = canvas.getBoundingClientRect();
    const point = roomPoint(room, x, y);
    const metrics = roomMetrics(room);
    return { x: point.x / metrics.width * bounds.width, y: point.y / metrics.height * bounds.height };
  }, { x, y });
}

test('P4 完成行动、购买、键盘坐标布置、保存及 PNG 下载', async ({ page }) => {
  await page.goto('/#/space');
  await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible();
  await seedAction(page);
  await expect(page.getByText('去公园散步')).toBeVisible();
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.getByText('可用积分').locator('strong')).toHaveText('100');
  await page.getByRole('button', { name: '打开商店' }).click();
  const shop = page.getByRole('dialog', { name: '物品商店' });
  await expect(shop).toBeVisible();
  await shop.getByRole('button', { name: '植物' }).click();
  await expect(shop.getByRole('article').filter({ hasText: '慢长蕨叶' })).toContainText('已拥有 0 件');
  await expect(shop.getByRole('article').filter({ hasText: '慢长蕨叶' })).toContainText('购买后可用 70');
  await shop.getByRole('article').filter({ hasText: '慢长蕨叶' }).getByRole('button', { name: '购买' }).click();
  await expect(shop.getByText('可用积分：')).toContainText('70');
  await shop.getByRole('button', { name: '关闭商店' }).click();
  await page.getByRole('button', { name: '布置房间' }).click();
  await page.getByRole('button', { name: /慢长蕨叶/ }).click();
  await page.getByRole('spinbutton', { name: 'X 坐标' }).fill('3');
  await page.getByRole('spinbutton', { name: 'Y 坐标' }).fill('4');
  await page.getByRole('button', { name: '放到坐标' }).click();
  await expect(page.getByText('1 件物品正在房间里')).toBeVisible();
  await page.getByRole('button', { name: '保存布置' }).click();
  await expect(page.getByRole('status')).toHaveText('房间已保存。');
  await page.reload();
  await expect(page.getByText('1 件物品正在房间里')).toBeVisible();
  const saved = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const item = (await db.items.toArray())[0];
    const wallet = (await db.wallets.toArray())[0];
    return { state: item.state, x: item.x, y: item.y, growth: wallet.lifetimeGrowth, spendable: wallet.spendable };
  });
  expect(saved).toEqual({ state: 'placed', x: 3, y: 4, growth: 100, spendable: 70 });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载房间图片' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^我的像素房间-.*\.png$/);
  const bytes = await import('node:fs/promises').then(async (fs) => fs.readFile(await download.path()));
  expect(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
  expect(bytes.length).toBeGreaterThan(1000);
});

test('P4 非法重叠被拒绝，撤销和取消不会污染已保存房间', async ({ page }) => {
  await page.goto('/#/space');
  await seedAction(page);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await page.getByRole('button', { name: '打开商店' }).click();
  const shop = page.getByRole('dialog', { name: '物品商店' });
  await shop.getByRole('button', { name: '植物' }).click();
  await shop.getByRole('article').filter({ hasText: '慢长蕨叶' }).getByRole('button', { name: '购买' }).click();
  await shop.getByRole('article').filter({ hasText: '晴天仙人掌' }).getByRole('button', { name: '购买' }).click();
  await shop.getByRole('button', { name: '关闭商店' }).click();
  await page.getByRole('button', { name: '布置房间' }).click();
  await page.getByRole('button', { name: /慢长蕨叶/ }).click();
  await page.getByRole('button', { name: '放到坐标' }).click();
  await page.getByRole('button', { name: /晴天仙人掌/ }).click();
  await page.getByRole('button', { name: '放到坐标' }).click();
  await expect(page.getByRole('alert')).toContainText('这个位置已有其他物品');
  await page.getByRole('spinbutton', { name: 'X 坐标' }).fill('2');
  await page.getByRole('button', { name: '放到坐标' }).click();
  await expect(page.getByText('2 件物品正在房间里')).toBeVisible();
  await page.getByRole('button', { name: '撤销一步' }).click();
  await expect(page.getByText('1 件物品正在房间里')).toBeVisible();
  await page.getByRole('button', { name: '取消布置' }).click();
  await expect(page.getByText('0 件物品正在房间里')).toBeVisible();
  await page.reload();
  const states = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return (await db.items.toArray()).map((item: { state: string }) => item.state);
  });
  expect(states).toEqual(['inventory', 'inventory']);
});

test('P4 点击方格与方向键摆放，墙纸地板独立应用且件数不变', async ({ page }) => {
  await page.goto('/#/space');
  await seedAction(page);
  await seedAction(page);
  await page.getByRole('button', { name: '完成', exact: true }).first().click();
  await page.getByRole('button', { name: '完成', exact: true }).first().click();
  await page.getByRole('button', { name: '打开商店' }).click();
  const shop = page.getByRole('dialog', { name: '物品商店' });
  await shop.getByRole('button', { name: '植物' }).click();
  await shop.getByRole('article').filter({ hasText: '慢长蕨叶' }).getByRole('button', { name: '购买' }).click();
  await shop.getByRole('button', { name: '墙纸' }).click();
  await shop.getByRole('article').filter({ hasText: '晴空墙纸' }).getByRole('button', { name: '购买' }).click();
  await shop.getByRole('button', { name: '地板' }).click();
  await shop.getByRole('article').filter({ hasText: '橡木地板' }).getByRole('button', { name: '购买' }).click();
  await shop.getByRole('button', { name: '关闭商店' }).click();
  await page.getByRole('button', { name: '布置房间' }).click();
  await page.getByRole('button', { name: /晴空墙纸/ }).click();
  await page.getByRole('button', { name: '应用到房间' }).click();
  await expect(page.getByRole('button', { name: /晴空墙纸.*已使用/ })).toBeVisible();
  await page.getByRole('button', { name: /橡木地板/ }).click();
  await page.getByRole('button', { name: '应用到房间' }).click();
  await expect(page.getByRole('button', { name: /橡木地板.*已使用/ })).toBeVisible();
  await page.getByRole('button', { name: /慢长蕨叶/ }).click();
  const canvas = page.getByRole('img', { name: /当前像素房间/ });
  const firstCell = await isoPosition(page, 2.5, 4.5);
  await canvas.click({ position: firstCell });
  await expect(page.getByText('1 件物品正在房间里')).toBeVisible();
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await canvas.dragTo(canvas, { sourcePosition: await isoPosition(page, 3.5, 4.5), targetPosition: await isoPosition(page, 5.5, 6.5) });
  await page.getByRole('button', { name: '保存布置' }).click();
  await expect(page.getByRole('status')).toHaveText('房间已保存。');
  await page.reload();
  const persisted = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const items = await db.items.toArray();
    const room = (await db.rooms.toArray())[0];
    return { count: items.length, wall: !!room.wallItemId, floor: !!room.floorItemId, states: items.map((item: { catalogId: string; state: string }) => [item.catalogId, item.state]), plant: items.find((item: { catalogId: string }) => item.catalogId === 'fern') };
  });
  expect(persisted.count).toBe(3);
  expect(persisted).toMatchObject({ wall: true, floor: true });
  expect(persisted.plant).toMatchObject({ state: 'placed', x: 5, y: 6 });
});

test('P4 离开未保存的布置时可继续、保存或放弃', async ({ page }) => {
  await page.goto('/#/space');
  await page.getByRole('button', { name: '布置房间' }).click();
  const nav = page.getByRole('navigation', { name: '主要页面' });
  await nav.getByRole('link', { name: '理想生活', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '布置尚未保存' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '继续布置' }).click();
  await expect(page.getByRole('button', { name: '保存布置' })).toBeVisible();
  await nav.getByRole('link', { name: '理想生活', exact: true }).click();
  await dialog.getByRole('button', { name: '保存并离开' }).click();
  await expect(page).toHaveURL(/#\/life$/);
  await expect(page.getByRole('heading', { name: '理想生活' })).toBeVisible();
  await page.goto('/#/space');
  await page.getByRole('button', { name: '布置房间' }).click();
  await nav.getByRole('link', { name: '理想生活', exact: true }).click();
  await dialog.getByRole('button', { name: '放弃并离开' }).click();
  await expect(page.getByRole('heading', { name: '理想生活' })).toBeVisible();
  const revision = await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return (await db.rooms.toArray())[0].revision;
  });
  expect(revision).toBe(1);
});
