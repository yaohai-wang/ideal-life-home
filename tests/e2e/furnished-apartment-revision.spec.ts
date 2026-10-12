import type { Page } from '@playwright/test';
import type { ItemRecord, RoomRecord } from '../../src/storage/db';
import { test, expect } from './fixtures';

test.describe.configure({ timeout: 210_000 });
const reviseUrl = '/?roomLayout=furnished-apartment-living-wall-v2&account=local#/space';
const existingVision = '保留我的旧愿景：平日读书，周末画画。';

// Fixed v1 snapshot: never derive migration input from the current preset.
const legacyRoom = {
  width: 12,
  height: 24,
  floors: 1,
  floorNames: ["一层"],
  walls: [
    {"id":"apartment-kitchen-east","x1":4.5,"y1":0,"x2":4.5,"y2":6.5,"floorLevel":1},
    {"id":"apartment-guest-bath-east","x1":7.5,"y1":0,"x2":7.5,"y2":6.5,"floorLevel":1},
    {"id":"apartment-kitchen-door","x1":0,"y1":6.5,"x2":4.5,"y2":6.5,"floorLevel":1,"door":true,"doorWidth":1.2,"doorOffset":1.5},
    {"id":"apartment-guest-bath-door","x1":4.5,"y1":6.5,"x2":7.5,"y2":6.5,"floorLevel":1,"door":true,"doorWidth":1.2,"doorOffset":2},
    {"id":"apartment-north-bedroom-door","x1":7.5,"y1":6.5,"x2":12,"y2":6.5,"floorLevel":1,"door":true,"doorWidth":1.2,"doorOffset":2},
    {"id":"apartment-laundry-north","x1":8.5,"y1":9,"x2":12,"y2":9,"floorLevel":1},
    {"id":"apartment-laundry-door","x1":8.5,"y1":9,"x2":8.5,"y2":12.5,"floorLevel":1,"door":true,"doorWidth":1.2,"doorOffset":2.5},
    {"id":"apartment-laundry-south","x1":8.5,"y1":12.5,"x2":12,"y2":12.5,"floorLevel":1},
    {"id":"apartment-south-bath-door","x1":8.5,"y1":12.5,"x2":8.5,"y2":17.5,"floorLevel":1,"door":true,"doorWidth":1.2,"doorOffset":2},
    {"id":"apartment-south-bedroom-door","x1":0,"y1":17.5,"x2":6,"y2":17.5,"floorLevel":1,"door":true,"doorWidth":1.2,"doorOffset":4.5},
    {"id":"apartment-main-bedroom-door","x1":6,"y1":17.5,"x2":12,"y2":17.5,"floorLevel":1,"door":true,"doorWidth":1.2,"doorOffset":1.5},
    {"id":"apartment-bedrooms-divider","x1":6,"y1":17.5,"x2":6,"y2":24,"floorLevel":1},
  ],
  stations: [
    {"id":"vision","x":0.15,"y":7.1,"floorLevel":1,"state":"placed","rotation":270},
    {"id":"journal","x":0.15,"y":10.5,"floorLevel":1,"state":"placed","rotation":270},
    {"id":"shop","x":0.15,"y":16.8,"floorLevel":1,"state":"placed","rotation":270},
    {"id":"archive","x":0.15,"y":11.4,"floorLevel":1,"state":"placed","rotation":270},
    {"id":"future","x":6.6,"y":23.85,"floorLevel":1,"state":"placed","rotation":180},
    {"id":"gallery","x":0.15,"y":12.3,"floorLevel":1,"state":"placed","rotation":270},
    {"id":"wallet","x":11.85,"y":8.2,"floorLevel":1,"state":"placed","rotation":90},
  ],
  windows: [
    {"id":"apartment-kitchen-window","side":"north","offset":2.2,"width":2.4,"height":1.5,"sill":0.9,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"clear"},
    {"id":"apartment-guest-bath-window","side":"north","offset":6,"width":1.4,"height":0.9,"sill":1.5,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"frosted"},
    {"id":"apartment-north-bedroom-window","side":"north","offset":9.7,"width":2.8,"height":1.5,"sill":0.9,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"clear"},
    {"id":"apartment-dining-window","side":"west","offset":8.8,"width":2.4,"height":1.5,"sill":0.9,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"clear"},
    {"id":"apartment-living-window","side":"west","offset":14.5,"width":3.2,"height":1.5,"sill":0.9,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"clear"},
    {"id":"apartment-laundry-window","side":"east","offset":10.7,"width":1.4,"height":0.9,"sill":1.5,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"frosted"},
    {"id":"apartment-south-bath-window","side":"east","offset":15.2,"width":1.4,"height":0.9,"sill":1.5,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"frosted"},
    {"id":"apartment-south-bedroom-window","side":"south","offset":3,"width":3,"height":1.5,"sill":0.9,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"clear"},
    {"id":"apartment-main-bedroom-window","side":"south","offset":9,"width":3,"height":1.5,"sill":0.9,"floorLevel":1,"open":false,"frameStyle":"slim","frameMaterial":"dark","glass":"clear"},
  ],
  environment: {"season":"spring","hour":10.5,"timeMode":"manual"},
};

