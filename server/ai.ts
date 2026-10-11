import { localizedInstructions } from './request-locale';
import OpenAI from "openai";
import { createLifeAI, type DailyInput, type CorrectionRequest } from "./life-ai";
import type { LifePlan, LifePlanInput } from "../src/domain/life-journal";
import type { EvaluatedAction } from "../src/domain/economy";

export interface ModelRouting {
  goal: string;
  room: string;
  future: string;
  image: string;
  imageQuality: "low" | "medium" | "high";
}

export interface GoalInput {
  id: string;
  title: string;
  direction: string;
  importance: number;
  urgency: number;
  difficulty: number;
  dueDate?: string;
}
export interface GoalSuggestion {
  goalId: string;
  priority: number;
  reason: string;
  taskTitle: string;
  taskKind: "once" | "daily";
  reward: number;
}
export interface RoomAnalysis {
  summary: string;
  lifestyleSignals: string[];
}
export interface AiService {
  planLife?(input: LifePlanInput): Promise<LifePlan>;
  evaluateDay?(input: DailyInput): Promise<EvaluatedAction[]>;
  reevaluateAction?(input: CorrectionRequest): Promise<{ action: EvaluatedAction | null }>;
  analyzeGoals(profile: unknown, goals: GoalInput[]): Promise<GoalSuggestion[]>;
  analyzeRoom(input: {
    imageDataUrl: string;
    snapshot: unknown;
    goals: unknown;
  }): Promise<RoomAnalysis>;
  generateFuture(input: {
    imageDataUrl: string;
    snapshot: unknown;
    goals: unknown;
    currentProfile?: unknown;
    roomAnalysis?: RoomAnalysis;
    style: string;
    futureDegree: string;
  }): Promise<{ base64: string; mimeType: "image/png"; responseId: string }>;
}

export function modelRouting(
  environment: NodeJS.ProcessEnv = process.env,
): ModelRouting {
  const quality = environment.OPENAI_IMAGE_QUALITY;
  return {
    goal: environment.OPENAI_GOAL_MODEL || "gpt-6-luna",
    room: environment.OPENAI_ROOM_MODEL || "gpt-6-luna",
    future: environment.OPENAI_FUTURE_MODEL || "gpt-6.1-sol",
    image: environment.OPENAI_IMAGE_MODEL || "gpt-image-2.5-flare",
    imageQuality: quality === "low" || quality === "high" ? quality : "medium",
  };
}

const goalSchema = {
  type: "object",
  additionalProperties: false,
  required: ["goals"],
  properties: {
    goals: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "goalId",
          "priority",
          "reason",
          "taskTitle",
          "taskKind",
          "reward",
        ],
        properties: {
          goalId: { type: "string" },
          priority: { type: "integer" },
          reason: { type: "string" },
          taskTitle: { type: "string" },
          taskKind: { type: "string", enum: ["once", "daily"] },
          reward: { type: "integer" },
        },
      },
    },
  },
} as const;
const roomSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "lifestyleSignals"],
  properties: {
    summary: { type: "string" },
    lifestyleSignals: { type: "array", items: { type: "string" } },
  },
} as const;

export function validateGoalSuggestions(
  value: unknown,
  goals: GoalInput[],
): GoalSuggestion[] {
  if (
    !value ||
    typeof value !== "object" ||
    !("goals" in value) ||
    !Array.isArray(value.goals)
  )
    throw new Error("目标建议格式无效。");
  const rows = value.goals as unknown[];
  if (rows.length !== goals.length)
    throw new Error("目标建议数量与提交目标不一致。");
  const ids = new Set(goals.map((goal) => goal.id));
  const used = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") throw new Error("目标建议格式无效。");
    const item = row as Record<string, unknown>;
    if (
      typeof item.goalId !== "string" ||
      !ids.has(item.goalId) ||
      used.has(item.goalId)
    )
      throw new Error("目标建议关联无效。");
    if (
      !Number.isInteger(item.priority) ||
      (item.priority as number) < 1 ||
      (item.priority as number) > goals.length
    )
      throw new Error("目标优先级无效。");
    if (
      typeof item.reason !== "string" ||
      !item.reason.trim() ||
      item.reason.length > 500
    )
      throw new Error("目标建议理由无效。");
    if (
      typeof item.taskTitle !== "string" ||
      !item.taskTitle.trim() ||
      item.taskTitle.length > 160
    )
      throw new Error("建议行动无效。");
    if (item.taskKind !== "once" && item.taskKind !== "daily")
      throw new Error("建议行动类型无效。");
    if (![10, 20, 40].includes(item.reward as number))
      throw new Error("建议积分无效。");
    used.add(item.goalId);
  }
  if (
    new Set(rows.map((row) => (row as GoalSuggestion).priority)).size !==
    goals.length
  )
    throw new Error("目标优先级重复。");
  return rows as GoalSuggestion[];
}

