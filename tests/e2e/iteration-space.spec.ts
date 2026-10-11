import { test, expect } from './fixtures';
import type { Page, Locator } from '@playwright/test';

async function boot(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click(); await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
}
async function navigate(page: Page, route: string) { await page.evaluate(route => { location.hash = `#/${route}`; }, route); }
async function saved(page: Page) { return page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); const meta = await db.meta.get('singleton'); return { room: await db.rooms.where('chapterId').equals(meta.currentChapterId).first(), items: await db.items.where('chapterId').equals(meta.currentChapterId).toArray() }; }); }
async function emptyRoom(page: Page, sofa = false) {
  return page.evaluate(async sofa => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { getStations } = await import(new URL('/src/room/house-layout.ts', location.href).href);
    const { purchaseItem } = await import(new URL('/src/domain/actions.ts', location.href).href);
    const meta = await db.meta.get('singleton'); const room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first();
    await db.rooms.update(room.id, { stations: getStations(room).map((station: object) => ({ ...station, state: 'inventory' })), environment: { season: 'spring', timeMode: 'manual', hour: 14 }, walls: [], windows: [] });
    if (sofa) return (await purchaseItem({ catalogId: 'sofa', operationId: crypto.randomUUID() })).item.id;
  }, sofa);
}
async function gridPoint(plan: Locator, x: number, y: number) { return plan.evaluate((svg, p) => { const point = new DOMPoint(p.x, p.y).matrixTransform((svg as SVGSVGElement).getScreenCTM()!); return { x: point.x, y: point.y }; }, { x, y }); }

test('ordinary furniture places, rotates, returns, undoes within session, and clears history on exit', async ({ page }) => {
  await boot(page); const id = await emptyRoom(page, true); await navigate(page, 'furnish');
  await page.locator('.furnish-tray button').filter({ hasText: '舒展沙发' }).click();
  const canvas = page.locator('.room-world canvas'), bounds = (await canvas.boundingBox())!;
  await page.mouse.click(bounds.x + bounds.width * .56, bounds.y + bounds.height * .47);
  await expect.poll(async () => (await saved(page)).items.find((item: { id: string }) => item.id === id)?.state).toBe('placed');
  await page.getByRole('button', { name: '旋转 90°', exact: true }).click();
  await expect.poll(async () => (await saved(page)).items.find((item: { id: string }) => item.id === id)?.rotation).toBe(90);
  await page.getByRole('button', { name: '收回家具库', exact: true }).click();
  await expect(page.getByLabel('家具状态')).toHaveValue('inventory');
  await expect(page.getByRole('button', { name: '收回家具库', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await saved(page)).items.find((item: { id: string }) => item.id === id)).toMatchObject({ state: 'placed', rotation: 90 });
  await page.getByRole('button', { name: '完成布置', exact: true }).click(); await expect(page.locator('.furnish-workbench')).toHaveCount(0); await navigate(page, 'furnish');
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();
});

test('drawn wall gets a real wider door, tool navigation preserves undo, windows and stairs advance by steps', async ({ page }) => {
  await boot(page); await emptyRoom(page); await navigate(page, 'furnish');
  await page.getByRole('button', { name: '墙与门', exact: true }).click();
  const plan = page.getByLabel('户型平面图', { exact: true });
  await page.getByRole('button', { name: '画墙', exact: true }).click();
  const a = await gridPoint(plan, 6, 2), b = await gridPoint(plan, 6, 8);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await saved(page)).room.walls.length).toBe(1);
  await page.getByRole('button', { name: '在中央留门洞', exact: true }).click();
  await page.getByLabel('门洞宽度（米）', { exact: true }).fill('1.8');
  await page.getByRole('button', { name: '保存门洞位置', exact: true }).click();
  await expect.poll(async () => (await saved(page)).room.walls[0].doorWidth).toBe(1.8);
  await page.getByRole('button', { name: '窗户', exact: true }).first().click();
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await saved(page)).room.walls[0].doorWidth).toBeUndefined();
  await page.getByRole('button', { name: '添加窗户', exact: true }).click();
  await expect(page.getByLabel('窗户位置平面图')).toBeVisible();
  await expect(page.getByLabel('窗户宽度（米）')).toHaveCount(0);
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByLabel('窗户宽度（米）')).toBeVisible();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '应用窗户', exact: true }).click();
  await expect.poll(async () => (await saved(page)).room.windows.length).toBe(1);
  await page.getByRole('button', { name: '楼梯', exact: true }).first().click();
  await expect(page.getByLabel('楼梯方向')).toBeVisible(); await expect(page.getByLabel('楼梯宽度（米）')).toHaveCount(0);
  await page.getByRole('button', { name: '下一步', exact: true }).click(); await expect(page.getByLabel('楼梯宽度（米）')).toBeVisible();
});