const legacyFurniture = [
  ["kitchen-sink","cottage-sink",1,0,0],
  ["kitchen-fridge","cottage-fridge",3,0,0],
  ["kitchen-stove","cottage-stove",0,2,270],
  ["kitchen-worktop","cottage-prep-counter",0,3,270],
  ["kitchen-pantry","cottage-pantry",3,2,90],
  ["guest-shower","cottage-bath-shower-enclosure",5,0,0],
  ["guest-toilet","cottage-bath-toilet",5,3,270],
  ["guest-vanity","cottage-bath-vanity-floor",5,4,270],
  ["north-bed","cottage-bed-cream",10,2,90],
  ["north-nightstand-a","cottage-nightstand",11,1,0],
  ["north-nightstand-b","cottage-nightstand-plant",11,4,0],
  ["north-wardrobe","cottage-open-wardrobe",8,4,0],
  ["north-desk","cottage-writing-desk",8,0,0],
  ["north-chair","cottage-chair-slat",8,1,180],
  ["dining-table","cottage-dining-table",2,8,0],
  ["dining-chair-north-1","cottage-chair-slat",2,7,0],
  ["dining-chair-south-1","cottage-chair-slat",2,10,180],
  ["dining-chair-north-2","cottage-chair-slat",3,7,0],
  ["dining-chair-south-2","cottage-chair-slat",3,10,180],
  ["dining-chair-north-3","cottage-chair-slat",4,7,0],
  ["dining-chair-south-3","cottage-chair-slat",4,10,180],
  ["dining-sideboard","cottage-cabinet",0,10,270],
  ["entrance-shoe-cabinet","cottage-cabinet",10,7,180],
  ["living-sofa-west","cottage-sofa-cream",0,13,270],
  ["living-sofa-north","cottage-sofa-cream",2,12,0],
  ["living-coffee-table","cottage-coffee-table",2,14,0],
  ["living-rug","cottage-rug-blue",4,14,0],
  ["living-armchair-a","cottage-armchair-cream",2,16,180],
  ["living-armchair-b","cottage-armchair-cream",3,16,180],
  ["living-tv-console","cottage-tv-console",6,13,90],
  ["living-plant","cottage-palm",5,16,0],
  ["laundry-storage","cottage-bath-tall-cabinet",9,10,0],
  ["laundry-washer","cottage-washer-front",10,10,0],
  ["laundry-dryer","cottage-dryer",11,10,0],
  ["laundry-basket","cottage-laundry-basket",11,11,0],
  ["south-bath-vanity","cottage-bath-vanity-floor",9,13,0],
  ["south-bath-toilet","cottage-bath-toilet",11,13,0],
  ["south-bath-shower","cottage-bath-shower-enclosure",10,15,180],
  ["south-bed","cottage-bed-cream",0,21,270],
  ["south-nightstand-a","cottage-nightstand",0,20,0],
  ["south-nightstand-b","cottage-nightstand-plant",0,23,0],
  ["south-wardrobe","cottage-open-wardrobe",0,18,0],
  ["south-desk","cottage-computer-desk",4,21,90],
  ["south-chair","cottage-office-chair",3,22,270],
  ["south-rug","cottage-rug-olive",2,19,0],
  ["south-plant","cottage-palm",4,23,0],
  ["main-bed","cottage-bed-cream",10,21,90],
  ["main-nightstand-a","cottage-nightstand",11,20,0],
  ["main-nightstand-b","cottage-nightstand-plant",11,23,0],
  ["main-wardrobe","cottage-open-wardrobe",11,18,90],
  ["main-vanity","cottage-vanity",7,23,180],
  ["main-rug","cottage-rug-blue",7,21,0],
  ["main-plant","cottage-palm",7,20,0],
] as const;

