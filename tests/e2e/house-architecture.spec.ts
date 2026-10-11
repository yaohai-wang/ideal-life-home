import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { position, walkTo } from "./player-helpers";

async function savedRoom(page: Page) {
  return page.evaluate(async () => {
    const { db } = await import(new URL("/src/storage/db.ts", location.href).href);
    const meta = (await db.meta.get("singleton"))!;
    return (await db.rooms.where("chapterId").equals(meta.currentChapterId).first())!;
  });
}
async function openComponents(page: Page, name: "窗户" | "楼梯" | "四季日照") {
  await page.goto("/#/furnish");
  await page.getByRole("tab", { name: "户型设计", exact: true }).click();
  await page.getByRole("tablist", { name: "房屋部件" }).getByRole("tab", { name, exact: true }).click();
}
async function enableSecondFloor(page: Page) {
  await page.goto("/#/furnish");
  await page.getByLabel("开启几层").selectOption("2");
  await page.getByRole("button", { name: "保存小屋设置", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).floors).toBe(2);
}
async function clickGrid(page: Page, x: number, y: number) {
  const plan = page.getByLabel("户型平面图", { exact: true });
  await plan.scrollIntoViewIfNeeded();
  const point = await plan.evaluate((el, value) => {
    const result = new DOMPoint(value.x, value.y).matrixTransform((el as SVGSVGElement).getScreenCTM()!);
    return { x: result.x, y: result.y };
  }, { x, y });
  await page.mouse.click(point.x, point.y);
}

