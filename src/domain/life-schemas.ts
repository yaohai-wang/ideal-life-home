import { t } from '../i18n';
import type { EvaluatedAction } from "./economy";
export interface LifePlan {
    summary: string;
    goals: {
        title: string;
        direction: string;
        importance: number;
        reason: string;
    }[];
}
export interface LifePlanInput {
    goalsText: string;
    idealLife: string;
    horizonYears: 1 | 2;
}
export function validateLifePlanInput(value: unknown): LifePlanInput {
    const input = value as LifePlanInput | null;
    if (!input ||
        typeof input.goalsText !== "string" ||
        !input.goalsText.trim() ||
        input.goalsText.length > 4000 ||
        (input.idealLife !== undefined &&
            (typeof input.idealLife !== "string" || input.idealLife.length > 4000)) ||
        ![1, 2].includes(input.horizonYears))
        throw new Error(t("请填写长期目标，并选择 1 或 2 年的期限。"));
    return {
        goalsText: input.goalsText.trim(),
        idealLife: input.idealLife?.trim() ?? "",
        horizonYears: input.horizonYears,
    };
}
const text = (value: unknown, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const rating = (value: unknown) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 5;
export function validateLifePlan(value: unknown): LifePlan {
    const plan = value as LifePlan;
    if (!plan ||
        !text(plan.summary, 2000) ||
        !Array.isArray(plan.goals) ||
        !plan.goals.length ||
        plan.goals.length > 8 ||
        plan.goals.some((goal) => !goal ||
            !text(goal.title, 160) ||
            !text(goal.direction, 40) ||
            !text(goal.reason, 500) ||
            !rating(goal.importance)))
        throw new Error(t("生活规划返回格式无效，请重试。"));
    return {
        summary: plan.summary.trim(),
        goals: plan.goals.map((goal) => ({
            title: goal.title.trim(),
            direction: goal.direction.trim(),
            importance: goal.importance,
            reason: goal.reason.trim(),
        })),
    };
}
export function validateDailyActions(value: unknown, goals: {
    id: string;
}[]): EvaluatedAction[] {
    const rows = (value as {
        actions?: EvaluatedAction[];
    })?.actions;
    if (!Array.isArray(rows) || rows.length > 12)
        throw new Error(t("每日评估返回格式无效，请重试。"));
    const ids = new Set(goals.map((goal) => goal.id));
    if (rows.some((row) => !row ||
        !text(row.title, 160) ||
        !text(row.reason, 500) ||
        !rating(row.importance) ||
        !rating(row.effort) ||
        !["goal", "meal", "sleep", "wellbeing", "other"].includes(row.category) ||
        (row.goalId !== null && !ids.has(row.goalId)) ||
        (row.category === "goal" && !row.goalId)))
        throw new Error(t("每日评估关联或重要度无效，请重试。"));
    return rows;
}