export function validateRoomAnalysis(value: unknown): RoomAnalysis {
  if (!value || typeof value !== "object")
    throw new Error("房间分析格式无效。");
  const item = value as Record<string, unknown>;
  if (
    typeof item.summary !== "string" ||
    !item.summary.trim() ||
    item.summary.length > 1000 ||
    !Array.isArray(item.lifestyleSignals) ||
    item.lifestyleSignals.length > 8 ||
    !item.lifestyleSignals.every(
      (signal) => typeof signal === "string" && signal.length <= 160,
    )
  )
    throw new Error("房间分析格式无效。");
  return {
    summary: item.summary,
    lifestyleSignals: item.lifestyleSignals as string[],
  };
}

export function createAIService(
  client: OpenAI,
  models: ModelRouting,
): AiService {
  return {
    ...createLifeAI(client, models.goal),
    async analyzeGoals(profile, goals) {
      const response = await client.responses.create({
        model: models.goal,
        store: false,
        instructions: localizedInstructions("你是生活目标规划助手。只根据用户提供的背景和目标排序；不要作心理诊断。每个目标给一个可执行的小行动。priority 必须从 1 到目标数且不重复；reward 只能是 10、20 或 40。保持简洁。"),
        input: JSON.stringify({ profile, goals }),
        text: {
          format: {
            type: "json_schema",
            name: "goal_suggestions",
            strict: true,
            schema: goalSchema,
          },
        },
      });
      if (!response.output_text) throw new Error("目标分析没有返回内容。");
      return validateGoalSuggestions(
        JSON.parse(response.output_text) as unknown,
        goals,
      );
    },
    async analyzeRoom(input) {
      const response = await client.responses.create({
        model: models.room,
        store: false,
        instructions: localizedInstructions("观察房间参考截图、物品布局和用户描述，写出可用于未来居住场景生成的空间线索。只描述空间与可能的生活方式，不打分，不作心理诊断，不对用户说话。"),
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: JSON.stringify({
                  snapshot: input.snapshot,
                  goals: input.goals,
                }),
              },
              {
                type: "input_image",
                image_url: input.imageDataUrl,
                detail: "auto",
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "room_analysis",
            strict: true,
            schema: roomSchema,
          },
        },
      });
      if (!response.output_text) throw new Error("房间分析没有返回内容。");
      return validateRoomAnalysis(JSON.parse(response.output_text) as unknown);
    },
    async generateFuture(input) {
      const response = await client.responses.create({
        model: models.future,
        store: false,
        instructions: localizedInstructions("根据用户的房间参考图和生活资料，通过图片生成工具创作一张真实感住宅室内图。理解其生活选择，不要机械复制参考图比例；保留明显的家具布局和生活线索。图片中不要文字、水印或人物肖像。"),
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: JSON.stringify({
                  task: "把参考房间转化为未来理想之家",
                  style: input.style,
                  futureDegree: input.futureDegree,
                  profile: input.currentProfile ?? null,
                  snapshot: input.snapshot,
                  goals: input.goals,
                  roomAnalysis: input.roomAnalysis,
                }),
              },
              {
                type: "input_image",
                image_url: input.imageDataUrl,
                detail: "auto",
              },
            ],
          },
        ],
        tools: [
          {
            type: "image_generation",
            model: models.image,
            quality: models.imageQuality,
            output_format: "png",
          },
        ],
        tool_choice: { type: "image_generation" },
      });
      const image = response.output.find(
        (entry) => entry.type === "image_generation_call",
      );
      if (!image || !image.result)
        throw new Error("图片生成没有返回可保存的图片。");
      return {
        base64: image.result,
        mimeType: "image/png",
        responseId: response.id,
      };
    },
  };
}
