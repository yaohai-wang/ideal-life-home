import "fake-indexeddb/auto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type OpenAI from "openai";
import { LifeDB, ensureInitialized, currentContext } from "../src/storage/db";
import {
  grantStarterPoints,
  localDay,
  saveDailyEvaluation,
  saveLifePlan,
} from "../src/domain/life-journal";
import {
  actionPoints,
  furniturePrice,
  type EvaluatedAction,
} from "../src/domain/economy";
import {
  beginAiOperation,
  updateAiOperation,
} from "../src/domain/ai-operations";
import { purchaseItem, verifyLedger } from "../src/domain/actions";
import { catalogById } from "../src/config/catalog";
import {
  validateLifePlan,
  validateDailyActions,
  type LifePlan,
  type LifePlanInput,
} from "../src/domain/life-schemas";
import { validateDailyRequest, validateLifeRequest } from "../server/app";
import { createLifeAI } from "../server/life-ai";
import {
  exportBackup,
  inspectBackup,
  restoreBackup,
} from "../src/domain/backup";
let database: LifeDB;
beforeEach(async () => {
  database = new LifeDB(`journal-${crypto.randomUUID()}`);
  await ensureInitialized(database);
});
afterEach(async () => {
  await database.delete();
});
async function plan() {
  const id = crypto.randomUUID();
  await beginAiOperation(
    {
      id,
      kind: "life",
      inputSnapshot: {
        goalsText: "转行设计",
        idealLife: "有喜欢的工作和余裕",
        horizonYears: 2,
      },
    },
    database,
  );
  await updateAiOperation(
    id,
    "received",
    {
      result: {
        summary: "你向往能专注设计、也有时间照顾自己的生活。",
        goals: [
          {
            title: "完成设计作品集并转行",
            direction: "事业",
            importance: 5,
            reason: "这是你明确的主要目标。",
          },
        ],
      },
    },
    database,
  );
  await saveLifePlan(id, database);
  return (await database.goals.toArray())[0];
}
async function evaluate(actions: EvaluatedAction[], day = localDay()) {
  const id = crypto.randomUUID();
  await beginAiOperation(
    {
      id,
      kind: "daily",
      inputSnapshot: {
        text: actions.map((action) => action.title).join("，"),
        day,
        goals: await database.goals.toArray(),
      },
    },
    database,
  );
  await updateAiOperation(id, "received", { result: actions }, database);
  return id;
}
const action = (goalId: string, title = "完成作品集首页"): EvaluatedAction => ({
  title,
  goalId,
  category: "goal",
  importance: 5,
  effort: 5,
  reason: "直接推进长期设计目标。",
});
const visionPlan: LifePlan = {
  summary: "有时间专注设计，也留出休息的余裕。",
  goals: [{ title: "完成设计作品集并转行", direction: "事业", importance: 4, reason: "希望把设计作为工作的方向。" }],
};
async function previewPlan(
  input: Partial<LifePlanInput> = {},
  result: LifePlan = visionPlan,
) {
  const id = crypto.randomUUID();
  await beginAiOperation({
    id,
    kind: "life",
    inputSnapshot: { goalsText: "转行设计", idealLife: "", horizonYears: 2, ...input },
  }, database);
  await updateAiOperation(id, "received", { result }, database);
  return id;
}
describe("长期愿景与自动积分", () => {
  it("启动资金并发只发一次，不计入成长，足够买基本家具", async () => {
    expect(
      (
        await Promise.all([
          grantStarterPoints(database),
          grantStarterPoints(database),
        ])
      ).sort(),
    ).toEqual([0, 300]);
    for (const id of ["bed", "desk", "chair", "lamp", "cactus"])
      await purchaseItem({
        database,
        catalogId: id,
        operationId: crypto.randomUUID(),
      });
    expect(await verifyLedger(database)).toEqual({
      valid: true,
      growth: 0,
      spendable: 30,
    });
    expect(await database.items.count()).toBe(5);
  });
  it("两年愿景无需预先填写任务，重复保存不会生成更多目标", async () => {
    const goal = await plan();
    const op = (await database.aiOperations.toArray())[0];
    await saveLifePlan(op.id, database);
    expect(await database.goals.count()).toBe(1);
    expect(goal).toMatchObject({
      horizonYears: 2,
      status: "active",
      importance: 5,
    });
    expect(await database.tasks.count()).toBe(0);
    expect((await database.profiles.toArray())[0].idealSummary).toContain(
      "设计",
    );
  });
  it("目标行动奖励更高，吃饭睡眠低奖励且同一天重复不加点", async () => {
    const goal = await plan();
    const actions: EvaluatedAction[] = [
      action(goal.id),
      {
        title: "好好吃三餐",
        goalId: null,
        category: "meal",
        importance: 1,
        effort: 1,
        reason: "基础生活照顾。",
      },
      {
        title: "按时睡觉",
        goalId: null,
        category: "sleep",
        importance: 1,
        effort: 1,
        reason: "照顾作息。",
      },
    ];
    const id = await evaluate(actions);
    expect((await saveDailyEvaluation(id, database)).awarded).toBe(57);
    expect((await saveDailyEvaluation(id, database)).awarded).toBe(0);
    const again = await evaluate([
      action(goal.id),
      { ...actions[1], title: "自己做了晚饭" },
    ]);
    expect((await saveDailyEvaluation(again, database)).awarded).toBe(0);
    expect(await database.completions.count()).toBe(3);
    expect((await database.goals.get(goal.id))?.status).toBe("active");
    expect(await verifyLedger(database)).toEqual({
      valid: true,
      growth: 57,
      spendable: 57,
    });
  });
  it("每日总额最多160，第二天可再次记录", async () => {
    const goal = await plan();
    const id = await evaluate(
      Array.from({ length: 5 }, (_, i) =>
        action(goal.id, `完成第${i + 1}个设计页面`),
      ),
    );
    expect((await saveDailyEvaluation(id, database)).awarded).toBe(160);
    const next = await evaluate([action(goal.id)], "2026-10-08");
    expect((await saveDailyEvaluation(next, database)).awarded).toBe(50);
  });
  it("结果格式和目标关联无效时不写入任务或积分", async () => {
    const goal = await plan();
    const id = await evaluate([{ ...action(goal.id), importance: 100 }]);
    await expect(saveDailyEvaluation(id, database)).rejects.toThrow("重要度");
    expect(await database.completions.count()).toBe(0);
    expect(await database.ledger.count()).toBe(0);
    expect((await currentContext(database)).wallet.spendable).toBe(0);
  });
  it("家具展示价与实际购买价相同，基础床不受目标重要度影响", async () => {
    await plan();
    await grantStarterPoints(database);
    const item = catalogById.get("sofa")!;
    expect(furniturePrice(catalogById.get("bed")!, [5])).toBe(100);
    const bought = await purchaseItem({
      database,
      catalogId: "sofa",
      operationId: crypto.randomUUID(),
    });
    expect(bought.spent).toBe(furniturePrice(item, [5]));
  });
  it("含启动资金的备份可恢复，恢复后不再发启动资金", async () => {
    await grantStarterPoints(database);
    await purchaseItem({
      database,
      catalogId: "bed",
      operationId: crypto.randomUUID(),
    });
    const { blob } = await exportBackup(database);
    const preview = await inspectBackup(blob);
    const meta = (await database.meta.get("singleton"))!;
    await restoreBackup(preview, meta.revision, database);
    expect(await grantStarterPoints(database)).toBe(0);
    expect(await verifyLedger(database)).toEqual({
      valid: true,
      growth: 0,
      spendable: 200,
    });
  });
  it("拒绝模型虚构目标ID和无效生活规划", () => {
    expect(() => validateLifePlan({ summary: "", goals: [] })).toThrow("格式");
    expect(() =>
      validateDailyActions({ actions: [action("not-a-real-goal")] }, []),
    ).toThrow("关联");
    expect(
      actionPoints({
        ...action("id"),
        category: "meal",
        importance: 5,
        effort: 5,
      }),
    ).toBe(3);
  });
});

