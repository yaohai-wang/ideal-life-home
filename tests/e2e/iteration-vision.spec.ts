import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";

const thought = "我希望工作之外还有自己的生活，也能坚持画画";
const idealLife = "下班后有精力创作，周末有时间休息";
const summary = "我向往有精力创作、也有余裕休息的日常。";

function fixturePlan(count = 3) {
  return {
    summary,
    goals: Array.from({ length: count }, (_, index) => ({
      title: `生活方向 ${index + 1}`,
      direction: index % 2 ? "健康" : "创作",
      importance: index % 5 + 1,
      reason: "来自用户希望保留个人生活与创作时间的描述。",
    })),
  };
}

async function mockPlan(page: Page, count = 3) {
  const calls: Record<string, unknown>[] = [];
  await page.route("**/api/life/plan", async (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: body.operationId,
        kind: "life",
        status: "completed",
        result: fixturePlan(count),
      }),
    });
  });
  // Operation recovery must also remain entirely within the test fixture.
  await page.route("**/api/operations/**", (route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "测试中没有远端操作" }) }),
  );
  return calls;
}

async function formalVision(page: Page) {
  return page.evaluate(async () => {
    const { db } = await import(new URL("/src/storage/db.ts", location.href).href);
    const meta = await db.meta.get("singleton");
    const profile = await db.profiles.where("chapterId").equals(meta.currentChapterId).first();
    const goals = (await db.goals.where("chapterId").equals(meta.currentChapterId).toArray())
      .filter((goal: { status: string; horizonYears?: number }) => goal.status === "active" && goal.horizonYears)
      .sort((a: { priority?: number }, b: { priority?: number }) => (a.priority ?? 0) - (b.priority ?? 0));
    return { profile: profile ?? null, goals };
  });
}

async function openVision(page: Page) {
  await page.goto("/#/life");
  await page.getByRole('button', { name: '先体验本地小屋', exact: true }).click();
  await page.getByRole("button", { name: "进屋坐坐", exact: true }).click();
  await page.getByRole("button", { name: "跳过动画", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  const panel = page.getByRole("dialog", { name: "愿景板" });
  await expect(panel.getByRole("textbox", { name: "想做成什么", exact: true })).toBeVisible();
  return panel;
}

async function enterThought(panel: Locator) {
  await panel.getByRole("textbox", { name: "想做成什么", exact: true }).fill(thought);
  await panel.getByRole("button", { name: "下一步", exact: true }).click();
}

async function generatePlan(panel: Locator, fillOptional = false) {
  if (fillOptional) await panel.getByRole("textbox", { name: "期待怎样的日常", exact: true }).fill(idealLife);
  await panel.getByRole("button", { name: "整理愿景", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "你向往的生活", exact: true })).toHaveValue(summary);
}

async function expectCompactStep(page: Page, panel: Locator, actionName: string) {
  const size = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(size.content).toBeLessThanOrEqual(size.viewport);
  const panelSize = await panel.evaluate((element) => ({ content: element.scrollWidth, viewport: element.clientWidth }));
  expect(panelSize.content).toBeLessThanOrEqual(panelSize.viewport + 1);
  await expect(panel.getByRole("button", { name: actionName, exact: true })).toBeInViewport({ ratio: 1 });
}

test("AI 建议和手动修改均待确认才生效；改名保留目标身份、期限且不再请求 AI", async ({ page }) => {
  const calls = await mockPlan(page);
  const panel = await openVision(page);
  await enterThought(panel);
  // Ideal-life input is optional, so one concrete thought is enough to proceed.
  await generatePlan(panel);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ goalsText: thought, idealLife: "", horizonYears: 1 });
  expect(await formalVision(page)).toEqual({ profile: null, goals: [] });
  await panel.getByRole("button", { name: "下一步", exact: true }).click();
  await expect(panel.locator(".vision-goal")).toHaveCount(3);
  expect(await formalVision(page)).toEqual({ profile: null, goals: [] });
  await panel.getByRole("button", { name: "完成", exact: true }).click();
  await expect(panel.getByRole("button", { name: "修改文字", exact: true })).toBeVisible();
  // Give the fixture an established deadline. An immediate edit on the same
  // calendar day would otherwise fail to detect a deadline being reset.
  await page.evaluate(async () => {
    const { db } = await import(new URL("/src/storage/db.ts", location.href).href);
    const goals = await db.goals.toArray();
    await Promise.all(goals.map((goal: { id: string }) => db.goals.update(goal.id, {
      dueDate: "2027-01-15",
      createdAt: "2026-01-15T00:00:00.000Z",
    })));
  });
  const before = await formalVision(page);
  expect(before.profile.idealSummary).toBe(summary);
  expect(before.goals).toHaveLength(3);

  await panel.getByRole("button", { name: "修改文字", exact: true }).click();
  await panel.getByRole("textbox", { name: "你向往的生活", exact: true }).fill("我想把画画变成稳定而轻松的日常。");
  await panel.getByRole("button", { name: "下一步", exact: true }).click();
  await panel.locator(".vision-goal").getByRole("textbox").first().fill("每周留一个晚上画画");
  expect(await formalVision(page)).toEqual(before);
  await panel.getByRole("button", { name: "完成", exact: true }).click();
  await expect(panel.getByRole("button", { name: "修改文字", exact: true })).toBeVisible();
  const after = await formalVision(page);
  expect(calls).toHaveLength(1);
  expect(after.profile.id).toBe(before.profile.id);
  expect(after.profile.idealSummary).toBe("我想把画画变成稳定而轻松的日常。");
  expect(after.goals[0].title).toBe("每周留一个晚上画画");
  expect(after.goals.map(({ id, sourceId, dueDate, createdAt, horizonYears }: { id: string; sourceId: string; dueDate: string; createdAt: string; horizonYears: number }) => ({ id, sourceId, dueDate, createdAt, horizonYears })))
    .toEqual(before.goals.map(({ id, sourceId, dueDate, createdAt, horizonYears }: { id: string; sourceId: string; dueDate: string; createdAt: string; horizonYears: number }) => ({ id, sourceId, dueDate, createdAt, horizonYears })));
});