test('nearby manual sit keeps camera, movement stands safely, and a wall suppresses the action', async ({ page }) => {
  await boot(page); const id = await emptyRoom(page, true);
  await page.evaluate(async id => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); await db.items.update(id, { state: 'placed', x: 5, y: 4, floorLevel: 1, rotation: 0 }); }, id);
  const world = page.locator('.room-world');
  await expect(page.getByRole('button', { name: /坐下 · 舒展沙发/ })).toBeVisible();
  const mode = await world.getAttribute('data-camera-mode');
  await page.keyboard.press('e'); await expect(world).toHaveAttribute('data-player-posture', 'sit');
  await expect(world).toHaveAttribute('data-camera-mode', mode ?? 'room');
  await page.keyboard.down('ArrowDown'); await page.waitForTimeout(450); await page.keyboard.up('ArrowDown');
  await expect(world).toHaveAttribute('data-player-posture', 'standing');
  await page.evaluate(async () => { const { db } = await import(new URL('/src/storage/db.ts', location.href).href); const meta = await db.meta.get('singleton'); const room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first(); await db.rooms.update(room.id, { walls: [{ id: 'screen', x1: 4, x2: 8, y1: 5.5, y2: 5.5, floorLevel: 1 }] }); });
  await expect(page.getByRole('button', { name: /坐下 · 舒展沙发/ })).toHaveCount(0);
});

async function scenePoint(page: Page, point: { x: number; y: number; z: number }) {
  return page.locator('.room-world canvas').evaluate(async (canvas, point) => {
    const THREE = await import(new URL('/node_modules/three/build/three.module.js', location.href).href);
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton'), room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first();
    const bounds = canvas.getBoundingClientRect(), aspect = bounds.width / bounds.height;
    const span = Math.max(room.width, room.height), target = new THREE.Vector3(0, 1, 0);
    const camera = new THREE.PerspectiveCamera(35, aspect, .04, 200);
    camera.position.set(span * 1.12, span * 1.06, span * 1.45).sub(target).multiplyScalar(Math.max(1, 1.22 / aspect)).add(target);
    camera.lookAt(target); camera.updateMatrixWorld();
    const projected = new THREE.Vector3(point.x, point.y, point.z).project(camera);
    return { x: bounds.x + (projected.x + 1) * bounds.width / 2, y: bounds.y + (1 - projected.y) * bounds.height / 2 };
  }, point);
}

test('3D exterior wall starts window location, and clicking the saved window returns to its first step', async ({ page }) => {
  await boot(page); await emptyRoom(page); await navigate(page, 'furnish');
  await page.getByRole('button', { name: '窗户', exact: true }).first().click();
  const { room } = await saved(page), offset = Math.round(room.width * .35 * 10) / 10;
  const wall = await scenePoint(page, { x: offset - room.width / 2, y: 1.75, z: -room.height / 2 + .08 });
  await page.mouse.click(wall.x, wall.y);
  await expect(page.getByLabel('窗户位置平面图')).toBeVisible();
  await expect(page.getByLabel('窗户朝向', { exact: true })).toHaveValue('north');
  await expect.poll(async () => Math.abs(Number(await page.getByLabel('窗户中心位置（米）').inputValue()) - offset)).toBeLessThanOrEqual(.1);
  await expect(page.getByLabel('窗户宽度（米）')).toHaveCount(0);
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByLabel('窗户宽度（米）')).toBeVisible();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('button', { name: '应用窗户', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '应用窗户', exact: true }).click();
  await expect.poll(async () => (await saved(page)).room.windows.length).toBe(1);
  const stored = (await saved(page)).room.windows[0];
  const glass = await scenePoint(page, { x: stored.offset - room.width / 2 + .2, y: stored.sill + stored.height / 2, z: -room.height / 2 + .066 });
  await page.mouse.click(glass.x, glass.y);
  await expect(page.getByLabel('选择窗户', { exact: true })).toHaveValue(stored.id);
  await expect(page.getByLabel('窗户朝向', { exact: true })).toHaveValue('north');
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByLabel('窗户宽度（米）')).toHaveValue(String(stored.width));
  await page.mouse.click(glass.x, glass.y);
  await expect(page.getByLabel('窗户位置平面图')).toBeVisible();
  await expect(page.getByLabel('窗户宽度（米）')).toHaveCount(0);
  expect((await saved(page)).room.windows).toEqual([stored]);
});
