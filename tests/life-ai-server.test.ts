import { afterEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import {
  createApp,
  validateDailyRequest,
  validateLifeRequest,
} from "../server/app";
import { modelRouting, type AiService } from "../server/ai";
let server: Server | undefined;
afterEach(async () => {
  if (server)
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
const goal = {
  id: "12345678-1234-1234-1234-123456789abc",
  title: "完成设计作品集",
  direction: "事业",
  importance: 5,
  urgency: 3,
  difficulty: 3,
};
describe("长期生活与每日评估 API", () => {
  it("空白愿景、无目标日记和非法目标重要度不会进入模型", () => {
    expect(() =>
      validateLifeRequest({
        operationId: crypto.randomUUID(),
        goalsText: "  ",
        idealLife: "有时间创作",
        horizonYears: 1,
      }),
    ).toThrow("长期目标");
    expect(() =>
      validateDailyRequest({
        operationId: crypto.randomUUID(),
        text: "完成作品集",
        day: "2026-10-07",
        goals: [],
        previousActions: [],
      }),
    ).toThrow("先设定目标");
    expect(() =>
      validateDailyRequest({
        operationId: crypto.randomUUID(),
        text: "完成作品集",
        day: "2026-10-07",
        goals: [{ ...goal, importance: 100 }],
        previousActions: [],
      }),
    ).toThrow("无效");
  });
  it("生活规划和每日评估走正确服务，重复操作只调用一次模型", async () => {
    let planCalls = 0,
      dayCalls = 0;
    const service: AiService = {
      analyzeGoals: async () => [],
      analyzeRoom: async () => ({ summary: "", lifestyleSignals: [] }),
      generateFuture: async () => ({
        base64: "",
        mimeType: "image/png",
        responseId: "",
      }),
      planLife: async (input) => {
        planCalls++;
        expect(input.horizonYears).toBe(2);
        return {
          summary: "你向往有时间专注设计的生活。",
          goals: [
            {
              title: goal.title,
              direction: goal.direction,
              importance: 5,
              reason: "你最重视的方向。",
            },
          ],
        };
      },
      evaluateDay: async (input) => {
        dayCalls++;
        expect(input.previousActions).toEqual(["自己做晚饭"]);
        return [
          {
            title: "完成作品集首页",
            goalId: goal.id,
            category: "goal",
            importance: 5,
            effort: 4,
            reason: "直接推动长期目标。",
          },
        ];
      },
    };
    server = createApp({ service, models: modelRouting({}) }).listen(
      0,
      "127.0.0.1",
    );
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("服务未启动");
    const base = `http://127.0.0.1:${address.port}`;
    const post = async (path: string, body: unknown) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    for (const [path, kind, body] of [
      [
        "/api/life/plan",
        "life",
        {
          operationId: crypto.randomUUID(),
          goalsText: goal.title,
          idealLife: "有时间专注创作",
          horizonYears: 2,
        },
      ],
      [
        "/api/daily/evaluate",
        "daily",
        {
          operationId: crypto.randomUUID(),
          text: "完成了作品集首页",
          day: "2026-10-07",
          profile: null,
          goals: [goal],
          previousActions: ["自己做晚饭"],
        },
      ],
    ] as const) {
      expect((await post(path, body)).status).toBe(202);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const replay = await (await post(path, body)).json();
      expect(replay.kind).toBe(kind);
      expect(replay.status).toBe("completed");
      expect(replay.result).toBeDefined();
    }
    expect(planCalls).toBe(1);
    expect(dayCalls).toBe(1);
  });
});