describe("愿景确认与版本保护", () => {
  it("仅填写主输入也能整理，预览本身不改正式愿景", async () => {
    const request = { operationId: crypto.randomUUID(), goalsText: "  转行设计  ", horizonYears: 2 };
    expect(validateLifeRequest(request)).toEqual({ ...request, goalsText: "转行设计", idealLife: "" });
    expect(validateLifeRequest({ ...request, idealLife: "  " }).idealLife).toBe("");
    expect(() => validateLifeRequest({ ...request, idealLife: 42 })).toThrow();
    const id = await previewPlan();
    expect(await database.profiles.count()).toBe(0);
    expect(await database.goals.count()).toBe(0);
    await saveLifePlan(id, database, { plan: visionPlan, expectedProfileUpdatedAt: null });
    expect((await database.profiles.toArray())[0].description).toBe("");
  });

  it("确认手改内容时保留目标身份和期限，历史积分与待保存手记继续有效", async () => {
    const goal = await plan();
    await database.goals.update(goal.id, { dueDate: "2028-01-15" });
    await grantStarterPoints(database);
    await saveDailyEvaluation(await evaluate([action(goal.id)]), database);
    const pendingDaily = await evaluate([action(goal.id, "完成作品集第二页")]);
    const [oldProfile] = await database.profiles.toArray();
    const accounting = {
      ledger: await database.ledger.toArray(),
      wallets: await database.wallets.toArray(),
      tasks: await database.tasks.toArray(),
      completions: await database.completions.toArray(),
    };
    const edited: LifePlan = {
      summary: "把作品集做扎实，给转行留出空间。",
      goals: [{ title: "打磨一本完整的设计作品集", direction: "创作", importance: 3, reason: "这是我现阶段愿意投入的方向。" }],
    };
    const id = await previewPlan();
    await saveLifePlan(id, database, {
      plan: edited,
      goalIds: [goal.id],
      expectedProfileUpdatedAt: oldProfile.updatedAt,
    });
    expect(await database.goals.count()).toBe(1);
    expect(await database.goals.get(goal.id)).toMatchObject({
      title: edited.goals[0].title,
      importance: 3,
      sourceId: goal.sourceId,
      createdAt: goal.createdAt,
      dueDate: "2028-01-15",
      status: "active",
    });
    expect((await database.profiles.toArray())[0].idealSummary).toBe(edited.summary);
    expect(await database.aiOperations.get(id)).toMatchObject({ status: "saved", result: edited });
    expect({
      ledger: await database.ledger.toArray(),
      wallets: await database.wallets.toArray(),
      tasks: await database.tasks.toArray(),
      completions: await database.completions.toArray(),
    }).toEqual(accounting);
    expect((await saveDailyEvaluation(pendingDaily, database)).awarded).toBe(50);
    await saveLifePlan(id, database, { plan: edited, expectedProfileUpdatedAt: oldProfile.updatedAt });
    expect(await database.goals.count()).toBe(1);
  });

  it("旧调用按原标题保留身份；只有明确改变跨度才重新计算期限", async () => {
    const goal = await plan();
    await database.goals.update(goal.id, { dueDate: "2028-01-15" });
    await saveLifePlan(await previewPlan(), database);
    expect(await database.goals.count()).toBe(1);
    expect((await database.goals.get(goal.id))?.dueDate).toBe("2028-01-15");
    await saveLifePlan(await previewPlan({ horizonYears: 1 }), database);
    const due = new Date();
    due.setFullYear(due.getFullYear() + 1);
    expect(await database.goals.get(goal.id)).toMatchObject({ horizonYears: 1, dueDate: localDay(due) });
  });

  it("不进行语义匹配，未保留目标只转为草稿", async () => {
    const goal = await plan();
    const renamed = { ...visionPlan, goals: [{ ...visionPlan.goals[0], title: "转到设计行业" }] };
    await saveLifePlan(await previewPlan({}, renamed), database);
    expect(await database.goals.count()).toBe(2);
    expect((await database.goals.get(goal.id))?.status).toBe("draft");
    expect((await database.goals.toArray()).filter((entry) => entry.status === "active")[0].id).not.toBe(goal.id);
  });

  it("并发确认同一旧版本时只允许一个提交，另一份建议仍可恢复", async () => {
    const goal = await plan();
    const [profile] = await database.profiles.toArray();
    const ids = [await previewPlan(), await previewPlan()];
    const results = await Promise.allSettled(ids.map((id) => saveLifePlan(id, database, {
      plan: visionPlan,
      goalIds: [goal.id],
      expectedProfileUpdatedAt: profile.updatedAt,
    })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const failed = results.findIndex((result) => result.status === "rejected");
    expect((results[failed] as PromiseRejectedResult).reason.message).toContain("已在别处更新");
    expect((await database.aiOperations.get(ids[failed]))?.status).toBe("received");
    expect((await database.profiles.toArray())[0].updatedAt).not.toBe(profile.updatedAt);
    expect(await database.goals.count()).toBe(1);
  });

  it("首次确认也有版本保护，并拒绝重复或跨章节映射", async () => {
    const first = await previewPlan();
    await saveLifePlan(first, database, { plan: visionPlan, expectedProfileUpdatedAt: null });
    const second = await previewPlan();
    await expect(saveLifePlan(second, database, { plan: visionPlan, expectedProfileUpdatedAt: null })).rejects.toThrow("已在别处更新");
    const [goal] = await database.goals.toArray();
    const [profile] = await database.profiles.toArray();
    const foreign = { ...goal, id: crypto.randomUUID(), chapterId: crypto.randomUUID() };
    await database.goals.add(foreign);
    await expect(saveLifePlan(second, database, { plan: visionPlan, goalIds: [foreign.id] })).rejects.toThrow("原目标已改变");
    await expect(saveLifePlan(second, database, {
      plan: { ...visionPlan, goals: [visionPlan.goals[0], { ...visionPlan.goals[0], title: "另一目标" }] },
      goalIds: [goal.id, goal.id],
    })).rejects.toThrow("不能对应多项");
    expect((await database.profiles.toArray())[0]).toEqual(profile);
    expect((await database.aiOperations.get(second))?.status).toBe("received");
  });
});

describe("愿景与手记请求成本边界", () => {
  it("手记只保留所需短字段，排除原始愿景、目标理由和存储元数据", () => {
    const goal = {
      id: crypto.randomUUID(), title: " 完成作品集 ", direction: "事业", importance: 4,
      aiReason: "不应发送的长理由", datasetId: "private-dataset", createdAt: "2026-10-10",
    };
    const result = validateDailyRequest({
      operationId: crypto.randomUUID(), text: " 完成了一个页面 ", day: "2026-10-10",
      profile: { idealSummary: "简".repeat(900), values: "自主", desiredFeeling: "轻松", goalsText: "不应发送的原始目标", description: "不应发送的原始愿景", id: "private-profile" },
      goals: [goal], previousActions: [" 完成封面 ", "完成封面", ""],
    });
    expect(result.profile).toEqual({ idealSummary: "简".repeat(600), values: "自主", desiredFeeling: "轻松" });
    expect(result.goals).toEqual([{ id: goal.id, title: "完成作品集", direction: "事业", importance: 4 }]);
    expect(result.previousActions).toEqual(["完成封面"]);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(JSON.stringify(result)).not.toContain("不应发送");
  });

  it("只发送业务输入并设置可调预算，不把操作号或额外字段交给模型", async () => {
    const create = vi.fn(async (_request: unknown) => ({ status: "completed", output_text: JSON.stringify(visionPlan) }));
    const client = { responses: { create } } as unknown as OpenAI;
    const ai = createLifeAI(client, "test-model", { maxOutputTokens: 6144 });
    const input = { goalsText: "转行设计", idealLife: "", horizonYears: 2 as const, operationId: "private-operation" };
    expect(await ai.planLife(input)).toEqual(visionPlan);
    const request = create.mock.calls[0]![0] as { input: string; max_output_tokens: number };
    expect(request.max_output_tokens).toBe(6144);
    expect(JSON.parse(request.input)).toEqual({ goalsText: "转行设计", idealLife: "", horizonYears: 2 });
  });

  it("截断结果即使含有可解析 JSON 也拒绝采用，且不自动重试付费请求", async () => {
    const create = vi.fn(async () => ({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output_text: JSON.stringify(visionPlan) }));
    const ai = createLifeAI({ responses: { create } } as unknown as OpenAI, "test-model");
    await expect(ai.planLife({ goalsText: "转行设计", idealLife: "", horizonYears: 2 })).rejects.toThrow("输出上限");
    expect(create).toHaveBeenCalledTimes(1);
  });
});