async function saved(page: Page) {
  return page.evaluate(async () => {
    const { db, readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { meta, room, wallet } = await readCurrentContext();
    return {
      room, wallet,
      items: await db.items.where('chapterId').equals(meta.currentChapterId).toArray(),
      profiles: await db.profiles.where('chapterId').equals(meta.currentChapterId).toArray(),
      goals: await db.goals.where('chapterId').equals(meta.currentChapterId).toArray(),
      ledger: await db.ledger.where('chapterId').equals(meta.currentChapterId).toArray(),
    };
  });
}

async function enter(page: Page, target: string) {
  await page.goto(target);
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(page).toHaveURL(/\/#\/space$/);
  await expect(page.locator('.room-world')).toHaveAttribute('data-furnished-count', '53');
  await expect(page.locator('.room-world')).toHaveAttribute('data-player-model', 'voxel-3d');
}

test('旧住宅修复淋浴穿窗并集中西墙挂画，保留隔墙区域资产资料且刷新与重复进入幂等', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/account/session', route => route.fulfill({ json: { configured: false, user: null } }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/space');
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);

  await page.evaluate(async ({ oldRoom, oldFurniture, vision }) => {
    const { db, readCurrentContext } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { computeRoomRegions, regionAt } = await import(new URL('/src/room/room-regions.ts', location.href).href);
    const { meta, room: originalRoom } = await readCurrentContext();
    const scope = { datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId };
    const now = '2026-10-11T00:00:00.000Z';
    const items = oldFurniture.map(([key, catalogId, x, y, rotation]): ItemRecord => ({
      id: `legacy-${key}`, ...scope, catalogId, x, y, rotation, floorLevel: 1,
      state: 'placed', acquiredAt: now, purchaseOperationId: `legacy-purchase-${key}`,
    }));
    for (const catalogId of ['floor-stone', 'floor-oak']) {
      items.push({ id: `legacy-${catalogId}`, ...scope, catalogId, state: 'floor',
        acquiredAt: now, purchaseOperationId: `legacy-purchase-${catalogId}`, rotation: 0 });
    }
    const room = { ...originalRoom, ...oldRoom, revision: originalRoom.revision + 1, updatedAt: now,
      completedAt: undefined, wallItemId: undefined, floorItemId: undefined,
      stairs: undefined, inactiveFloors: undefined } as RoomRecord;
    const regions = computeRoomRegions(room);
    room.regions = regions;
    for (const region of regions) {
      region.floorCatalogId = 'floor-stone'; region.floorItemId = 'legacy-floor-stone';
    }
    for (const point of [{ x: 10.5, y: 4.5 }, { x: 3, y: 19.5 }, { x: 9.5, y: 20 }]) {
      const region = regionAt(regions, 1, point.x, point.y);
      region.floorCatalogId = 'floor-oak'; region.floorItemId = 'legacy-floor-oak';
    }
    const installationId = `furnished-apartment-v1:${scope.datasetId}:${scope.chapterId}`;
    await db.transaction('rw', db.rooms, db.items, db.ledger, db.drafts, db.profiles, db.goals, db.preferences, async () => {
      await db.preferences.update(scope.datasetId, { quality: 'standard', reducedMotion: true });
      await db.items.bulkPut(items);
      await db.rooms.put(room);
      await db.ledger.bulkPut(items.map(item => ({ id: `ledger-${item.id}`, ...scope,
        operationId: item.purchaseOperationId, type: 'purchase', amount: 0, referenceId: item.id, createdAt: now })));
      await db.drafts.put({ id: installationId, kind: 'furnished-apartment-v1', ...scope,
        scopeId: scope.chapterId, revision: 1, updatedAt: now,
        data: { version: 1, status: 'applied', before: { room: originalRoom, items: [] },
          addedItemIds: items.map(item => item.id), reusedItemIds: [], appliedAt: now } });
      await db.profiles.put({ id: 'legacy-vision', ...scope, directions: ['创作'], description: '已有愿景', background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', updatedAt: now, horizonYears: 1, idealSummary: vision, goalsText: '读书和画画' });
      await db.goals.put({ id: 'legacy-goal', ...scope, sourceId: 'legacy-vision', title: '每周画两次画', direction: '创作', importance: 3, urgency: 2, difficulty: 2, status: 'active', priority: 0, horizonYears: 1, createdAt: now });
    });
  }, { oldRoom: legacyRoom, oldFurniture: legacyFurniture, vision: existingVision });
  const before = await saved(page);
  expect(before.items).toHaveLength(55);
  expect(before.room.stations.filter((station: { x: number }) => station.x === .15)).toHaveLength(5);

  await enter(page, reviseUrl);
  const after = await saved(page);
  expect(after.room).toMatchObject({ width: 12, height: 24, floors: 1 });
  expect(after.room.stations).toHaveLength(7);
  expect(after.room.stations.every((station: { x: number; rotation: number; floorLevel: number; y: number }) =>
    station.x === .15 && station.rotation === 270 && station.floorLevel === 1 && station.y >= 6.5 && station.y <= 17.5)).toBe(true);
  expect(after.room.stations.map((station: { id: string; y: number }) => [station.id, station.y])).toEqual([
    ['vision', 9.2], ['journal', 10.1], ['shop', 11], ['archive', 11.9],
    ['future', 12.8], ['gallery', 13.7], ['wallet', 14.6],
  ]);
  expect(after.items.map((item: { id: string }) => item.id)).toEqual(before.items.map((item: { id: string }) => item.id));
  expect(after.items.filter((item: { state: string }) => item.state === 'placed')).toHaveLength(53);
  expect(after.items.filter((item: { state: string }) => item.state === 'floor')).toHaveLength(2);
  expect(after.room.walls).toEqual(before.room.walls);
  expect(after.room.regions).toEqual(before.room.regions);
  const unchangedWindows = (windows: Array<{ id: string }>) => windows.filter(window =>
    !['apartment-dining-window', 'apartment-living-window'].includes(window.id));
  expect(unchangedWindows(after.room.windows)).toEqual(unchangedWindows(before.room.windows));
  expect(after.room.windows).toHaveLength(before.room.windows.length);
  expect(after.room.windows.find((window: { id: string }) => window.id === 'apartment-dining-window')).toMatchObject({ side: 'west', offset: 7.7, width: 2 });
  expect(after.room.windows.find((window: { id: string }) => window.id === 'apartment-living-window')).toMatchObject({ side: 'west', offset: 16.2, width: 2 });
  const unchangedItems = (items: Array<{ catalogId: string }>) => items.filter(item =>
    item.catalogId !== 'cottage-bath-shower-enclosure');
  expect(unchangedItems(after.items)).toEqual(unchangedItems(before.items));
  const showers = after.items.filter((item: { catalogId: string }) => item.catalogId === 'cottage-bath-shower-enclosure');
  expect(showers).toHaveLength(2);
  expect(showers.find((shower: { id: string }) => shower.id === 'legacy-guest-shower')).toEqual({
    ...before.items.find((item: { id: string }) => item.id === 'legacy-guest-shower'), x: 5, y: 1, rotation: 0,
  });
  expect(showers.find((shower: { id: string }) => shower.id === 'legacy-south-bath-shower')).toEqual({
    ...before.items.find((item: { id: string }) => item.id === 'legacy-south-bath-shower'), x: 9, y: 15, rotation: 180,
  });
  expect(after.wallet).toEqual(before.wallet);
  expect(after.profiles).toEqual(before.profiles);
  expect(after.goals).toEqual(before.goals);
  expect(after.ledger).toEqual(before.ledger);
  await expect(page.getByRole('heading', { name: '我的房间', exact: true })).toBeVisible();
  await expect(page.locator('.room-pin')).toHaveCount(7);
  await expect.poll(() => page.locator('.room-world canvas').evaluate(canvas =>
    (canvas as HTMLCanvasElement).toDataURL('image/png').length > 20_000)).toBe(true);
  await page.screenshot({ path: 'artifacts/furnished-apartment-revision-desktop.png', fullPage: true });

  const navigation = page.getByRole('navigation', { name: '房间中的模块入口' });
  await navigation.getByRole('button', { name: '愿景板', exact: true }).click();
  const vision = page.getByRole('dialog', { name: '愿景板', exact: true });
  await expect(vision.locator('.vision-summary')).toHaveText(existingVision);
  await vision.getByRole('button', { name: '关闭愿景板', exact: true }).click();
  await navigation.getByRole('button', { name: '零钱包', exact: true }).click();
  const wallet = page.getByRole('dialog', { name: '零钱包', exact: true });
  await expect(wallet).toBeVisible();
  await wallet.getByRole('button', { name: '关闭零钱包', exact: true }).click();

  await page.reload();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  expect(await saved(page)).toEqual(after);
  await enter(page, reviseUrl);
  expect(await saved(page)).toEqual(after);
  expect(errors).toEqual([]);
});
