import { withRequestLocale } from './request-locale';
import { createHash } from "node:crypto";
import express from "express";
import { join } from "node:path";
import { configureAccounts, type AccountConfig } from "./account";
import type { AiService, GoalInput, ModelRouting } from "./ai";
import type { LifePlanInput } from "../src/domain/life-journal";
import { validateLifePlanInput } from "../src/domain/life-schemas";
import type { DailyInput, CorrectionRequest } from "./life-ai";
import { PersistentOperationStore, type Operation, type OperationKind } from "./operation-store";

const MAX_OPERATIONS = 20;
const isId = (value: unknown) =>
  typeof value === "string" && /^[0-9a-f-]{16,64}$/i.test(value);
const isShort = (value: unknown, max = 300) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const isDataUrl = (value: unknown) =>
  typeof value === "string" &&
  /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) &&
  value.length < 11_000_000;
const bad = (message: string) =>
  Object.assign(new Error(message), { status: 400 });

export function validateGoalRequest(body: unknown): {
  operationId: string;
  profile: unknown;
  goals: GoalInput[];
} {
  if (!body || typeof body !== "object") throw bad("目标分析请求无效。");
  const input = body as Record<string, unknown>;
  if (
    !isId(input.operationId) ||
    !Array.isArray(input.goals) ||
    !input.goals.length ||
    input.goals.length > 10
  )
    throw bad("请选择 1 到 10 个目标进行分析。");
  const goals = input.goals as GoalInput[];
  if (
    new Set(goals.map((goal) => goal.id)).size !== goals.length ||
    goals.some(
      (goal) =>
        !isId(goal.id) ||
        !isShort(goal.title, 160) ||
        typeof goal.direction !== "string" ||
        [goal.importance, goal.urgency, goal.difficulty].some(
          (number) => !Number.isInteger(number) || number < 1 || number > 5,
        ),
    )
  )
    throw bad("目标信息无效。");
  return {
    operationId: input.operationId as string,
    profile: input.profile ?? null,
    goals,
  };
}

export function validateRoomRequest(body: unknown): {
  operationId: string;
  imageDataUrl: string;
  snapshot: unknown;
  goals: unknown;
} {
  if (!body || typeof body !== "object") throw bad("房间分析请求无效。");
  const input = body as Record<string, unknown>;
  if (
    !isId(input.operationId) ||
    !isDataUrl(input.imageDataUrl) ||
    !input.snapshot ||
    typeof input.snapshot !== "object" ||
    !Array.isArray(input.goals)
  )
    throw bad("房间分析资料不完整。");
  return {
    operationId: input.operationId as string,
    imageDataUrl: input.imageDataUrl as string,
    snapshot: input.snapshot,
    goals: input.goals,
  };
}

export function validateFutureRequest(
  body: unknown,
): ReturnType<typeof validateRoomRequest> & {
  style: string;
  futureDegree: string;
  roomAnalysis?: { summary: string; lifestyleSignals: string[] };
  currentProfile?: unknown;
} {
  const input = validateRoomRequest(body);
  const extra = body as Record<string, unknown>;
  if (!isShort(extra.style, 80) || !isShort(extra.futureDegree, 80))
    throw bad("请选择审美风格和未来感程度。");
  const analysis = extra.roomAnalysis;
  if (
    analysis !== undefined &&
    (!analysis ||
      typeof analysis !== "object" ||
      typeof (analysis as Record<string, unknown>).summary !== "string" ||
      !Array.isArray((analysis as Record<string, unknown>).lifestyleSignals))
  )
    throw bad("房间分析资料无效。");
  return {
    ...input,
    style: extra.style as string,
    futureDegree: extra.futureDegree as string,
    currentProfile: extra.currentProfile ?? null,
    roomAnalysis: analysis as
      { summary: string; lifestyleSignals: string[] } | undefined,
  };
}

