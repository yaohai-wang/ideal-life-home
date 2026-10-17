import { test, expect } from "./fixtures";
import { PerspectiveCamera, Vector3 } from "three";

test("用户开启和命名三层，二三层空白独立布置，模块页面不重复楼层导航", async ({
  page,
}) => {
  await page.goto("/#/space");
  await expect(
    page.getByRole("group", { name: "我的楼层" }).getByRole("button"),
  ).toHaveCount(2);
  await expect(page.locator(".room-pin:visible")).toHaveCount(0);
  await page.getByRole("button", { name: "自定义楼层" }).click();
  const furnish = page.getByRole("dialog", { name: "布置房间" });
  await furnish.getByLabel("开启几层").selectOption("3");
  await furnish.getByLabel("2 层的名字").fill("我的画室");
  await furnish.getByLabel("3 层的名字").fill("星空阁楼");
  await furnish.getByRole("button", { name: "保存小屋设置" }).click();
  await expect(page.getByRole("status")).toContainText("小屋规划已保存");
  await furnish.getByRole("button", { name: "关闭布置房间" }).click();
  await page
    .getByRole("button", { name: "2 层 · 我的画室", exact: true })
    .click();
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "2");
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "0",
  );
  await expect(page.locator(".room-pin")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "布置这一层" }),
  ).toBeVisible();
  await page.screenshot({
    path: "artifacts/room-empty-studio.png",
    fullPage: true,
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /愿景板/ })
    .click();
  await expect(page.getByRole("dialog", { name: "愿景板" })).toBeVisible();
  await expect(page.getByRole("group", { name: "我的楼层" })).toHaveCount(0);
  await page.getByRole("button", { name: "关闭愿景板" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /家具商店/ })
    .click();
  await page.getByRole("button", { name: "购买好眠小床", exact: true }).click();
  await page.getByRole("button", { name: "关闭家具商店" }).click();
  await page.getByRole("button", { name: "布置这一层" }).click();
  const bedCard = furnish.getByRole("button", {
    name: "拖动摆放好眠小床",
    exact: true,
  });
  const cardBounds = (await bedCard.boundingBox())!;
  const roomBounds = (await page
    .getByRole("img", { name: "可旋转的三维房间" })
    .boundingBox())!;
  const aspect = roomBounds.width / roomBounds.height;
  const camera = new PerspectiveCamera(35, aspect, 0.1, 100);
  const target = new Vector3(0, 1, 0);
  camera.position
    .set(12 * 1.12, 12 * 1.06, 12 * 1.45)
    .sub(target)
    .multiplyScalar(Math.max(1, 1.22 / aspect))
    .add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const drop = new Vector3(3 + 1 - 6, 0, 3 + 1 - 5).project(camera);
  await page.mouse.move(
    cardBounds.x + cardBounds.width / 2,
    cardBounds.y + cardBounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    roomBounds.x + ((drop.x + 1) * roomBounds.width) / 2,
    roomBounds.y + ((1 - drop.y) * roomBounds.height) / 2,
    { steps: 16 },
  );
  await page.mouse.up();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "1",
  );
  await furnish.getByRole("button", { name: "关闭布置房间" }).click();
  await page
    .getByRole("button", { name: "3 层 · 星空阁楼", exact: true })
    .click();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "0",
  );
  await expect(page.locator(".room-pin")).toHaveCount(0);
  await page.reload();
  await page
    .getByRole("button", { name: "2 层 · 我的画室", exact: true })
    .click();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "1",
  );
  await page
    .getByRole("button", { name: "1 层 · 日常小屋", exact: true })
    .click();
  await expect(page.locator(".room-pin:visible")).toHaveCount(0);
  await expect(page.getByRole("navigation").getByRole("button")).toHaveCount(9);
});

