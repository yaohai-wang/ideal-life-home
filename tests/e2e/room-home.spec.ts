import { test, expect } from "./fixtures";
import { PerspectiveCamera, Vector3 } from "three";

test("三维房间入口、旋转缩放、基础家具购买摆放与刷新保存", async ({ page }) => {
  await page.goto("/#/space");
  await expect(page.getByRole("heading", { name: "我的房间" })).toBeVisible();
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  const canvas = page.getByRole("img", { name: "可旋转的三维房间" });
  await expect(canvas).toBeVisible();
  const before = await canvas.evaluate((el: HTMLCanvasElement) =>
    el.toDataURL(),
  );
  const bounds = (await canvas.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width * 0.6,
    bounds.y + bounds.height * 0.6,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width * 0.6 + 170,
    bounds.y + bounds.height * 0.6,
    { steps: 12 },
  );
  await page.mouse.up();
  await page.waitForTimeout(300);
  const after = await canvas.evaluate((el: HTMLCanvasElement) =>
    el.toDataURL(),
  );
  expect(after).not.toEqual(before);
  await page.getByRole("button", { name: "重置房间视角" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /家具商店/ })
    .click();
  const shop = page.getByRole("dialog", { name: "家具商店" });
  await expect(shop.getByLabel("家具小提示", { exact: true })).toBeVisible();
  await shop.getByRole("button", { name: "购买好眠小床", exact: true }).click();
  await expect(page.locator(".game-wallet strong")).toHaveText("200");
  await expect(shop.getByLabel("家具小提示", { exact: true })).toHaveCount(0);
  await shop.getByRole("button", { name: "关闭家具商店" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /布置房间/ })
    .click();
  const furnish = page.getByRole("dialog", { name: "布置房间" });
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
  const drop = new Vector3(7 + 1 - 6, 0, 1 + 1 - 5).project(camera);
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
  await expect(page.getByRole("status")).toContainText("家具位置已保存");
  await furnish.getByRole("button", { name: "关闭布置房间" }).click();
  await page.reload();
  await expect(page.locator(".game-wallet strong")).toHaveText("200");
  const saved = await page.evaluate(async () => {
    const { db } = await import(
      new URL("/src/storage/db.ts", location.href).href
    );
    return (await db.items.toArray())[0];
  });
  expect(saved).toMatchObject({
    catalogId: "bed",
    state: "placed",
    x: 7,
    y: 1,
  });
  await page.screenshot({
    path: "artifacts/room-home-desktop.png",
    fullPage: true,
  });
  await page.goto("/#/shop");
  await expect(page.getByLabel("家具小提示", { exact: true })).toHaveCount(0);
});

