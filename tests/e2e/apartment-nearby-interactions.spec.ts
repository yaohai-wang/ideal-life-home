import { test, expect } from './fixtures';

test('真实 RoomWorld 同一站位 E 打开挂画、F 使用家具、E 起身互不抢占', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/account/session', route => route.fulfill({ json: { configured: false, user: null } }));
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '先体验本地小屋', exact: true })).toBeVisible();

  // This focused browser integration uses the real renderer and keyboard handlers.
  // Separate E2E tests cover persistence and normal panels. The existing spawn prop
  // avoids expensive, unrelated travel under software-rendered browser CI.
  await page.evaluate(async () => {
    const modules = performance.getEntriesByType('resource').map(entry => entry.name);
    const reactUrl = modules.find(url => /\/react\.js(?:\?|$)/.test(url));
    const domUrl = modules.find(url => /\/react-dom_client\.js(?:\?|$)/.test(url));
    if (!reactUrl || !domUrl) throw new Error('The app React runtime has not loaded.');
    const [React, ReactDOM, { RoomWorld }, { createLivingWallApartmentLayout }] = await Promise.all([
      import(reactUrl), import(domUrl),
      import(new URL('/src/features/home/RoomWorld.tsx', location.href).href),
      import(new URL('/src/config/furnished-apartment.ts', location.href).href),
    ]);
    const layout = createLivingWallApartmentLayout();
    const scope = { datasetId: 'nearby-qa', chapterId: 'nearby-qa' };
    const room = { id: 'nearby-qa', ...scope, ...layout.room, revision: 0, updatedAt: '2026-10-11T00:00:00.000Z' };
    const items = layout.furniture.map((item: { key: string }) => ({
      ...item, ...scope, id: item.key, state: 'placed', acquiredAt: room.updatedAt,
      purchaseOperationId: `qa-${item.key}`,
    }));
    const host = document.createElement('div');
    host.id = 'room-world-integration-harness';
    host.style.cssText = 'position:fixed;inset:0;z-index:1000;background:#f0f1e7';
    document.body.appendChild(host);
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.dataset.qaStationCalls = '[]';
    (ReactDOM.default ?? ReactDOM).createRoot(host).render((React.default ?? React).createElement(RoomWorld, {
      room, items, activeFloor: 1, editing: false, movementEnabled: true,
      controlsRef: { current: null }, quality: 'standard', reducedMotion: true,
      initialPlayerPosition: { x: -4.4, z: -.95 },
      onReady: () => { host.dataset.ready = 'true'; },
      onStation: (id: string) => {
        const calls = JSON.parse(document.body.dataset.qaStationCalls!);
        calls.push(id); document.body.dataset.qaStationCalls = JSON.stringify(calls);
      },
      onSelect: () => {}, onPlace: () => {}, onFloorChange: () => {},
    }));
  });

  const state = () => page.evaluate(() => {
    const host = document.querySelector<HTMLElement>('#room-world-integration-harness')!;
    const world = host.querySelector<HTMLElement>('.room-world')!;
    const pin = host.querySelector<HTMLElement>('.room-pin--shop')!;
    if (!world || !pin) return { ready: host.dataset.ready };
    const furniture = host.querySelector<HTMLElement>('.room-object-action');
    return {
      ready: host.dataset.ready, furnished: world.dataset.furnishedCount, player: world.dataset.playerModel,
      nearby: world.dataset.nearbyStation, posture: world.dataset.playerPosture,
      pinVisible: pin.style.visibility === 'visible',
      pinText: pin.textContent, action: furniture?.textContent, shortcut: furniture?.querySelector('small')?.textContent,
      calls: JSON.parse(document.body.dataset.qaStationCalls!),
    };
  });
  await expect.poll(state, { timeout: 60_000 }).toMatchObject({
    ready: 'true', furnished: '53', player: 'voxel-3d', nearby: 'shop', pinVisible: true,
    pinText: expect.stringContaining('E'), action: expect.stringContaining('坐下'), shortcut: 'F',
  });

  await page.keyboard.press('e');
  await expect.poll(state, { timeout: 45_000 }).toMatchObject({ calls: ['shop'], posture: 'standing' });
  await page.keyboard.press('f');
  await expect.poll(state, { timeout: 45_000 }).toMatchObject({ calls: ['shop'], posture: 'sit', action: expect.stringContaining('起身'), shortcut: 'E' });
  await page.keyboard.press('e');
  await expect.poll(state, { timeout: 45_000 }).toMatchObject({ calls: ['shop'], posture: 'standing', nearby: 'shop', pinVisible: true, shortcut: 'F' });
  expect(errors).toEqual([]);
});