test("窗户可调朝向位置尺寸窗台楼层与开合，刷新保留并可增删", async ({ page }) => {
  test.setTimeout(45000);
  await enableSecondFloor(page);
  await openComponents(page, "窗户");
  const id = await page.getByLabel("选择窗户", { exact: true }).inputValue();
  await page.getByLabel("窗户朝向", { exact: true }).selectOption("east");
  await page.getByLabel("窗户中心位置（米）", { exact: true }).fill("6.2");
  await page.getByLabel("窗户宽度（米）", { exact: true }).fill("2.2");
  await page.getByLabel("窗户高度（米）", { exact: true }).fill("1.4");
  await page.getByLabel("窗台高度（米）", { exact: true }).fill("1");
  await page.getByLabel("窗户所在楼层", { exact: true }).selectOption("2");
  await page.getByLabel(/^打开这扇窗/).check();
  await page.getByRole("button", { name: "保存窗户", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).windows?.find((window: { id: string }) => window.id === id)).toMatchObject({ side: "east", offset: 6.2, width: 2.2, height: 1.4, sill: 1, floorLevel: 2, open: true });
  await page.reload();
  await openComponents(page, "窗户");
  await page.getByLabel("选择窗户", { exact: true }).selectOption(id);
  await expect(page.getByLabel("窗户宽度（米）", { exact: true })).toHaveValue("2.2");
  await expect(page.getByLabel("窗户所在楼层", { exact: true })).toHaveValue("2");
  await expect(page.getByLabel(/^打开这扇窗/)).toBeChecked();
  const count = (await savedRoom(page)).windows!.length;
  await page.getByRole("button", { name: "添加窗户", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).windows?.length).toBe(count + 1);
  const added = await page.getByLabel("选择窗户", { exact: true }).inputValue();
  expect(added).not.toBe(id);
  const beforeDelete = await savedRoom(page);
  await page.getByRole("button", { name: "删除窗户", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).windows?.length).toBe(count);
  expect((await savedRoom(page)).windows?.some((window: { id: string }) => window.id === added)).toBe(false);
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).windows).toEqual(beforeDelete.windows);
  expect((await savedRoom(page)).stairs).toEqual(beforeDelete.stairs);
  expect((await savedRoom(page)).environment).toEqual(beforeDelete.environment);
  const beforeReduce = await savedRoom(page);
  await page.getByRole("tab", { name: "家具布置", exact: true }).click();
  await page.getByLabel("开启几层").selectOption("1");
  await page.getByRole("button", { name: "保存小屋设置", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).floors).toBe(1);
  expect((await savedRoom(page)).windows).toEqual(beforeReduce.windows);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("窗户越出墙面和楼梯撞家具时原布局与修订号不变", async ({ page }) => {
  await enableSecondFloor(page);
  await openComponents(page, "窗户");
  const beforeWindow = await savedRoom(page);
  await page.getByLabel("窗户中心位置（米）", { exact: true }).fill("0.2");
  await page.getByRole("button", { name: "保存窗户", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("窗");
  expect(await savedRoom(page)).toEqual(beforeWindow);
  await openComponents(page, "楼梯");
  const beforeStair = await savedRoom(page);
  await page.getByLabel("楼梯中心 X（米）", { exact: true }).fill("3.5");
  await page.getByLabel("楼梯中心 Y（米）", { exact: true }).fill("5");
  await page.getByRole("button", { name: "保存楼梯", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/家具|重叠|占/);
  expect(await savedRoom(page)).toEqual(beforeStair);
});

test("四季与日照由玩家选择，保存后场景应用且刷新保留", async ({ page }) => {
  test.setTimeout(45000);
  for (const [season, hour] of [["spring", "7.5"], ["summer", "12"], ["autumn", "16.5"], ["winter", "18"]] as const) {
    await openComponents(page, "四季日照");
    await page.getByLabel("窗外季节", { exact: true }).selectOption(season);
    const daylight = page.getByLabel("日照时刻", { exact: true });
    await daylight.press("Home");
    for (let step = 0; step < (Number(hour) - 6) * 2; step++) await daylight.press("ArrowRight");
    await page.getByRole("button", { name: "保存四季与日照", exact: true }).click();
    await expect.poll(async () => (await savedRoom(page)).environment).toEqual({ season, hour: Number(hour) });
    await page.getByRole("button", { name: "关闭布置房间", exact: true }).click();
    await expect(page.locator(".room-world")).toHaveAttribute("data-season", season);
    await expect(page.locator(".room-world")).toHaveAttribute("data-sun-hour", hour);
  }
  await page.reload();
  await expect(page.locator(".room-world")).toHaveAttribute("data-season", "winter");
  await expect(page.locator(".room-world")).toHaveAttribute("data-sun-hour", "18");
  await page.screenshot({ path: "artifacts/house-winter-sunset.png", fullPage: true });
});

test("搬动旋转并更换尺寸材质的楼梯保存后，角色真实双向上下楼", async ({ page }) => {
  test.setTimeout(60000);
  await enableSecondFloor(page);
  await openComponents(page, "楼梯");
  await page.getByLabel("楼梯中心 X（米）", { exact: true }).fill("8");
  await page.getByLabel("楼梯中心 Y（米）", { exact: true }).fill("5");
  await page.getByLabel("楼梯宽度（米）", { exact: true }).fill("1.2");
  await page.getByLabel("楼梯水平长度（米）", { exact: true }).fill("3");
  await page.getByLabel("楼梯方向", { exact: true }).selectOption("90");
  await page.getByLabel("楼梯材质", { exact: true }).selectOption("steel");
  await page.getByRole("button", { name: "保存楼梯", exact: true }).click();
  await expect.poll(async () => (await savedRoom(page)).stairs).toEqual({ x: 8, y: 5, width: 1.2, run: 3, rotation: 90, material: "steel" });
  await page.reload();
  await page.getByRole("button", { name: "关闭布置房间", exact: true }).click();
  await walkTo(page, { x: .15, z: 0 }, 1, true);
  await expect.poll(async () => (await position(page)).y).toBeGreaterThan(.3);
  expect((await position(page)).y).toBeLessThan(3.2);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "2", { timeout: 7000 });
  expect((await position(page)).x).toBeCloseTo(3.85, 1);
  await walkTo(page, { x: 4.5, z: 1.4 }, 2);
  await walkTo(page, { x: 3.85, z: 0 }, 2, true);
  await expect.poll(async () => (await position(page)).y).toBeLessThan(2.9);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1", { timeout: 7000 });
  expect((await position(page)).x).toBeCloseTo(.15, 1);
  expect((await position(page)).y).toBe(0);
});

test("功能说明只在角色走近同层家具时出现，隔墙遮挡且离开后隐藏", async ({ page }) => {
  test.setTimeout(45000);
  await page.goto("/#/space");
  await expect(page.locator(".room-pin:visible")).toHaveCount(0);
  await walkTo(page, { x: .5, z: 2.4 });
  const besideWall = await position(page);
  await expect(page.locator(".room-world")).toHaveAttribute("data-nearby-station", "shop");
  await expect(page.locator(".room-pin--shop")).toBeVisible();
  await expect(page.locator(".room-pin:visible")).toHaveCount(1);
  await page.goto("/#/furnish");
  await page.getByRole("tab", { name: "户型设计", exact: true }).click();
  await page.getByRole("button", { name: "画墙", exact: true }).click();
  await clickGrid(page, 5, 8); await clickGrid(page, 8, 8);
  await expect.poll(async () => (await savedRoom(page)).walls?.length).toBe(1);
  await page.getByRole("button", { name: "关闭布置房间", exact: true }).click();
  expect((await position(page)).x).toBeCloseTo(besideWall.x, 2);
  expect((await position(page)).z).toBeCloseTo(besideWall.z, 2);
  await expect(page.locator(".room-pin--shop")).toBeHidden();
  await expect(page.locator(".room-world")).toHaveAttribute("data-nearby-station", "");
  await page.goto("/#/furnish");
  await page.getByRole("tab", { name: "户型设计", exact: true }).click();
  await page.getByRole("button", { name: "留门洞", exact: true }).click();
  await clickGrid(page, 6.5, 8);
  await expect.poll(async () => (await savedRoom(page)).walls?.[0].door).toBe(true);
  await page.getByRole("button", { name: "关闭布置房间", exact: true }).click();
  expect((await position(page)).x).toBeCloseTo(besideWall.x, 2);
  expect((await position(page)).z).toBeCloseTo(besideWall.z, 2);
  await expect(page.locator(".room-pin--shop")).toBeVisible();
  await walkTo(page, { x: 2, z: 1 });
  await expect(page.locator(".room-pin:visible")).toHaveCount(0);
});

for (const width of [390, 320]) {
  test(`窗户楼梯与日照设置在${width}px触屏宽度内可编辑`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await enableSecondFloor(page);
    for (const name of ["窗户", "楼梯", "四季日照"] as const) {
      await openComponents(page, name);
      const save = page.getByRole("button", { name: name === "窗户" ? "保存窗户" : name === "楼梯" ? "保存楼梯" : "保存四季与日照", exact: true });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(".room-panel__body").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      const toast = page.getByRole("button", { name: "关闭提示", exact: true });
      if (await toast.isVisible()) await toast.click();
      await page.screenshot({ path: `artifacts/house-components-${name}-${width}.png`, fullPage: true });
    }
  });
}

test("窗户沿外墙拖动、楼梯整体搬动可保存，撤销手势与冲突位置不写入", async ({ page }) => {
  await enableSecondFloor(page);
  await openComponents(page, "窗户");
  const plan = page.getByLabel("户型平面图", { exact: true });
  const grid = async (x: number, y: number) => plan.evaluate((el, value) => {
    const result = new DOMPoint(value.x, value.y).matrixTransform((el as SVGSVGElement).getScreenCTM()!);
    return { x: result.x, y: result.y };
  }, { x, y });
  const drag = async (fromX: number, fromY: number, toX: number, toY: number, cancel = false) => {
    await plan.scrollIntoViewIfNeeded();
    const from = await grid(fromX, fromY), to = await grid(toX, toY);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  };
  await drag(10.95, 5, 9.95, 5);
  await expect.poll(async () => (await savedRoom(page)).stairs?.x).toBeCloseTo(9.95);
  await drag(7.8, 0, 8.8, 0);
  await expect.poll(async () => (await savedRoom(page)).windows?.find((window: { id: string }) => window.id === "north-1-1")?.offset).toBe(8.8);
  const beforeCancel = await savedRoom(page);
  await drag(8.8, 0, 10, 0, true);
  expect(await savedRoom(page)).toEqual(beforeCancel);
  await drag(9.95, 5, 3.5, 5);
  await expect(page.getByRole("alert")).toContainText(/家具|重叠|占/);
  expect(await savedRoom(page)).toEqual(beforeCancel);
});

test("第一视角靠近高任务板时说明不因超出视野而消失，三种宽度均能按E使用", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/#/space");
  await walkTo(page, { x: .1, z: -2 });
  await walkTo(page, { x: -3.5, z: -2 });
  await walkTo(page, { x: -3.5, z: -3.8 });
  await expect(page.locator(".room-world")).toHaveAttribute("data-nearby-station", "vision");
  await page.getByRole("button", { name: "第一视角", exact: true }).click();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
    const pin = page.locator(".room-pin--vision");
    await expect(pin).toBeVisible();
    await expect(page.locator(".room-pin:visible")).toHaveCount(1);
    const bounds = (await pin.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `artifacts/house-nearby-first-person-${width}.png`, fullPage: true });
    await page.keyboard.press("e");
    await expect(page.getByRole("dialog", { name: "愿景板", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "关闭愿景板", exact: true }).click();
  }
});