test("一至两年愿景与每日自然语言评估自动计分，同日重放无额外积分", async ({
  page,
}) => {
  let dailyGoal = "";
  await page.route("**/api/life/plan", async (route) => {
    const body = route.request().postDataJSON();
    expect(body.horizonYears).toBe(2);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: body.operationId,
        kind: "life",
        status: "completed",
        result: {
          summary: "你向往专注设计工作，也有时间运动、做饭和休息的生活。",
          goals: [
            {
              title: "完成作品集并转行设计",
              direction: "事业",
              importance: 5,
              reason: "转行是你明确的长期目标。",
            },
          ],
        },
      }),
    });
  });
  await page.route("**/api/daily/evaluate", async (route) => {
    const body = route.request().postDataJSON();
    dailyGoal = body.goals[0].id;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: body.operationId,
        kind: "daily",
        status: "completed",
        result: [
          {
            title: "完成作品集首页",
            goalId: dailyGoal,
            category: "goal",
            importance: 5,
            effort: 4,
            reason: "为转行目标积累具体作品。",
          },
          {
            title: "自己做了晚饭",
            goalId: null,
            category: "meal",
            importance: 1,
            effort: 1,
            reason: "照顾基础生活。",
          },
          {
            title: "按时睡觉",
            goalId: null,
            category: "sleep",
            importance: 1,
            effort: 1,
            reason: "照顾基础作息。",
          },
        ],
      }),
    });
  });
  await page.goto("/#/life");
  const vision = page.getByRole("dialog", { name: "愿景板" });
  await vision
    .getByRole("textbox", { name: "想做成什么", exact: true })
    .fill("两年内完成作品集并转行设计");
  await vision.getByRole("button", { name: "下一步", exact: true }).click();
  await vision.getByRole("button", { name: "2 年后", exact: true }).click();
  await vision
    .getByRole("textbox", { name: "期待怎样的日常", exact: true })
    .fill("做喜欢的工作，也有余裕做饭运动和休息");
  await vision.getByRole("button", { name: "整理愿景", exact: true }).click();
  await expect(vision.getByRole("textbox", { name: "你向往的生活", exact: true })).toHaveValue("你向往专注设计工作，也有时间运动、做饭和休息的生活。");
  await vision.getByRole("button", { name: "下一步", exact: true }).click();
  await vision.getByRole("button", { name: "完成", exact: true }).click();
  await expect(vision.getByRole("button", { name: "调整愿景", exact: true })).toBeVisible();
  await expect(
    vision.getByText("完成作品集并转行设计", { exact: true }),
  ).toBeVisible();
  await vision.getByRole("button", { name: "关闭愿景板" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /今日手记/ })
    .click();
  const journal = page.getByRole("dialog", { name: "今日手记" });
  await expect(journal.getByLabel("积分小提示", { exact: true })).toBeVisible();
  await journal
    .getByLabel("今天我做了这些事")
    .fill("完成作品集首页，做了晚饭，按时睡觉");
  await journal.getByRole("button", { name: /交给 AI/ }).click();
  await expect(page.locator(".game-wallet strong")).toHaveText("353");
  await expect(journal.locator(".journal-records article")).toHaveCount(3);
  await expect(journal.getByLabel("积分小提示", { exact: true })).toHaveCount(0);
  await journal
    .getByLabel("今天我做了这些事")
    .fill("完成作品集首页，做了晚饭，按时睡觉");
  await journal.getByRole("button", { name: /交给 AI/ }).click();
  await expect(page.getByRole("status")).toContainText("未重复加点");
  await expect(page.locator(".game-wallet strong")).toHaveText("353");
  await page.reload();
  await expect(page.locator(".game-wallet strong")).toHaveText("353");
  await expect(page.locator(".journal-records article")).toHaveCount(3);
  await expect(page.getByLabel("积分小提示", { exact: true })).toHaveCount(0);
  await page.goto("/#/settings");
  await expect(page.getByRole("dialog", { name: "设置与备份" })).toBeVisible();
  await expect(page.getByLabel("AI 小提示", { exact: true })).toHaveCount(0);
  await page.getByText("使用说明", { exact: true }).click();
  await page.getByText("积分怎么算", { exact: true }).click();
  await expect(page.getByText(/全部记录每天最多 160 点/)).toBeVisible();
});

test("一次性说明可以提前关闭，刷新和切换页面后不再出现", async ({ page }) => {
  await page.goto("/#/goals");
  await page.getByRole("button", { name: "不再显示积分小提示" }).click();
  await page.reload();
  await expect(page.getByRole("dialog", { name: "今日手记" })).toBeVisible();
  await expect(page.getByLabel("积分小提示", { exact: true })).toHaveCount(0);
  await page.goto("/#/settings");
  await page.getByRole("button", { name: "不再显示AI 小提示" }).click();
  await page.reload();
  await expect(page.getByRole("dialog", { name: "设置与备份" })).toBeVisible();
  await expect(page.getByLabel("AI 小提示", { exact: true })).toHaveCount(0);
  await page.getByText("使用说明", { exact: true }).click();
  await page.getByText("AI 模型信息", { exact: true }).click();
  await expect(page.locator(".model-routing")).toBeVisible();
});

test("AI不可用时保留文本，不奖励未评估的行动", async ({ page }) => {
  await page.goto("/#/life");
  const vision = page.getByRole("dialog", { name: "愿景板" });
  await vision.getByRole("textbox", { name: "想做成什么", exact: true }).fill("完成作品集");
  await vision.getByRole("button", { name: "下一步", exact: true }).click();
  await vision
    .getByRole("textbox", { name: "期待怎样的日常", exact: true })
    .fill("每天有时间专注创作和休息");
  await vision.getByRole("button", { name: "整理愿景", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("未启用真实 AI");
  await page.reload();
  await expect(vision.getByRole("textbox", { name: "期待怎样的日常", exact: true })).toHaveValue("每天有时间专注创作和休息");
  await vision.getByRole("button", { name: "上一步", exact: true }).click();
  await expect(vision.getByRole("textbox", { name: "想做成什么", exact: true })).toHaveValue("完成作品集");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
});

test("移动端房间和工具栏无页面横向溢出", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/space");
  await expect(page.getByRole("heading", { name: "我的房间" })).toBeVisible();
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  await page.getByRole("button", { name: "关闭提示" }).click();
  await expect(
    page.getByRole("navigation").getByRole("button", { name: /今日手记/ }),
  ).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: innerWidth,
  }));
  expect(dimensions.scroll).toBe(dimensions.width);
  await page.screenshot({
    path: "artifacts/room-home-mobile.png",
    fullPage: true,
  });
});

