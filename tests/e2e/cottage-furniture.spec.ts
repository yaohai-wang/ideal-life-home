import { PerspectiveCamera, Vector3 } from 'three';
import { test, expect } from './fixtures';

test('新家具可筛选、购买、拖入小屋，并在刷新后保留', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/#/shop');
  const shop = page.getByRole('dialog', { name: '家具商店' });
  await expect(shop.getByText('木屋家具集', { exact: true })).toBeVisible();
  await shop.getByRole('combobox', { name: '家具系列' }).selectOption('桌椅与沙发');
  await shop.getByRole('searchbox', { name: '搜索家具' }).fill('苔绿双人');
  await expect(shop.locator('.home-shop-item')).toHaveCount(1);
  const preview = shop.locator('.furniture-model-preview');
  await expect.poll(() => preview.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(256);
  await shop.getByRole('button', { name: '购买苔绿双人沙发', exact: true }).click();
  await expect(shop.getByText('已有 1 件', { exact: true })).toBeVisible();
  await expect(page.locator('.game-wallet strong')).toHaveText('215');
  await shop.getByRole('combobox', { name: '家具系列' }).selectOption('厨房与店铺');
  await shop.getByRole('searchbox', { name: '搜索家具' }).fill('水槽');
  await expect(shop.locator('.home-shop-item')).toHaveCount(1);
  await shop.getByRole('button', { name: '购买奶油水槽柜', exact: true }).click();
  await expect(page.locator('.game-wallet strong')).toHaveText('130');
  await page.getByRole('button', { name: '关闭家具商店' }).click();
  await page.getByRole('navigation').getByRole('button', { name: /布置房间/ }).click();
  const canvas = page.getByRole('img', { name: '可旋转的三维房间' });
  const bounds = (await canvas.boundingBox())!;
  const room = await page.evaluate(async () => {
    const { readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    return (await readCurrentContext()).room;
  });
  const aspect = bounds.width / bounds.height, camera = new PerspectiveCamera(35, aspect, .1, 100), target = new Vector3(0, 1, 0);
  camera.position.set(room.width * 1.12, room.width * 1.06, room.width * 1.45).sub(target).multiplyScalar(Math.max(1, 1.22 / aspect)).add(target);
  camera.lookAt(target); camera.updateMatrixWorld();
  for (const [name, id, x, y] of [['苔绿双人沙发', 'cottage-sofa-olive', 3, 3], ['奶油水槽柜', 'cottage-sink', 6, 4]] as const) {
    const card = page.getByRole('button', { name: `拖动摆放${name}`, exact: true }); await card.scrollIntoViewIfNeeded();
    const from = (await card.boundingBox())!, point = new Vector3(x + 1 - room.width / 2, 0, y + .5 - room.height / 2).project(camera);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down();
    await page.mouse.move(bounds.x + (point.x + 1) * bounds.width / 2, bounds.y + (1 - point.y) * bounds.height / 2, { steps: 16 });
    await expect(page.locator('.furniture-drag-cursor')).toHaveAttribute('data-valid', 'true'); await page.mouse.up();
    await expect.poll(() => page.evaluate(async catalogId => {
      const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
      return (await db.items.toArray()).find((item: { catalogId: string }) => item.catalogId === catalogId);
    }, id)).toMatchObject({ catalogId: id, state: 'placed', x, y });
  }
  await page.getByRole('button', { name: '关闭布置房间' }).click(); await page.reload();
  await expect(page.locator('.room-world')).toHaveAttribute('data-furnished-count', '2');
  await page.screenshot({ path: 'artifacts/cottage-new-furniture-placed.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('下载文件可由标准 GLTFLoader 加载，每件模型可单独取出', async ({ page }) => {
  await page.goto('/#/shop');
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: /下载模型合集/ }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('小屋家具模型合集.glb');
  expect(await download.failure()).toBeNull();
  const result = await page.evaluate(async () => {
    const { GLTFLoader } = await import(new URL('/node_modules/three/examples/jsm/loaders/GLTFLoader.js', location.href).href);
    const { catalog } = await import(new URL('/src/config/catalog.ts', location.href).href);
    const pack = await new GLTFLoader().loadAsync('/models/cottage-furniture.glb');
    const ids = catalog.filter((item: { width: number }) => item.width > 0).map((item: { id: string }) => item.id);
    return { expected: ids.length, loaded: ids.filter((id: string) => pack.scene.getObjectByName(id)?.children.length > 0).length };
  });
  expect(result.loaded).toBe(result.expected);
});

test('窄屏商城可搜索与切换系列，所有模型预览均能加载', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 }); await page.goto('/#/shop');
  const shop = page.getByRole('dialog', { name: '家具商店' });
  await shop.getByRole('combobox', { name: '家具系列' }).selectOption('卧室');
  await expect(shop.locator('.home-shop-item')).toHaveCount(10);
  await shop.getByRole('searchbox', { name: '搜索家具' }).fill('上下铺');
  await expect(shop.getByRole('button', { name: '购买木质上下铺', exact: true })).toBeVisible();
  await expect.poll(() => shop.locator('.furniture-model-preview').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(256);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/cottage-furniture-shop-mobile.png', fullPage: true });
  await page.goto('/models/index.html');
  const count = await page.locator('.item img').evaluateAll(async images => {
    await Promise.all(images.map(image => (image as HTMLImageElement).decode()));
    return images.filter(image => (image as HTMLImageElement).naturalWidth === 256).length;
  });
  expect(count).toBe(await page.locator('.item').count());
});

