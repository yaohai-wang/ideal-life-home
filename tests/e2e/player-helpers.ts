import { expect, type Page } from "@playwright/test";

export async function position(page: Page) {
  return page.locator(".room-world").evaluate((element) => ({ x: Number((element as HTMLElement).dataset.playerX), z: Number((element as HTMLElement).dataset.playerZ), floor: Number((element as HTMLElement).dataset.floor), y: Number((element as HTMLElement).dataset.playerY ?? 0), stairProgress: (element as HTMLElement).dataset.stairProgress }));
}
export async function hold(page: Page, keys: string[], ms: number) {
  for (const key of keys) await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  for (const key of keys) await page.keyboard.up(key);
}
export async function walkTo(page: Page, target: { x: number; z: number }, floor = 1, stopOnStairs = false) {
  await expect(page.locator(".room-world")).toHaveAttribute("data-player-x", /-?\d/);
  const forward = { x: -1.12 / Math.hypot(1.12, 1.45), z: -1.45 / Math.hypot(1.12, 1.45) };
  const right = { x: -forward.z, z: forward.x };
  const vectors = [
    { keys: ["ArrowUp"], x: forward.x, z: forward.z },
    { keys: ["ArrowDown"], x: -forward.x, z: -forward.z },
    { keys: ["ArrowRight"], x: right.x, z: right.z },
    { keys: ["ArrowLeft"], x: -right.x, z: -right.z },
    ...[1, -1].flatMap((a) => [1, -1].map((b) => ({ keys: [a === 1 ? "ArrowUp" : "ArrowDown", b === 1 ? "ArrowRight" : "ArrowLeft"], x: (forward.x * a + right.x * b) / Math.SQRT2, z: (forward.z * a + right.z * b) / Math.SQRT2 }))),
  ];
  for (let step = 0; step < 50; step++) {
    const current = await position(page);
    if (current.floor !== floor || (stopOnStairs && current.stairProgress !== undefined)) return;
    const dx = target.x - current.x, dz = target.z - current.z;
    const distance = Math.hypot(dx, dz);
    if (distance < .18) return;
    const best = vectors.reduce((a, b) => a.x * dx + a.z * dz > b.x * dx + b.z * dz ? a : b);
    await hold(page, best.keys, Math.max(60, Math.min(160, distance / 2.8 * 800)));
  }
  throw new Error(`Could not walk to ${JSON.stringify(target)}: ${JSON.stringify(await position(page))}`);
}