test("已保存窗户时楼层可从三层减至单层，重新开启后保留楼上窗户设置", async ({ page }) => {
  test.setTimeout(45000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/#/furnish");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  const readWindows = () => page.evaluate(async () => {
    const { readCurrentContext } = await import(new URL("/src/storage/db.ts", location.href).href);
    const { getWindows } = await import(new URL("/src/room/house-layout.ts", location.href).href);
    const { room } = await readCurrentContext();
    return {
      floors: room.floors ?? 1,
      saved: room.windows as Array<{ id: string; floorLevel: number; width: number; open: boolean }> | undefined,
      active: getWindows(room) as Array<{ id: string; floorLevel: number; width: number; open: boolean }>,
    };
  });
  const setFloors = async (floors: number) => {
    await page.getByLabel("开启几层").selectOption(String(floors));
    await page.getByRole("button", { name: "保存小屋设置", exact: true }).click();
    await expect.poll(async () => (await readWindows()).floors).toBe(floors);
    await expect(page.getByRole("group", { name: "我的楼层" }).getByRole("button", { name: /^[123] 层 ·/ })).toHaveCount(floors);
    await expect(page.getByRole("alert")).toHaveCount(0);
  };
  const openWindows = async () => {
    await page.getByRole("tab", { name: "户型设计", exact: true }).click();
    await page.getByRole("tablist", { name: "房屋部件" }).getByRole("tab", { name: "窗户", exact: true }).click();
  };

  expect((await readWindows()).floors).toBe(1);
  await setFloors(3);
  await openWindows();
  const topWindow = (await readWindows()).active.find(window => window.floorLevel === 3)!;
  await page.getByLabel("选择窗户", { exact: true }).selectOption(topWindow.id);
  await expect(page.getByLabel("窗户所在楼层", { exact: true })).toHaveValue("3");
  await page.getByLabel("窗户宽度（米）", { exact: true }).fill("2.4");
  await page.getByLabel(/^打开这扇窗/).check();
  await page.getByRole("button", { name: "保存窗户", exact: true }).click();
  await expect.poll(async () => (await readWindows()).saved?.find(window => window.id === topWindow.id)).toMatchObject({ width: 2.4, floorLevel: 3, open: true });
  const savedBeforeReduction = (await readWindows()).saved!;
  expect(savedBeforeReduction).toHaveLength(6);
  const upperWindows = savedBeforeReduction.filter(window => window.floorLevel > 1);
  expect(upperWindows).toHaveLength(4);

  for (const floors of [2, 1]) {
    await setFloors(floors);
    const state = await readWindows();
    expect(state.saved).toEqual(savedBeforeReduction);
    expect(state.active).toEqual(savedBeforeReduction.filter(window => window.floorLevel <= floors));
    await expect(page.getByLabel("选择窗户", { exact: true }).locator("option")).toHaveCount(floors * 2);
  }
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1");
  const firstFloorWindow = (await readWindows()).active[0];
  await page.getByLabel("选择窗户", { exact: true }).selectOption(firstFloorWindow.id);
  await page.getByLabel("窗户宽度（米）", { exact: true }).fill("2.2");
  await page.getByLabel(/^打开这扇窗/).check();
  await page.getByRole("button", { name: "保存窗户", exact: true }).click();
  await expect.poll(async () => (await readWindows()).saved?.find(window => window.id === firstFloorWindow.id)).toMatchObject({ width: 2.2, floorLevel: 1, open: true });
  expect((await readWindows()).saved?.filter(window => window.floorLevel > 1)).toEqual(upperWindows);

  await page.reload();
  await openWindows();
  const afterReload = await readWindows();
  expect(afterReload.floors).toBe(1);
  expect(afterReload.active).toHaveLength(2);
  expect(afterReload.saved?.filter(window => window.floorLevel > 1)).toEqual(upperWindows);
  await expect(page.getByLabel("选择窗户", { exact: true }).locator("option")).toHaveCount(2);
  await page.getByLabel("选择窗户", { exact: true }).selectOption(firstFloorWindow.id);
  await expect(page.getByLabel("窗户宽度（米）", { exact: true })).toHaveValue("2.2");
  await expect(page.getByLabel(/^打开这扇窗/)).toBeChecked();

  await setFloors(3);
  const restored = await readWindows();
  expect(restored.active).toHaveLength(6);
  expect(restored.active.filter(window => window.floorLevel > 1)).toEqual(upperWindows);
  expect(restored.active.find(window => window.id === firstFloorWindow.id)).toMatchObject({ width: 2.2, floorLevel: 1, open: true });
  await page.getByLabel("选择窗户", { exact: true }).selectOption(topWindow.id);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "3");
  await expect(page.getByLabel("窗户宽度（米）", { exact: true })).toHaveValue("2.4");
  await expect(page.getByLabel(/^打开这扇窗/)).toBeChecked();
  await page.getByLabel("选择窗户", { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "artifacts/floors-window-regression.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("玄关零钱包记录真实收支与存钱进度，刷新保留且不影响成长积分", async ({
  page,
}) => {
  await page.goto("/#/space");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  await page.getByRole("navigation").getByRole("button", { name: /零钱包/ }).click();
  const wallet = page.getByRole("dialog", { name: "零钱包" });
  await expect(
    wallet.getByRole("region", { name: "真实零钱余额" }),
  ).toContainText("0.00");
  await wallet.getByRole("button", { name: "记一笔" }).click();
  await wallet
    .locator(".pocket-wallet__toggle")
    .getByRole("button", { name: "收入", exact: true })
    .click();
  await wallet.getByLabel("记账金额").fill("2500.25");
  await wallet.getByLabel("记账分类").selectOption("兼职");
  await wallet.getByLabel("记账备注").fill("周末摄影收入");
  await wallet.getByRole("button", { name: "记好这一笔" }).click();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,500.25元");
  await wallet.getByRole("button", { name: "记一笔" }).click();
  await wallet
    .locator(".pocket-wallet__toggle")
    .getByRole("button", { name: "支出", exact: true })
    .click();
  await wallet.getByLabel("记账金额").fill("35.80");
  await wallet.getByLabel("记账备注").fill("今天的晚饭");
  await wallet.getByRole("button", { name: "记好这一笔" }).click();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,464.45元");
  await wallet.getByRole("button", { name: "写下愿望" }).click();
  await wallet.getByLabel("我的存钱愿望").fill("周末去海边");
  await wallet.getByLabel("存钱目标金额").fill("1000");
  await wallet.getByLabel("目前已攒金额").fill("250");
  await wallet.getByRole("button", { name: "保存愿望" }).click();
  await expect(
    wallet.getByRole("progressbar", { name: "周末去海边" }),
  ).toHaveAttribute("aria-valuenow", "250");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  await page.reload();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,464.45元");
  await expect(wallet.locator(".pocket-wallet__entries li")).toHaveCount(2);
  await wallet
    .locator(".pocket-wallet__filters")
    .getByRole("button", { name: "收入", exact: true })
    .click();
  await expect(wallet.locator(".pocket-wallet__entries li")).toHaveCount(1);
  await wallet
    .locator(".pocket-wallet__filters")
    .getByRole("button", { name: "全部", exact: true })
    .click();
  await page.screenshot({
    path: "artifacts/room-pocket-wallet.png",
    fullPage: true,
  });
  await wallet.getByRole("button", { name: "移除今天的晚饭记录" }).click();
  await wallet.getByRole("button", { name: "移除", exact: true }).click();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,500.25元");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(wallet.getByRole("heading", { name: "零钱包" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/room-pocket-wallet-mobile.png",
    fullPage: true,
  });
});