const bathroomFurnitureIds = [
  'cottage-bath-basin-pedestal', 'cottage-bath-vanity-floor', 'cottage-bath-vanity-floating',
  'cottage-bath-toilet', 'cottage-bath-squat-toilet', 'cottage-bath-paper-holder',
  'cottage-bath-bin', 'cottage-bath-brush', 'cottage-bath-niche', 'cottage-bath-side-cabinet',
  'cottage-bath-tall-cabinet', 'cottage-bath-wall-cabinet', 'cottage-bath-shelves',
  'cottage-laundry-basket', 'cottage-washer-front', 'cottage-washer-top', 'cottage-dryer',
  'cottage-laundry-tower', 'cottage-bath-mirror', 'cottage-bath-towel-rack',
  'cottage-bath-shower', 'cottage-bath-tub', 'cottage-bath-shower-enclosure',
];

test('浴室与洗衣系列完整显示，洗衣机可购买、拖放并在刷新后保留', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/#/shop');
  const definitions = await page.evaluate(async () => {
    const { catalog } = await import(new URL('/src/config/catalog.ts', location.href).href);
    return catalog.filter((item: { collection?: string }) => item.collection === '浴室与洗衣') as Array<{
      id: string; name: string; price: number; width: number; height: number;
    }>;
  });
  expect(definitions.map(item => item.id).sort()).toEqual([...bathroomFurnitureIds].sort());
  const shop = page.getByRole('dialog', { name: '家具商店' });
  await shop.getByRole('combobox', { name: '家具系列' }).selectOption('浴室与洗衣');
  await expect(shop.locator('.home-shop-item')).toHaveCount(bathroomFurnitureIds.length);
  for (const item of definitions) {
    const card = shop.locator('.home-shop-item').filter({ has: page.getByRole('heading', { name: item.name, exact: true }) });
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByRole('button', { name: `购买${item.name}`, exact: true })).toBeVisible();
    await expect.poll(() => card.locator('.furniture-model-preview').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(256);
  }

  await shop.getByRole('searchbox', { name: '搜索家具' }).fill('水龙头');
  await expect(shop.locator('.home-shop-item')).toHaveCount(4);
  expect(await shop.locator('.furniture-model-preview').evaluateAll(images => images.map(image => image.getAttribute('src')).sort())).toEqual([
    'cottage-bath-basin-pedestal', 'cottage-bath-vanity-floor', 'cottage-bath-vanity-floating', 'cottage-bath-tub',
  ].map(id => `/models/previews/${id}.png`).sort());

  const washer = definitions.find(item => item.id === 'cottage-washer-front')!;
  const walletBefore = Number(await page.locator('.game-wallet strong').innerText());
  await shop.getByRole('searchbox', { name: '搜索家具' }).fill('洗衣机');
  await expect(shop.locator('.home-shop-item')).toHaveCount(4);
  expect(await shop.locator('.furniture-model-preview').evaluateAll(images => images.map(image => image.getAttribute('src')).sort())).toEqual([
    'cottage-washer-front', 'cottage-washer-top', 'cottage-dryer', 'cottage-laundry-tower',
  ].map(id => `/models/previews/${id}.png`).sort());
  await shop.getByRole('button', { name: `购买${washer.name}`, exact: true }).click();
  await expect(shop.getByText('已有 1 件', { exact: true })).toBeVisible();
  await expect(page.locator('.game-wallet strong')).toHaveText(String(walletBefore - washer.price));
  await page.getByRole('button', { name: '关闭家具商店' }).click();
  await page.getByRole('navigation').getByRole('button', { name: /布置房间/ }).click();

  const canvas = page.getByRole('img', { name: '可旋转的三维房间' });
  const bounds = (await canvas.boundingBox())!;
  const room = await page.evaluate(async () => {
    const { readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    return (await readCurrentContext()).room;
  });
  const aspect = bounds.width / bounds.height, camera = new PerspectiveCamera(35, aspect, .1, 100), target = new Vector3(0, 1, 0);
  camera.position.set(room.width * 1.12, room.width * 1.06, room.width * 1.45).sub(target).multiplyScalar(Math.max(1, 1.22 / aspect)).add(target);
  camera.lookAt(target); camera.updateMatrixWorld();
  // Leave the fixed journal desk (centred at 3.5, 5) clear.
  const x = 6, y = 4;
  const point = new Vector3(x + washer.width / 2 - room.width / 2, 0, y + washer.height / 2 - room.height / 2).project(camera);
  const card = page.getByRole('button', { name: `拖动摆放${washer.name}`, exact: true });
  await card.scrollIntoViewIfNeeded();
  const from = (await card.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down();
  await page.mouse.move(bounds.x + (point.x + 1) * bounds.width / 2, bounds.y + (1 - point.y) * bounds.height / 2, { steps: 16 });
  await expect(page.locator('.furniture-drag-cursor')).toHaveAttribute('data-valid', 'true');
  await page.mouse.up();
  const readWasher = () => page.evaluate(async catalogId => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    return (await db.items.toArray()).find((item: { catalogId: string }) => item.catalogId === catalogId);
  }, washer.id);
  await expect.poll(readWasher).toMatchObject({ catalogId: washer.id, state: 'placed', x, y });
  await page.getByRole('button', { name: '关闭布置房间' }).click();
  await page.reload();
  await expect(page.locator('.room-world')).toHaveAttribute('data-furnished-count', '1');
  await expect.poll(readWasher).toMatchObject({ catalogId: washer.id, state: 'placed', x, y });
  await expect(page.locator('.game-wallet strong')).toHaveText(String(walletBefore - washer.price));
  await page.screenshot({ path: 'artifacts/bathroom-furniture-placed.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('浴室家具在 320 和 390 像素窄屏上可筛选、搜索和浏览', async ({ page }) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto('/#/shop');
    const shop = page.getByRole('dialog', { name: '家具商店' });
    await shop.getByRole('combobox', { name: '家具系列' }).selectOption('浴室与洗衣');
    await shop.getByRole('searchbox', { name: '搜索家具' }).fill('');
    await expect(shop.locator('.home-shop-item')).toHaveCount(bathroomFurnitureIds.length);
    await shop.getByRole('searchbox', { name: '搜索家具' }).fill('洗衣机');
    const washers = await page.evaluate(async () => {
      const { catalog } = await import(new URL('/src/config/catalog.ts', location.href).href);
      return catalog.filter((item: { id: string }) => ['cottage-washer-front', 'cottage-washer-top'].includes(item.id)) as Array<{ id: string; name: string }>;
    });
    expect(washers).toHaveLength(2);
    for (const washer of washers) {
      const card = shop.locator('.home-shop-item').filter({ has: page.getByRole('heading', { name: washer.name, exact: true }) });
      await card.scrollIntoViewIfNeeded();
      await expect(card.getByRole('button', { name: `购买${washer.name}`, exact: true })).toBeVisible();
      await expect.poll(() => card.locator('.furniture-model-preview').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(256);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `artifacts/bathroom-furniture-shop-mobile${width === 320 ? '' : '-390'}.png`, fullPage: true });
    await shop.getByRole('searchbox', { name: '搜索家具' }).fill('不存在的浴室家具');
    await expect(shop.locator('.home-shop-item')).toHaveCount(0);
    await expect(shop.getByText('没有找到这件家具，试试其他名称或系列。', { exact: true })).toBeVisible();
  }
});
