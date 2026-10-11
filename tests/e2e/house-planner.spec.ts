import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { walkTo } from "./player-helpers";

async function savedRoom(page: Page) {
  return page.evaluate(async () => {
    const { db } = await import(new URL("/src/storage/db.ts", location.href).href);
    const meta = (await db.meta.get("singleton"))!;
    return (await db.rooms.where("chapterId").equals(meta.currentChapterId).first())!;
  });
}

async function openPlan(page: Page) {
  await page.goto("/#/furnish");
  await page.getByRole("tab", { name: "户型设计" }).click();
  const plan = page.getByLabel("户型平面图", { exact: true });
  await expect(plan).toBeVisible();
  return plan;
}

// Coordinates are read from the rendered SVG transform, so these interactions
// exercise the same snapped metre grid on desktop and touch viewports.
async function gridPoint(plan: Locator, x: number, y: number) {
  await plan.scrollIntoViewIfNeeded();
  return plan.evaluate((element, point) => {
    const svg = element as SVGSVGElement;
    const position = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM()!);
    return { x: position.x, y: position.y };
  }, { x, y });
}

async function clickGrid(page: Page, plan: Locator, x: number, y: number) {
  const point = await gridPoint(plan, x, y);
  await page.mouse.click(point.x, point.y);
}

test("房屋使用自定义米制尺寸，保存并刷新后保持宽度、进深与楼层", async ({ page }) => {
  await page.goto("/#/furnish");
  const furnish = page.getByRole("dialog", { name: "布置房间" });
  await furnish.getByLabel("房屋宽度（米）").fill("14.5");
  await furnish.getByLabel("房屋进深（米）").fill("11.5");
  await furnish.getByLabel("开启几层").selectOption("2");
  await furnish.getByLabel("2 层的名字").fill("未来的书房");
  await furnish.getByRole("button", { name: "保存小屋设置" }).click();
  await expect.poll(() => savedRoom(page)).toMatchObject({ width: 14.5, height: 11.5, floors: 2, floorNames: ["日常小屋", "未来的书房"] });
  await page.reload();
  await expect(furnish.getByLabel("房屋宽度（米）")).toHaveValue("14.5");
  await expect(furnish.getByLabel("房屋进深（米）")).toHaveValue("11.5");
  await expect(furnish.getByLabel("开启几层")).toHaveValue("2");
  await furnish.getByRole("tab", { name: "户型设计" }).click();
  await page.screenshot({ path: "artifacts/house-planner-desktop.png", fullPage: true });
});