test("三维照片、墙纸与备份恢复可用，恢复后不重发启动资金", async ({ page }) => {
  await page.goto("/#/shop");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  const shop = page.getByRole("dialog", { name: "家具商店" });
  await shop.getByRole("button", { name: "购买晴空墙纸" }).click();
  await expect(page.locator(".game-wallet strong")).toHaveText("260");
  await shop.getByRole("button", { name: "关闭家具商店" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /布置房间/ })
    .click();
  const furnish = page.getByRole("dialog", { name: "布置房间" });
  await furnish.getByRole("button", { name: /晴空墙纸/ }).click();
  await expect(page.getByRole("status")).toContainText("材质已保存");
  await furnish.getByRole("button", { name: /保存一张房间照片/ }).click();
  await expect(page.getByRole("status")).toContainText("房间照片已保存");
  const backup = await page.evaluate(async () => {
    const { db } = await import(
      new URL("/src/storage/db.ts", location.href).href
    );
    const { exportBackup, inspectBackup, restoreBackup } = await import(
      new URL("/src/domain/backup.ts", location.href).href
    );
    const { grantStarterPoints } = await import(
      new URL("/src/domain/life-journal.ts", location.href).href
    );
    const { blob } = await exportBackup();
    const preview = await inspectBackup(blob);
    const meta = (await db.meta.get("singleton"))!;
    await restoreBackup(preview, meta.revision);
    const grant = await grantStarterPoints();
    const wallet = (await db.wallets.toArray())[0];
    return {
      grant,
      wallet,
      snapshots: await db.snapshots.count(),
      imageSize: (await db.images.toArray())[0].size,
      item: (await db.items.toArray())[0],
    };
  });
  expect(backup.grant).toBe(0);
  expect(backup.wallet).toMatchObject({ spendable: 260, lifetimeGrowth: 0 });
  expect(backup.snapshots).toBe(1);
  expect(backup.imageSize).toBeGreaterThan(1000);
  expect(backup.item).toMatchObject({ catalogId: "wall-sky", state: "wall" });
});

test("刷新后查询同一AI操作，恢复结果只保存一次", async ({ page }) => {
  await page.goto("/#/space");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  const operation = await page.evaluate(async () => {
    const { beginAiOperation } = await import(
      new URL("/src/domain/ai-operations.ts", location.href).href
    );
    const { saveLifePlan } = await import(
      new URL("/src/domain/life-journal.ts", location.href).href
    );
    const { updateAiOperation } = await import(
      new URL("/src/domain/ai-operations.ts", location.href).href
    );
    const { db } = await import(
      new URL("/src/storage/db.ts", location.href).href
    );
    const planId = crypto.randomUUID();
    await beginAiOperation({
      id: planId,
      kind: "life",
      inputSnapshot: {
        goalsText: "学习设计",
        idealLife: "有时间创作",
        horizonYears: 1,
      },
    });
    await updateAiOperation(planId, "received", {
      result: {
        summary: "你向往有时间创作的生活。",
        goals: [
          {
            title: "完成设计作品集",
            direction: "事业",
            importance: 5,
            reason: "这是你的主要方向。",
          },
        ],
      },
    });
    await saveLifePlan(planId);
    const goals = await db.goals.toArray();
    const id = crypto.randomUUID();
    await beginAiOperation({
      id,
      kind: "daily",
      inputSnapshot: {
        text: "完成作品集首页",
        day: new Date().toLocaleDateString("sv-SE"),
        goals,
      },
    });
    await updateAiOperation(id, "running");
    return { id, goalId: goals[0].id };
  });
  let posts = 0;
  await page.route("**/api/daily/evaluate", (route) => {
    posts++;
    return route.fulfill({ status: 500, body: "unexpected" });
  });
  await page.route(`**/api/operations/${operation.id}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: operation.id,
        kind: "daily",
        status: "completed",
        result: [
          {
            title: "完成作品集首页",
            goalId: operation.goalId,
            category: "goal",
            importance: 5,
            effort: 4,
            reason: "推进设计目标。",
          },
        ],
      }),
    }),
  );
  await page.goto("/#/goals");
  await page.getByRole("button", { name: "看看结果" }).click();
  await expect(page.locator(".game-wallet strong")).toHaveText("346");
  await page.reload();
  await expect(page.locator(".game-wallet strong")).toHaveText("346");
  await expect(page.locator(".journal-records article")).toHaveCount(1);
  expect(posts).toBe(0);
});
