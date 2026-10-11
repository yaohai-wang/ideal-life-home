import type { Locator, Page } from "@playwright/test";
import { PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from "three";
import { test, expect } from "./fixtures";

// Screen coordinates come from the public room dimensions and its initial view.
// Interactions still go through real browser pointers and the rendered canvas.
async function roomView(page: Page) {
  const bounds = (await page
    .getByRole("img", { name: "可旋转的三维房间" })
    .boundingBox())!;
  const room = await page.evaluate(async () => {
    const { readCurrentContext } = await import(
      new URL("/src/storage/db.ts", location.href).href
    );
    return (await readCurrentContext()).room;
  });
  const aspect = bounds.width / bounds.height;
  const camera = new PerspectiveCamera(35, aspect, 0.1, 100);
  const target = new Vector3(0, 1, 0);
  camera.position
    .set(room.width * 1.12, room.width * 1.06, room.width * 1.45)
    .sub(target)
    .multiplyScalar(Math.max(1, 1.22 / aspect))
    .add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const screen = (point: Vector3) => {
    const projected = point.clone().project(camera);
    return {
      x: bounds.x + ((projected.x + 1) * bounds.width) / 2,
      y: bounds.y + ((1 - projected.y) * bounds.height) / 2,
    };
  };
  return {
    bounds,
    camera,
    screen,
    center: (x: number, y: number, width = 2, height = 2) =>
      new Vector3(
        x + width / 2 - room.width / 2,
        0,
        y + height / 2 - room.height / 2,
      ),
  };
}

async function item(page: Page, catalogId: string) {
  return page.evaluate(async (id) => {
    const { db } = await import(
      new URL("/src/storage/db.ts", location.href).href
    );
    return (await db.items.toArray()).find(
      (row: { catalogId: string }) => row.catalogId === id,
    );
  }, catalogId);
}

async function revision(page: Page) {
  return page.evaluate(async () => {
    const { readCurrentContext } = await import(
      new URL("/src/storage/db.ts", location.href).href
    );
    return (await readCurrentContext()).room.revision;
  });
}

async function openFurniture(page: Page, purchases = ["好眠小床"]) {
  await page.goto("/#/shop");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  for (const name of purchases) {
    const button = page.getByRole("button", {
      name: `购买${name}`,
      exact: true,
    });
    await button.click();
    await expect(button).toBeEnabled();
    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const { db } = await import(
            new URL("/src/storage/db.ts", location.href).href
          );
          return db.items.count();
        }),
      )
      .toBe(purchases.indexOf(name) + 1);
  }
  await page.getByRole("button", { name: "关闭家具商店" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /布置房间/ })
    .click();
  await expect(page.getByRole("dialog", { name: "布置房间" })).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: /坐标/ })).toHaveCount(0);
}

async function beginDrag(page: Page, card: Locator) {
  await card.scrollIntoViewIfNeeded();
  const bounds = (await card.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
}

async function dragCard(
  page: Page,
  name: string,
  x: number,
  y: number,
  width = 2,
  height = 2,
  valid = true,
) {
  const view = await roomView(page);
  const point = view.screen(view.center(x, y, width, height));
  await beginDrag(
    page,
    page.getByRole("button", { name: `拖动摆放${name}`, exact: true }),
  );
  await page.mouse.move(point.x, point.y, { steps: 16 });
  await expect(page.locator(".furniture-drag-cursor")).toHaveAttribute(
    "data-valid",
    String(valid),
  );
  await expect(page.locator(".furniture-drag-cursor")).toHaveAttribute(
    "data-inside",
    "true",
  );
  if (valid)
    await expect(page.locator(".furniture-drag-cursor")).toContainText(
      "松手放在这里",
    );
  await page.mouse.up();
}

test("家具和植物直接从背包拖入，落地自动保存并在刷新后保留", async ({
  page,
}) => {
  await openFurniture(page, ["好眠小床", "慢长蕨叶"]);
  await dragCard(page, "好眠小床", 6, 3);
  await expect
    .poll(() => item(page, "bed"))
    .toMatchObject({ state: "placed", x: 6, y: 3, floorLevel: 1 });
  await dragCard(page, "慢长蕨叶", 9, 4, 1, 1);
  await expect
    .poll(() => item(page, "fern"))
    .toMatchObject({ state: "placed", x: 9, y: 4, floorLevel: 1 });
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "2",
  );
  await page.getByRole("button", { name: "关闭布置房间" }).click();
  await page.reload();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "2",
  );
  expect(await item(page, "bed")).toMatchObject({ x: 6, y: 3 });
  expect(await item(page, "fern")).toMatchObject({ x: 9, y: 4 });
  await page.screenshot({
    path: "artifacts/furniture-drag-placed.png",
    fullPage: true,
  });
});

