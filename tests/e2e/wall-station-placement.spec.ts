import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';

async function savedRoom(page: Page) {
  return page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton');
    return db.rooms.where('chapterId').equals(meta.currentChapterId).first();
  });
}
async function boot(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('life-workshop-language', 'zh'));
  await page.goto('/');
  await expect(page.getByRole('button', { name: '先体验本地小屋', exact: true })).toBeVisible();
  // Seed this isolated context before mounting WebGL, avoiding an immediate scene rebuild.
  await page.evaluate(async () => {
    const { db, ensureInitialized } = await import(new URL('/src/storage/db.ts', location.href).href);
    const { getStations } = await import(new URL('/src/room/house-layout.ts', location.href).href);
    const meta = await ensureInitialized();
    const room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first();
    await db.preferences.put({ id: meta.activeDatasetId, datasetId: meta.activeDatasetId, quality: 'standard', reducedMotion: true, locale: 'zh', character: 'male', updatedAt: new Date().toISOString() });
    await db.rooms.update(room.id, { stations: getStations(room).map((station: object) => ({ ...station, state: 'inventory' })), walls: [], windows: [{ id: 'test-window', side: 'north', offset: 8, width: 1.2, height: 1.3, sill: 1, floorLevel: 1, open: false }] });
  });
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.locator('.welcome')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/furnish'; });
  await page.getByRole('combobox', { name: '家具分类', exact: true }).selectOption('stations');
  await page.locator('.furnish-tray > button').filter({ hasText: '愿景任务板' }).click();
  await expect(page.locator('.room-world canvas')).toBeVisible();
}
async function wallPoint(page: Page, offset: number, y = 1.65) {
  // Recreate the documented reset camera to target an actual wall surface in WebGL.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  return page.locator('.room-world canvas').evaluate(async (canvas, input) => {
    const THREE = await import(new URL('/node_modules/three/build/three.module.js', location.href).href);
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await db.meta.get('singleton'), room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first();
    const bounds = canvas.getBoundingClientRect(), aspect = bounds.width / bounds.height;
    const target = new THREE.Vector3(0, 1, 0), span = Math.max(room.width, room.height);
    const camera = new THREE.PerspectiveCamera(35, aspect, .04, 200);
    camera.position.set(span * 1.12, span * 1.06, span * 1.45).sub(target).multiplyScalar(Math.max(1, 1.22 / aspect)).add(target);
    camera.lookAt(target); camera.updateMatrixWorld();
    const p = new THREE.Vector3(input.offset - room.width / 2, input.y, -room.height / 2 + .08).project(camera);
    return { x: bounds.x + (p.x + 1) * bounds.width / 2, y: bounds.y + (1 - p.y) * bounds.height / 2 };
  }, { offset, y });
}