export function validateLifeRequest(
  body: unknown,
): LifePlanInput & { operationId: string } {
  const value = body as LifePlanInput & { operationId: string };
  if (!value || !isId(value.operationId)) throw bad("愿景请求无效。");
  try {
    return { operationId: value.operationId, ...validateLifePlanInput(value) };
  } catch (cause) {
    throw bad(cause instanceof Error ? cause.message : "愿景内容无效。");
  }
}
export function validateDailyRequest(
  body: unknown,
): DailyInput & { operationId: string } {
  const value = body as DailyInput & { operationId: string };
  if (
    !value ||
    !isId(value.operationId) ||
    !isShort(value.text, 6000) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
    !Array.isArray(value.goals) ||
    !value.goals.length ||
    value.goals.length > 30 ||
    !Array.isArray(value.previousActions) ||
    value.previousActions.length > 200 ||
    value.previousActions.some(
      (entry) => typeof entry !== "string" || entry.length > 160,
    )
  )
    throw bad("请先设定目标，再写下今天已经完成的事情。");
  for (const goal of value.goals)
    if (
      !goal ||
      !isId(goal.id) ||
      !isShort(goal.title, 160) ||
      !Number.isInteger(goal.importance) ||
      goal.importance < 1 ||
      goal.importance > 5
    )
      throw bad("长期目标资料无效。");
  const profile =
    value.profile && typeof value.profile === "object"
      ? value.profile
      : null;
  const shortText = (text: unknown, limit: number) =>
    typeof text === "string" ? text.trim().slice(0, limit) : "";
  const compactProfile = profile
    ? {
        idealSummary: shortText(profile.idealSummary, 600),
        values: shortText(profile.values, 300),
        desiredFeeling: shortText(profile.desiredFeeling, 200),
      }
    : null;
  return {
    operationId: value.operationId,
    text: value.text.trim(),
    day: value.day,
    profile: compactProfile,
    goals: value.goals.map((goal) => ({
      id: goal.id,
      title: goal.title.trim(),
      direction: shortText(goal.direction, 40),
      importance: goal.importance,
    })),
    previousActions: [...new Set(value.previousActions.map((entry) => entry.trim()).filter(Boolean))],
  };
}

export function validateCorrectionRequest(body: unknown): CorrectionRequest & { operationId: string } {
  const input = body as CorrectionRequest & { operationId: string };
  if (!input || !isId(input.operationId) || !isShort(input.description, 160) || !/^\d{4}-\d{2}-\d{2}$/.test(input.day)) throw bad("行动更正资料不完整。");
  if (input.goal !== null && (!input.goal || !isId(input.goal.id) || !isShort(input.goal.title, 160) || typeof input.goal.direction !== "string" || input.goal.direction.length > 40 || !Number.isInteger(input.goal.importance) || input.goal.importance < 1 || input.goal.importance > 5)) throw bad("原目标资料无效。");
  return { operationId: input.operationId, description: input.description.trim(), day: input.day, goal: input.goal ? { id: input.goal.id, title: input.goal.title, direction: input.goal.direction, importance: input.goal.importance } : null };
}

function safeFailure(cause: unknown) {
  const status =
    typeof cause === "object" && cause && "status" in cause
      ? Number(cause.status)
      : 0;
  const code =
    typeof cause === "object" && cause && "code" in cause
      ? String(cause.code)
      : "";
  if (code === "credit_balance_exhausted" || code === "insufficient_quota")
    return "OpenAI API 项目余额不足，请先检查项目额度。";
  if (status === 401 || status === 403)
    return "OpenAI 密钥或项目权限不可用，请检查本地配置。";
  if (status === 429) return "OpenAI 请求速率已达上限，请稍后手动重试。";
  if (status >= 500) return "OpenAI 服务暂时不可用，请稍后手动重试。";
  return cause instanceof Error && !status
    ? cause.message
    : "AI 请求失败，请稍后手动重试。";
}