test("已放置家具可直接拖动，拖拽保持视角，新的位置自动保存", async ({
  page,
}) => {
  await openFurniture(page);
  await dragCard(page, "好眠小床", 6, 3);
  await expect
    .poll(() => item(page, "bed"))
    .toMatchObject({ state: "placed", x: 6, y: 3 });
  const view = await roomView(page);
  const original = view.center(6, 3);
  const from = view.screen(original.clone().setY(0.74));
  const ray = new Raycaster();
  ray.setFromCamera(
    new Vector2(
      ((from.x - view.bounds.x) / view.bounds.width) * 2 - 1,
      1 - ((from.y - view.bounds.y) / view.bounds.height) * 2,
    ),
    view.camera,
  );
  const hit = ray.ray.intersectPlane(
    new Plane(new Vector3(0, 1, 0), 0),
    new Vector3(),
  )!;
  const offset = original.clone().sub(hit);
  const to = view.screen(view.center(6, 5).sub(offset));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 16 });
  await page.mouse.up();
  await expect
    .poll(() => item(page, "bed"))
    .toMatchObject({ state: "placed", x: 6, y: 5 });
  await page.reload();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "1",
  );
  expect(await item(page, "bed")).toMatchObject({ x: 6, y: 5 });
});

test("碰撞、房间外释放与取消拖拽均不写入家具位置", async ({ page }) => {
  await openFurniture(page, ["好眠小床", "慢长蕨叶"]);
  await dragCard(page, "好眠小床", 6, 3);
  await expect.poll(() => item(page, "bed")).toMatchObject({ state: "placed" });
  const before = await revision(page);
  // The former (3,3) fixture is now occupied by the movable journal desk.
  // Confirm functional furniture blocks new purchases, then test other failures.
  await dragCard(page, "好眠小床", 3, 3, 2, 2, false);
  expect(await item(page, "bed")).toMatchObject({ state: "placed", x: 6, y: 3 });
  expect(await revision(page)).toBe(before);
  // The pointer remains over the canvas, but a two-cell bed cannot cross the room edge.
  await dragCard(page, "好眠小床", 11, 4, 2, 2, false);
  expect(await item(page, "bed")).toMatchObject({
    state: "placed",
    x: 6,
    y: 3,
  });
  expect(await revision(page)).toBe(before);
  await dragCard(page, "慢长蕨叶", 6, 3, 1, 1, false);
  expect(await item(page, "fern")).toMatchObject({ state: "inventory" });
  expect(await revision(page)).toBe(before);
  const fern = page.getByRole("button", {
    name: "拖动摆放慢长蕨叶",
    exact: true,
  });
  await beginDrag(page, fern);
  await page.mouse.move(18, 18, { steps: 12 });
  await expect(page.locator(".furniture-drag-cursor")).toHaveAttribute(
    "data-valid",
    "false",
  );
  await page.mouse.up();
  expect(await item(page, "fern")).toMatchObject({ state: "inventory" });
  expect(await revision(page)).toBe(before);
  const view = await roomView(page);
  const validPoint = view.screen(view.center(9, 4, 1, 1));
  await beginDrag(page, fern);
  await page.mouse.move(validPoint.x, validPoint.y, { steps: 12 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.getByRole("dialog", { name: "布置房间" })).toBeVisible();
  await expect(page.locator(".furniture-drag-cursor")).toHaveCount(0);
  expect(await item(page, "fern")).toMatchObject({ state: "inventory" });
  expect(await revision(page)).toBe(before);
});

test.describe("触屏拖放", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("手指可从背包拖家具入房间，系统取消手势时不保存", async ({ page }) => {
    await openFurniture(page, ["好眠小床", "慢长蕨叶"]);
    const view = await roomView(page);
    const target = view.screen(view.center(6, 3));
    const bed = page.getByRole("button", {
      name: "拖动摆放好眠小床",
      exact: true,
    });
    await bed.scrollIntoViewIfNeeded();
    const bounds = (await bed.boundingBox())!;
    const from = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ ...from, id: 1 }],
    });
    for (let step = 1; step <= 16; step++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          {
            x: from.x + ((target.x - from.x) * step) / 16,
            y: from.y + ((target.y - from.y) * step) / 16,
            id: 1,
          },
        ],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect
      .poll(() => item(page, "bed"))
      .toMatchObject({ state: "placed", x: 6, y: 3 });
    const revisionBeforeCancel = await revision(page);
    const fern = page.getByRole("button", {
      name: "拖动摆放慢长蕨叶",
      exact: true,
    });
    await fern.scrollIntoViewIfNeeded();
    const fernBounds = (await fern.boundingBox())!;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        {
          x: fernBounds.x + fernBounds.width / 2,
          y: fernBounds.y + fernBounds.height / 2,
          id: 2,
        },
      ],
    });
    const fernTarget = view.screen(view.center(9, 4, 1, 1));
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ ...fernTarget, id: 2 }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchCancel",
      touchPoints: [],
    });
    expect(await item(page, "fern")).toMatchObject({ state: "inventory" });
    expect(await revision(page)).toBe(revisionBeforeCancel);
    await page.screenshot({
      path: "artifacts/furniture-drag-mobile.png",
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
});
