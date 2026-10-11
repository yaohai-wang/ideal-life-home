import type { CatalogItem } from "../config/catalog";

export const STARTER_POINTS = 300;
export const DAILY_POINT_CAP = 160;
export const WELLBEING_POINT_CAP = 10;
export type ActionCategory = "goal" | "meal" | "sleep" | "wellbeing" | "other";
export interface EvaluatedAction {
  title: string;
  goalId: string | null;
  category: ActionCategory;
  importance: number;
  effort: number;
  reason: string;
}
export function actionPoints(action: EvaluatedAction) {
  if (action.category === "meal") return 3;
  if (action.category === "sleep") return 4;
  if (action.category === "wellbeing") return 3;
  if (action.category === "other") return Math.min(10, 2 + action.effort * 2);
  return Math.min(50, action.importance * 6 + action.effort * 4);
}
export function furniturePrice(item: CatalogItem, importances: number[]) {
  // Basic necessities stay affordable, including before goals have been set.
  if (
    ["bed", "desk", "chair", "lamp", "cactus"].includes(item.id) ||
    !importances.length
  )
    return item.price;
  const average =
    importances.reduce((sum, value) => sum + value, 0) / importances.length;
  return Math.round((item.price * (0.8 + average * 0.1)) / 5) * 5;
}