test("自己绘制隔墙、留门洞、撤销与删除，刷新保留编辑结果", async ({ page }) => {
  const plan = await openPlan(page);
  await page.getByRole("button", { name: "画墙", exact: true }).click();
  await clickGrid(page, plan, 6, 3);
  await clickGrid(page, plan, 6, 7);
  await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(1);
  expect((await savedRoom(page)).walls![0]).toMatchObject({ x1: 6, y1: 3, x2: 6, y2: 7, floorLevel: 1 });
  await page.getByRole("button", { name: "留门洞", exact: true }).click();
  await clickGrid(page, plan, 6, 4);
  await expect.poll(async () => (await savedRoom(page)).walls![0].door).toBe(true);
  await page.reload();
  await page.getByRole("tab", { name: "户型设计" }).click();
  expect((await savedRoom(page)).walls![0].door).toBe(true);
  await page.getByRole("button", { name: "选择与移动", exact: true }).click();
  await clickGrid(page, plan, 6, 4);
  await page.getByRole("button", { name: "删除这面墙", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(0);
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(1);
  expect((await savedRoom(page)).walls![0].door).toBe(true);
});

test("门洞可以按点击位置设置、拖动和精确输入，刷新与撤销保持位置", async ({ page }) => {
  test.setTimeout(45000);
  const plan = await openPlan(page);
  await page.getByRole("button", { name: "画墙", exact: true }).click();
  await clickGrid(page, plan, 6, 3);
  await clickGrid(page, plan, 6, 7);
  await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(1);
  await page.getByRole("button", { name: "留门洞", exact: true }).click();
  await clickGrid(page, plan, 6, 4);
  await expect.poll(async () => (await savedRoom(page)).walls![0]).toMatchObject({ door: true, doorOffset: 1 });
  await clickGrid(page, plan, 6, 6);
  await expect.poll(async () => (await savedRoom(page)).walls![0]).toMatchObject({ door: true, doorOffset: 3 });
  await page.getByRole("button", { name: "选择与移动", exact: true }).click();
  const from = await gridPoint(plan, 6, 6);
  const to = await gridPoint(plan, 6, 5.2);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await savedRoom(page)).walls![0].doorOffset).toBe(2.2);
  const beforeCancel = await savedRoom(page);
  const cancelFrom = await gridPoint(plan, 6, 5.2);
  const cancelTo = await gridPoint(plan, 6, 4.7);
  await page.mouse.move(cancelFrom.x, cancelFrom.y);
  await page.mouse.down();
  await page.mouse.move(cancelTo.x, cancelTo.y, { steps: 8 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await savedRoom(page)).revision).toBe(beforeCancel.revision);
  expect((await savedRoom(page)).walls![0].doorOffset).toBe(2.2);
  const doorPosition = page.getByLabel("门洞中心位置（米）", { exact: true });
  await doorPosition.fill("1.3");
  await page.getByRole("button", { name: "保存门洞位置", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).walls![0].doorOffset).toBe(1.3);
  await page.getByRole("button", { name: "居中", exact: true }).click();
  await expect(plan.locator("[data-wall-id]")).toHaveAttribute("data-door-offset", "2");
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).walls![0].doorOffset).toBe(1.3);
  await page.reload();
  await page.getByRole("tab", { name: "户型设计", exact: true }).click();
  await clickGrid(page, plan, 6, 3.5);
  await expect(doorPosition).toHaveValue("1.3");
  await page.getByRole("button", { name: "封上门洞", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).walls![0].door).toBe(false);
  await page.getByRole("button", { name: "恢复门洞", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).walls![0]).toMatchObject({ door: true, doorOffset: 1.3 });
});

test("半米墙的精确居中门洞拖开再拖回，不改变位置或保存版本", async ({ page }) => {
  const plan = await openPlan(page);
  await page.getByRole("button", { name: "画墙", exact: true }).click();
  await clickGrid(page, plan, 6, 3);
  await clickGrid(page, plan, 6, 5.5);
  await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(1);
  await page.getByRole("button", { name: "在中央留门洞", exact: true }).click();
  await expect(plan.locator("[data-wall-id]")).toHaveAttribute("data-door-offset", "1.25");
  const original = await savedRoom(page);
  const start = await gridPoint(plan, 6, 4.25);
  const away = await gridPoint(plan, 6, 4.75);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(away.x, away.y, { steps: 8 });
  await page.mouse.move(start.x, start.y, { steps: 8 });
  await page.mouse.up();
  expect((await savedRoom(page)).revision).toBe(original.revision);
  expect((await savedRoom(page)).walls).toEqual(original.walls);
  await expect(plan.locator("[data-wall-id]")).toHaveAttribute("data-door-offset", "1.25");
});

test("零钱包可移动和旋转到二层，功能入口与布局刷新后仍在", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/#/furnish");
  await page.getByLabel("开启几层").selectOption("2");
  await page.getByRole("button", { name: "保存小屋设置" }).click();
  await expect.poll(async () => (await savedRoom(page)).floors).toBe(2);
  await page.getByRole("tab", { name: "户型设计" }).click();
  await page.getByRole("button", { name: "选择零钱包柜", exact: true }).click();
  await page.getByRole("button", { name: "向右移动家具", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).stations?.find((station: { id: string }) => station.id === "wallet")).toBeTruthy();
  const moved = (await savedRoom(page)).stations!.find((station: { id: string }) => station.id === "wallet")!;
  await page.getByRole("button", { name: "旋转家具", exact: true }).click();
  await page.locator(".house-plan-inspector").getByLabel("所在楼层").selectOption("2");
  await expect.poll(async () => (await savedRoom(page)).stations!.find((station: { id: string }) => station.id === "wallet")).toMatchObject({ x: moved.x, y: moved.y, floorLevel: 2, rotation: 90 });
  await page.getByRole("button", { name: "关闭布置房间" }).click();
  await page.getByRole("button", { name: "2 层 · 自由工作室", exact: true }).click();
  await walkTo(page, { x: -2.8, z: 3 }, 2);
  await expect(page.locator(".room-pin--wallet")).toBeVisible();
  await expect(page.locator(".room-pin:visible")).toHaveCount(1);
  await page.locator(".room-pin--wallet").click();
  await expect(page.getByRole("dialog", { name: "零钱包" })).toBeVisible();
  await page.getByRole("button", { name: "关闭零钱包" }).click();
  await page.reload();
  await page.getByRole("button", { name: "2 层 · 自由工作室", exact: true }).click();
  await walkTo(page, { x: -2.8, z: 3 }, 2);
  await expect(page.locator(".room-pin--wallet")).toBeVisible();
  await page.screenshot({ path: "artifacts/house-planner-moved-wallet.png", fullPage: true });
});

