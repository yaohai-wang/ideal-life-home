import { test, expect } from "./fixtures";
import { position, hold, walkTo } from "./player-helpers";


test("方向键移动人物、松键停下，输入和窗口开启时不移动", async ({ page }) => {
  await page.goto("/#/space");
  await expect(page.locator(".room-world")).toHaveAttribute("data-player-x", /\d/);
  const before = await position(page);
  await hold(page, ["ArrowRight"], 380);
  const after = await position(page);
  expect(after.x).toBeGreaterThan(before.x + .3);
  expect(after.z).toBeLessThan(before.z);
  await page.waitForTimeout(200);
  expect(await position(page)).toEqual(after);
  await hold(page, ["ArrowLeft"], 300);
  expect((await position(page)).x).toBeLessThan(after.x);
  await hold(page, ["ArrowUp"], 260);
  await hold(page, ["ArrowDown"], 260);
  await page.getByRole("navigation").getByRole("button", { name: /今日手记/ }).click();
  const paused = await position(page);
  await page.getByLabel("今天我做了这些事").fill("今天写了日记");
  await hold(page, ["ArrowRight"], 200);
  expect(await position(page)).toEqual(paused);
  await expect(page.getByLabel("今天我做了这些事")).toHaveValue("今天写了日记");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("小人实际走到楼梯上二层，再从下楼口回一层，不会连续跳层", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/#/space");
  await page.getByRole("button", { name: "视角与楼层", exact: true }).click();
  await page.getByRole("button", { name: "开启二层" }).click();
  const furnish = page.getByRole("dialog", { name: "布置房间" });
  await expect(furnish.getByLabel("开启几层")).toHaveValue("2");
  await furnish.getByRole("button", { name: "保存小屋设置" }).click();
  await expect(page.getByRole("status")).toContainText("小屋规划已保存");
  await furnish.getByRole("button", { name: "关闭布置房间" }).click();
  await walkTo(page, { x: 3.2, z: 3 });
  await walkTo(page, { x: 4.95, z: 3 }, 1, true);
  await walkTo(page, { x: 4.95, z: 2.35 }, 1, true);
  await expect(page.locator(".room-world")).toHaveAttribute("data-stair-progress", /\d/);
  await expect.poll(async () => (await position(page)).y).toBeGreaterThan(.3);
  expect((await position(page)).y).toBeLessThan(3.2);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1");
  await page.screenshot({ path: "artifacts/player-climbing-real-stairs.png", fullPage: true });
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "2", { timeout: 7000 });
  await page.waitForTimeout(1100);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "2");
  expect((await position(page)).y).toBeCloseTo(3.2, 1);
  await page.screenshot({ path: "artifacts/player-second-floor.png", fullPage: true });
  await walkTo(page, { x: 3.4, z: -3 }, 2);
  await walkTo(page, { x: 4.95, z: -3 }, 2, true);
  await walkTo(page, { x: 4.95, z: -2.35 }, 2, true);
  await expect(page.locator(".room-world")).toHaveAttribute("data-stair-progress", /\d/);
  await expect.poll(async () => (await position(page)).y).toBeLessThan(2.9);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1", { timeout: 7000 });
  await page.waitForTimeout(1000);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1");
});


test("第一视角跟随人物行走和拖动环顾，Esc返回室内视角", async ({ page }) => {
  await page.goto("/#/space");
  const world = page.locator(".room-world");
  await page.getByRole("button", { name: "第一视角", exact: true }).click();
  await expect(world).toHaveAttribute("data-camera-mode", "first-person");
  await expect(world).toHaveAttribute("data-camera-yaw", /\d/);
  const before = await position(page);
  await hold(page, ["w"], 400);
  const walked = await position(page);
  expect(Math.hypot(walked.x - before.x, walked.z - before.z)).toBeGreaterThan(.5);
  const originalYaw = await world.getAttribute("data-camera-yaw");
  const canvas = page.getByRole("img", { name: "可旋转的三维房间" });
  const bounds = (await canvas.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width * .6, bounds.y + bounds.height * .4);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .6 + 130, bounds.y + bounds.height * .4 + 35, { steps: 12 });
  await page.mouse.up();
  await expect(world).not.toHaveAttribute("data-camera-yaw", originalYaw!);
  const turned = await position(page);
  await hold(page, ["w"], 300);
  expect(Math.abs((await position(page)).x - turned.x)).toBeGreaterThan(.15);
  await page.screenshot({ path: "artifacts/house-first-person.png", fullPage: true });
  await page.keyboard.press("Escape");
  await expect(world).toHaveAttribute("data-camera-mode", "room");
  await page.getByRole("button", { name: "整栋", exact: true }).click();
  await expect(world).toHaveAttribute("data-camera-mode", "house");
  await page.getByRole("button", { name: "室内", exact: true }).click();
  await expect(world).toHaveAttribute("data-camera-mode", "room");
});

