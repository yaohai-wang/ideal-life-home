import { test, expect } from './fixtures';

test('庭院与室内采用同一环境，跳过入场保留房间实例与深链入口', async ({ page }) => {
  await page.goto('/#/wallet');
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await expect(page.getByRole('button', { name: '进屋坐坐' })).toBeVisible();
  await page.evaluate(async () => {
    const { db } = await import(new URL('/src/storage/db.ts', location.href).href);
    const room = (await db.rooms.toArray())[0];
    await db.rooms.update(room.id, { environment: { season: 'spring', timeMode: 'manual', hour: 7.5 } });
  });
  await expect(page.locator('.welcome__scene-3d')).toHaveAttribute('data-season', 'spring');
  await expect(page.locator('.welcome__scene-3d')).toHaveAttribute('data-sun-hour', '7.5');
  await expect(page.locator('.room-world')).toHaveAttribute('data-sun-hour', '7.5');
  await page.locator('.room-world canvas').evaluate(canvas => canvas.setAttribute('data-original-room', 'true'));
  await page.screenshot({ path: 'artifacts/redesign-ui/courtyard-final.png' });
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '零钱包', exact: true })).toBeVisible();
  await expect(page.locator('.room-world canvas')).toHaveAttribute('data-original-room', 'true');
  await page.reload();
  await expect(page.getByRole('button', { name: '进屋坐坐' })).toBeVisible();
  await expect(page.locator('.welcome__scene-3d')).toHaveAttribute('data-sun-hour', '7.5');
  await page.getByRole('button', { name: '进屋坐坐', exact: true }).click();
  await page.getByRole('button', { name: '跳过动画', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '零钱包', exact: true })).toBeVisible();
});