export function createApp(options: {
  service?: AiService;
  models: ModelRouting;
  operationDirectory?: string;
  account?: AccountConfig;
}) {
  const app = express();
  const operations: Map<string, Operation> = options.operationDirectory ? new PersistentOperationStore(options.operationDirectory) : new Map<string, Operation>();
  app.disable("x-powered-by");
  app.use("/api", (request, response, next) => {
    const origin = request.get("origin");
    if (
      origin &&
      origin !== "http://127.0.0.1:4173" &&
      origin !== "http://localhost:4173" &&
      origin !== "http://127.0.0.1:4281" &&
      origin !== "http://localhost:4281" &&
      origin !== (options.account ? new URL(options.account.publicUrl).origin : undefined)
    ) {
      response.status(403).json({ error: "仅允许本地网页调用。" });
      return;
    }
    next();
  });
  const accounts = configureAccounts(app, options.account);
  app.use(express.json({ limit: "12mb" }));
  const accountOperations = new Map<string, Map<string, Operation>>();
  function scopedOperations(response: express.Response) {
    const userId = accounts.userId(response);
    if (!userId) return operations;
    let scoped = accountOperations.get(userId);
    if (!scoped) {
      scoped = options.operationDirectory
        ? new PersistentOperationStore(join(options.operationDirectory, "accounts", userId))
        : new Map<string, Operation>();
      accountOperations.set(userId, scoped);
    }
    return scoped;
  }
  app.get("/api/health", (_request, response) =>
    response.json({
      ok: true,
      aiConfigured: Boolean(options.service),
      models: options.models,
    }),
  );
  app.use("/api", accounts.protect);
  function publicOperation(operation: Operation) {
    return {
      id: operation.id,
      kind: operation.kind,
      status: operation.status,
      result: operation.result,
      error: operation.error,
    };
  }
  function start(
    kind: OperationKind,
    body: unknown,
    work: () => Promise<unknown>,
    response: express.Response,
  ) {
    const operations = scopedOperations(response);
    const operationId = (body as { operationId: string }).operationId;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(body))
      .digest("hex");
    const previous = operations.get(operationId);
    if (previous) {
      if (previous.kind !== kind || previous.fingerprint !== fingerprint) {
        response.status(409).json({ error: "同一操作编号的输入已经改变。" });
        return;
      }
      response
        .status(previous.status === "running" ? 202 : 200)
        .json(publicOperation(previous));
      return;
    }
    if ([...operations.values()].filter((operation) => !operation.acknowledged && ["running", "unknown"].includes(operation.status)).length >= MAX_OPERATIONS) {
      response
        .status(429)
        .json({ error: "等待中的 AI 操作太多，请稍后再试。" });
      return;
    }
    const operation: Operation = {
      id: operationId,
      kind,
      fingerprint,
      createdAt: Date.now(),
      status: "running",
    };
    operations.set(operationId, operation);
    void work()
      .then((result) => {
        operation.acknowledged = operations.get(operation.id)?.acknowledged;
        operation.result = operation.acknowledged ? undefined : result;
        operation.status = "completed";
        operations.set(operation.id, operation);
      })
      .catch((cause) => {
        operation.acknowledged = operations.get(operation.id)?.acknowledged;
        operation.error = safeFailure(cause);
        operation.status = "failed";
        operations.set(operation.id, operation);
      });
    response.status(202).json(publicOperation(operation));
  }
  function route<T>(
    path: string,
    kind: OperationKind,
    validate: (body: unknown) => T,
    run: (input: T, service: AiService) => Promise<unknown>,
  ) {
    app.post(path, (request, response) => {
      if (!options.service) {
        response.status(503).json({ error: "尚未配置 OpenAI API 密钥。" });
        return;
      }
      try {
        const input = validate(request.body);
        start(kind, input, () => withRequestLocale(request.get('x-life-locale'), () => run(input, options.service!)), response);
      } catch (cause) {
        response
          .status(
            cause && typeof cause === "object" && "status" in cause
              ? Number(cause.status)
              : 400,
          )
          .json({
            error: cause instanceof Error ? cause.message : "请求无效。",
          });
      }
    });
  }
  route("/api/life/plan", "life", validateLifeRequest, (input, service) => {
    if (!service.planLife) throw new Error("生活规划服务尚未就绪。");
    return service.planLife(input);
  });
  route(
    "/api/daily/evaluate",
    "daily",
    validateDailyRequest,
    (input, service) => {
      if (!service.evaluateDay) throw new Error("每日评估服务尚未就绪。");
      return service.evaluateDay(input);
    },
  );
  route("/api/daily/re-evaluate", "daily-correction", validateCorrectionRequest, (input, service) => {
    if (!service.reevaluateAction) throw new Error("行动复评服务尚未就绪。");
    return service.reevaluateAction(input);
  });
  route("/api/goals/analyze", "goal", validateGoalRequest, (input, service) =>
    service.analyzeGoals(input.profile, input.goals),
  );
  route("/api/rooms/analyze", "room", validateRoomRequest, (input, service) =>
    service.analyzeRoom(input),
  );
  route(
    "/api/future-homes",
    "future",
    validateFutureRequest,
    (input, service) => service.generateFuture(input),
  );
  app.get("/api/operations/:id", (request, response) => {
    const operations = scopedOperations(response);
    const operation = operations.get(request.params.id);
    if (!operation) {
      response
        .status(404)
        .json({ error: "本地服务找不到这次操作，结果状态无法确认。" });
      return;
    }
    response.json(publicOperation(operation));
  });
  app.post("/api/operations/:id/ack", (request, response) => {
    const operations = scopedOperations(response);
    const operation = operations.get(request.params.id);
    if (!operation || (operation.status !== "completed" && request.body?.discard !== true)) {
      response.status(404).json({ error: "没有可确认的已完成操作。" });
      return;
    }
    operations.set(operation.id, { ...operation, result: undefined, acknowledged: true });
    response.json({ ok: true });
  });
  app.use((cause: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const status = cause && typeof cause === "object" && "type" in cause && cause.type === "entity.too.large" ? 413 :
      cause && typeof cause === "object" && "type" in cause && cause.type === "entity.parse.failed" ? 400 : 500;
    response.status(status).json({ error: status === 413 ? "Request exceeds the size limit." : status === 400 ? "Invalid JSON." : "The server could not complete this request." });
  });
  return app;
}