for (const width of [1280, 390, 320]) {
  test(`所有面板和视角按钮图标居中（${width}px）`, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 850 });
    for (const route of ["life", "goals", "shop", "furnish", "future", "archive", "gallery", "wallet", "settings"]) {
      await page.goto(`/#/${route}`);
      await expect(page.locator(".room-panel__header")).toBeVisible();
      const controls = page.locator(".room-panel__actions .icon-button");
      for (const button of await controls.all()) {
        const box = (await button.boundingBox())!, svg = (await button.locator("svg").boundingBox())!;
        expect(Math.abs(box.x + box.width / 2 - svg.x - svg.width / 2)).toBeLessThan(.6);
        expect(Math.abs(box.y + box.height / 2 - svg.y - svg.height / 2)).toBeLessThan(.6);
        expect(box.width).toBeGreaterThanOrEqual(38);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(".room-panel__body").evaluate((element) => element.scrollWidth <= element.clientWidth + 1), `${route} panel should fit at ${width}px`).toBe(true);
    }
    await page.goto("/#/furnish");
    await page.getByRole("button", { name: "收起布置面板" }).click();
    await expect(page.getByRole("button", { name: "展开布置面板" })).toBeVisible();
    await page.getByRole("button", { name: "展开布置面板" }).click();
    await page.screenshot({ path: `artifacts/window-controls-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "关闭布置房间" }).click();
    for (const button of await page.locator(".room-view-tools .icon-button, .game-wallet .icon-button").all()) {
      const box = (await button.boundingBox())!, svg = (await button.locator("svg").boundingBox())!;
      expect(Math.abs(box.x + box.width / 2 - svg.x - svg.width / 2)).toBeLessThan(.6);
      expect(Math.abs(box.y + box.height / 2 - svg.y - svg.height / 2)).toBeLessThan(.6);
    }
    if (width === 390) {
      const before = await position(page);
      const down = page.getByRole("button", { name: "向下移动" });
      await down.hover(); await page.mouse.down(); await page.waitForTimeout(300); await page.mouse.up();
      expect((await position(page)).z).toBeGreaterThan(before.z);
    }
  });
}

test("嵌套作品窗口和章节窗口的关闭图标居中，Escape只关闭最上层", async ({ page }) => {
  await page.goto("/#/gallery");
  await page.getByRole("button", { name: "查看让身体慢慢舒展的家" }).click();
  const close = page.getByRole("button", { name: "返回示例列表" });
  await expect(close).toBeVisible();
  const button = (await close.boundingBox())!, icon = (await close.locator("svg").boundingBox())!;
  expect(Math.abs(button.x + button.width / 2 - icon.x - icon.width / 2)).toBeLessThan(.6);
  expect(Math.abs(button.y + button.height / 2 - icon.y - icon.height / 2)).toBeLessThan(.6);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "邻居的家" })).toBeVisible();
  await expect(close).toHaveCount(0);
  await page.goto("/#/archive");
  await page.getByRole("button", { name: "开启新的章节" }).click();
  const wizardClose = page.getByRole("button", { name: "关闭新章节向导" });
  const wizardBox = (await wizardClose.boundingBox())!, wizardIcon = (await wizardClose.locator("svg").boundingBox())!;
  expect(Math.abs(wizardBox.x + wizardBox.width / 2 - wizardIcon.x - wizardIcon.width / 2)).toBeLessThan(.6);
  expect(Math.abs(wizardBox.y + wizardBox.height / 2 - wizardIcon.y - wizardIcon.height / 2)).toBeLessThan(.6);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "生活档案" })).toBeVisible();
  await expect(wizardClose).toHaveCount(0);
});

test("爬楼途中切换楼层，返回时停在楼梯入口而不是楼板中间", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/#/furnish");
  await page.getByLabel("开启几层").selectOption("2");
  await page.getByRole("button", { name: "保存小屋设置" }).click();
  await expect(page.getByRole("status")).toContainText("小屋规划已保存");
  await page.getByRole("button", { name: "关闭布置房间" }).click();
  await walkTo(page, { x: 3.2, z: 3 });
  await walkTo(page, { x: 4.95, z: 3 }, 1, true);
  await walkTo(page, { x: 4.95, z: 2.35 }, 1, true);
  await expect.poll(async () => (await position(page)).y).toBeGreaterThan(.6);
  await page.getByRole("button", { name: "2 层 · 自由工作室", exact: true }).click();
  await expect(page.locator(".room-world")).toHaveAttribute("data-player-floor", "2");
  await page.getByRole("button", { name: "1 层 · 日常小屋", exact: true }).click();
  await expect(page.locator(".room-world")).toHaveAttribute("data-player-floor", "1");
  const returned = await position(page);
  expect(returned.y).toBe(0);
  expect(returned.z).toBeGreaterThan(2);
  expect(returned.stairProgress).toBeUndefined();
});