test("输入、所在步骤与待确认编辑刷新后恢复，不重复调用 AI", async ({ page }) => {
  const calls = await mockPlan(page);
  const panel = await openVision(page);
  await enterThought(panel);
  await panel.getByRole("textbox", { name: "期待怎样的日常", exact: true }).fill(idealLife);
  await panel.getByRole("button", { name: "2 年后", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "进屋坐坐", exact: true }).click();
  await page.getByRole("button", { name: "跳过动画", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(panel.getByRole("textbox", { name: "期待怎样的日常", exact: true })).toHaveValue(idealLife);
  await expect(panel.getByRole("button", { name: "2 年后", exact: true })).toHaveAttribute("aria-pressed", "true");
  await generatePlan(panel);
  expect(calls[0]).toMatchObject({ goalsText: thought, idealLife, horizonYears: 2 });
  await panel.getByRole("textbox", { name: "你向往的生活", exact: true }).fill("这是我改过、还没确认的生活描述。");
  await page.reload();
  await page.getByRole("button", { name: "进屋坐坐", exact: true }).click();
  await page.getByRole("button", { name: "跳过动画", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(panel.getByRole("textbox", { name: "你向往的生活", exact: true })).toHaveValue("这是我改过、还没确认的生活描述。");
  await panel.getByRole("button", { name: "下一步", exact: true }).click();
  await panel.locator(".vision-goal").getByRole("textbox").first().fill("保留草稿里的改名");
  await panel.locator(".vision-goal input[type='checkbox']").nth(1).uncheck();
  await page.reload();
  await page.getByRole("button", { name: "进屋坐坐", exact: true }).click();
  await page.getByRole("button", { name: "跳过动画", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(panel.locator(".vision-goal").getByRole("textbox").first()).toHaveValue("保留草稿里的改名");
  await expect(panel.locator(".vision-goal input[type='checkbox']").nth(1)).not.toBeChecked();
  expect(await formalVision(page)).toEqual({ profile: null, goals: [] });
  expect(calls).toHaveLength(1);
});

test("整理请求断网后保留输入与步骤，刷新也不提交正式愿景", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/life/plan", async (route) => { calls++; await route.abort("internetdisconnected"); });
  await page.route("**/api/operations/**", route => route.abort("internetdisconnected"));
  const panel = await openVision(page);
  await enterThought(panel);
  await panel.getByRole("textbox", { name: "期待怎样的日常", exact: true }).fill(idealLife);
  await panel.getByRole("button", { name: "整理愿景", exact: true }).click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "期待怎样的日常", exact: true })).toHaveValue(idealLife);
  await page.reload();
  await page.getByRole("button", { name: "进屋坐坐", exact: true }).click();
  await page.getByRole("button", { name: "跳过动画", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(panel.getByRole("textbox", { name: "期待怎样的日常", exact: true })).toHaveValue(idealLife);
  expect(await formalVision(page)).toEqual({ profile: null, goals: [] });
  const persisted = await page.evaluate(async () => { const { db } = await import(new URL("/src/storage/db.ts", location.href).href); return (await db.drafts.toArray()).filter((entry: { kind: string }) => entry.kind === "vision").map((entry: { data: unknown }) => entry.data); });
  expect(persisted).toEqual(expect.arrayContaining([expect.objectContaining({ goalsText: thought, idealLife, step: 2 })]));
  expect(calls).toBe(1);
  await expect(page.getByRole("button", { name: "可用积分 300，打开家具商店", exact: true })).toBeVisible();
});

test("暂时清空摘要或目标名的草稿也能刷新恢复，完成时才校验", async ({ page }) => {
  const calls = await mockPlan(page);
  const panel = await openVision(page);
  await enterThought(panel);
  await generatePlan(panel);
  await panel.getByRole("textbox", { name: "你向往的生活", exact: true }).fill("");
  await page.reload();
  await page.getByRole("button", { name: "进屋坐坐", exact: true }).click();
  await page.getByRole("button", { name: "跳过动画", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(panel.getByRole("textbox", { name: "你向往的生活", exact: true })).toHaveValue("");
  await panel.getByRole("button", { name: "下一步", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("留下一句");
  await panel.getByRole("textbox", { name: "你向往的生活", exact: true }).fill("慢慢找回创作和生活的节奏。");
  await panel.getByRole("button", { name: "下一步", exact: true }).click();
  await panel.getByRole("textbox", { name: "目标 1", exact: true }).fill("");
  await panel.getByRole("textbox", { name: "目标 2", exact: true }).fill("旁边的编辑也要保留");
  await page.reload();
  await page.getByRole("button", { name: "进屋坐坐", exact: true }).click();
  await page.getByRole("button", { name: "跳过动画", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(panel.getByRole("textbox", { name: "目标 1", exact: true })).toHaveValue("");
  await expect(panel.getByRole("textbox", { name: "目标 2", exact: true })).toHaveValue("旁边的编辑也要保留");
  await panel.getByRole("button", { name: "完成", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("名称");
  expect(await formalVision(page)).toEqual({ profile: null, goals: [] });
  expect(calls).toHaveLength(1);
});

for (const viewport of [{ width: 320, height: 760 }, { width: 1440, height: 900 }]) {
  test(`${viewport.width}px：8 个目标按最多 3 个分页，步骤短且主要操作可见`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const calls = await mockPlan(page, 8);
    const panel = await openVision(page);
    await expectCompactStep(page, panel, "下一步");
    await enterThought(panel);
    await expectCompactStep(page, panel, "整理愿景");
    await generatePlan(panel);
    await expectCompactStep(page, panel, "下一步");
    await panel.getByRole("button", { name: "下一步", exact: true }).click();
    for (const [index, count] of [3, 3, 2].entries()) {
      await expect(panel.locator(".vision-goal")).toHaveCount(count);
      await expect(panel.locator(".vision-goal").getByRole("textbox").first()).toHaveValue(`生活方向 ${index * 3 + 1}`);
      await expectCompactStep(page, panel, index === 2 ? "完成" : "下一步");
      await panel.getByRole("button", { name: index === 2 ? "完成" : "下一步", exact: true }).click();
    }
    await expect(panel.getByRole("button", { name: "修改文字", exact: true })).toBeVisible();
    expect((await formalVision(page)).goals).toHaveLength(8);
    expect(calls).toHaveLength(1);
    const size = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: innerWidth }));
    expect(size.content).toBeLessThanOrEqual(size.viewport);
  });
}