test('wall click previews the exact position, saves once, supports undo and cancels without saving', async ({ page }, testInfo) => {
  if (process.env.WALL_PLACEMENT_HEADED === '1') {
    // Matches the project's headed hardware benchmark: a fresh full Chromium profile.
    await page.bringToFront();
    const webgl = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16;
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      if (!gl) return { available: false, unmaskedRenderer: '' };
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const result = { available: true, version: gl.getParameter(gl.VERSION), renderer: gl.getParameter(gl.RENDERER), unmaskedRenderer: debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : '' };
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return result;
    });
    const record = { measuredAt: new Date().toISOString(), headless: false, isolatedTemporaryProfile: true, browserVersion: page.context().browser()?.version(), webgl };
    writeFileSync('artifacts/wall-height-headed-renderer.json', JSON.stringify(record, null, 2));
    await testInfo.attach('headed-webgl-renderer', { body: JSON.stringify(record), contentType: 'application/json' });
    console.log(`Wall height renderer: ${webgl.unmaskedRenderer}`);
    expect(webgl.available).toBe(true);
    expect(webgl.unmaskedRenderer).not.toBe('');
    expect(/swiftshader|llvmpipe|software/i.test(webgl.unmaskedRenderer)).toBe(false);
  }
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await boot(page);
  const before = await savedRoom(page), world = page.locator('.room-world');
  await page.getByRole('button', { name: '放到墙上', exact: true }).click();
  await expect(world).toHaveAttribute('data-wall-placement', 'vision');
  const point = await wallPoint(page, 3.4, 1.1);
  await page.mouse.move(point.x, point.y);
  await expect(world).toHaveAttribute('data-wall-placement-state', 'valid');
  await expect(world).toHaveAttribute('data-wall-placement-side', 'north');
  await expect(world).toHaveAttribute('data-wall-placement-offset', '3.4');
  await expect(world).toHaveAttribute('data-wall-placement-height', '1.1');
  expect((await savedRoom(page)).revision).toBe(before.revision);
  await page.screenshot({ path: 'artifacts/wall-station-preview-desktop.png' });
  await page.mouse.click(point.x, point.y);
  await expect(world).not.toHaveAttribute('data-wall-placement');
  await expect.poll(async () => (await savedRoom(page)).stations.find((station: { id: string }) => station.id === 'vision')).toMatchObject({ state: 'placed', x: 3.4, y: .15, rotation: 0, floorLevel: 1, mountHeight: 1.1 });
  expect((await savedRoom(page)).revision).toBe(before.revision + 1);
  await expect(page.getByRole('spinbutton', { name: '中心离地 · 米', exact: true })).toHaveValue('1.1');
  // Reposition the same plaque higher on the same wall, then undo both changes.
  await page.getByRole('button', { name: '重新放置', exact: true }).click();
  const higher = await wallPoint(page, 3.4, 2.3);
  await page.mouse.move(higher.x, higher.y);
  await expect(world).toHaveAttribute('data-wall-placement-height', '2.3');
  await expect(world).toHaveAttribute('data-wall-placement-state', 'valid');
  await page.screenshot({ path: 'artifacts/wall-station-preview-height-high.png' });
  await page.mouse.click(higher.x, higher.y);
  await expect.poll(async () => (await savedRoom(page)).stations.find((station: { id: string }) => station.id === 'vision').mountHeight).toBe(2.3);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).stations.find((station: { id: string }) => station.id === 'vision').mountHeight).toBe(1.1);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).stations.find((station: { id: string }) => station.id === 'vision').state).toBe('inventory');
  const undone = await savedRoom(page);
  await page.getByRole('button', { name: '放到墙上', exact: true }).click();
  const second = await wallPoint(page, 4.5);
  await page.mouse.move(second.x, second.y);
  await expect(world).toHaveAttribute('data-wall-placement-state', 'valid');
  await page.keyboard.press('Escape');
  await expect(world).not.toHaveAttribute('data-wall-placement');
  expect(await savedRoom(page)).toEqual(undone);
  // Clicking a floor point cannot silently jump the item onto the closest wall.
  await page.getByRole('button', { name: '放到墙上', exact: true }).click();
  const bounds = (await page.locator('.room-world canvas').boundingBox())!;
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height * .65);
  await expect(world).toHaveAttribute('data-wall-placement-state', 'invalid');
  expect(await savedRoom(page)).toEqual(undone);
  const windowPoint = await wallPoint(page, 8);
  await page.mouse.click(windowPoint.x, windowPoint.y);
  await expect(world).toHaveAttribute('data-wall-placement-state', 'invalid');
  expect(await savedRoom(page)).toEqual(undone);
  await page.evaluate(() => { location.hash = '#/space'; });
  await expect(world).not.toHaveAttribute('data-wall-placement');
  expect(await savedRoom(page)).toEqual(undone);
  expect(errors).toEqual([]);
});

test.describe('touch wall placement', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('a touch selects a real wall point and places an inventory shortcut', async ({ page }) => {
    await boot(page);
    await page.getByRole('button', { name: '放到墙上', exact: true }).tap();
    const point = await wallPoint(page, 4.2, 2.1);
    await page.screenshot({ path: 'artifacts/wall-station-placement-mobile.png' });
    await page.touchscreen.tap(point.x, point.y);
    await expect.poll(async () => (await savedRoom(page)).stations.find((station: { id: string }) => station.id === 'vision')).toMatchObject({ state: 'placed', x: 4.2, y: .15, floorLevel: 1, mountHeight: 2.1 });
    await expect(page.locator('.room-world')).not.toHaveAttribute('data-wall-placement');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
});