test.describe("触屏户型设计", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("手指可以画墙，窄屏下画布与控件不会横向溢出", async ({ page }) => {
    const plan = await openPlan(page);
    await page.getByRole("button", { name: "画墙", exact: true }).click();
    const from = await gridPoint(plan, 6, 3);
    await page.touchscreen.tap(from.x, from.y);
    const to = await gridPoint(plan, 6, 7);
    await page.touchscreen.tap(to.x, to.y);
    await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(1);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(plan).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(".room-panel__body").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: `artifacts/house-planner-mobile-${width}.png`, fullPage: true });
    }
  });

  test("390和320宽度下能用手指选择偏心门洞位置", async ({ page }) => {
    const plan = await openPlan(page);
    await page.getByRole("button", { name: "画墙", exact: true }).click();
    for (const y of [3, 7]) {
      const point = await gridPoint(plan, 6, y);
      await page.touchscreen.tap(point.x, point.y);
    }
    await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(1);
    await page.getByRole("button", { name: "留门洞", exact: true }).click();
    for (const [width, y, offset] of [[390, 4, 1], [320, 6, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      const point = await gridPoint(plan, 6, y);
      await page.touchscreen.tap(point.x, point.y);
      await expect.poll(async () => (await savedRoom(page)).walls![0]).toMatchObject({ door: true, doorOffset: offset });
      const input = page.getByLabel("门洞中心位置（米）", { exact: true });
      await input.scrollIntoViewIfNeeded();
      await expect(input).toHaveValue(String(offset));
      expect(await page.locator(".room-panel__body").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }
  });
});

test("功能家具可在平面图上直接拖动，取消手势和被墙挡住的位置不会保存", async ({ page }) => {
  const plan = await openPlan(page);
  const wallet = plan.locator('[data-station-id="wallet"]');
  const startX = Number(await wallet.getAttribute("data-x"));
  const startY = Number(await wallet.getAttribute("data-y"));
  const from = await gridPoint(plan, startX, startY);
  const to = await gridPoint(plan, startX + 1.5, startY - .5);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await savedRoom(page)).stations?.find((station: { id: string }) => station.id === "wallet")).toMatchObject({ x: startX + 1.5, y: startY - .5 });
  const beforeCancel = await savedRoom(page);
  const cancelTo = await gridPoint(plan, startX + 2.5, startY - 1);
  await page.mouse.move(to.x, to.y);
  await page.mouse.down();
  await page.mouse.move(cancelTo.x, cancelTo.y, { steps: 12 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await savedRoom(page)).revision).toBe(beforeCancel.revision);
  await page.getByRole("button", { name: "画墙", exact: true }).click();
  await clickGrid(page, plan, 6, 3);
  await clickGrid(page, plan, 6, 7);
  await expect.poll(async () => (await savedRoom(page)).walls).toHaveLength(1);
  const beforeCollision = await savedRoom(page);
  const movedFrom = await gridPoint(plan, startX + 1.5, startY - .5);
  const blocked = await gridPoint(plan, 6, 4);
  await page.mouse.move(movedFrom.x, movedFrom.y);
  await page.mouse.down();
  await page.mouse.move(blocked.x, blocked.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByRole("alert")).toContainText("墙");
  expect((await savedRoom(page)).revision).toBe(beforeCollision.revision);
  expect((await savedRoom(page)).stations!.find((station: { id: string }) => station.id === "wallet")).toMatchObject({ x: startX + 1.5, y: startY - .5 });
});
