import type { LifePlan, LifePlanInput } from '../../domain/life-schemas';
import type { AiOperationRecord, GoalRecord, LifeProfile } from '../../storage/db';

export interface VisionDraft {
  version: 2;
  sessionId: string;
  revision: number;
  editToken: string;
  /** Identifies every persistence attempt, including step/result-only changes. */
  writeToken?: string;
  step: 1 | 2 | 3 | 4;
  goalsText: string;
  idealLife: string;
  horizon: 1 | 2;
  operationId?: string;
  expectedProfileUpdatedAt: string | null;
  plan?: LifePlan;
  goalIds: (string | null)[];
  selected: boolean[];
  page: number;
  manual?: boolean;
}

export interface VisionSnapshot extends LifePlanInput {
  expectedProfileUpdatedAt?: string | null;
  draftRevision?: number;
  draftSessionId?: string;
  goalSnapshot?: { id: string; title: string }[];
  manual?: boolean;
}

export const visionDraftKey = (datasetId: string, chapterId: string) => `life-vision:${datasetId}:${chapterId}`;
export const visionInputKey = (input: LifePlanInput) => JSON.stringify([input.goalsText.trim(), input.idealLife.trim(), input.horizonYears]);
export const draftInput = (draft: VisionDraft): LifePlanInput => ({ goalsText: draft.goalsText.trim(), idealLife: draft.idealLife.trim(), horizonYears: draft.horizon });

export function newVisionDraft(profile?: LifeProfile, goals: GoalRecord[] = []): VisionDraft {
  return {
    version: 2, sessionId: crypto.randomUUID(), revision: 0, editToken: crypto.randomUUID(), step: 1,
    goalsText: profile?.goalsText ?? goals.map((goal) => goal.title).join('\n'),
    idealLife: profile?.description ?? '', horizon: profile?.horizonYears === 2 ? 2 : 1,
    expectedProfileUpdatedAt: profile?.updatedAt ?? null, goalIds: [], selected: [], page: 0,
  };
}

export function readVisionDraft(key: string, profile?: LifeProfile): VisionDraft | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try { return restoreVisionDraft(JSON.parse(raw), profile); } catch { return null; }
}

export function restoreVisionDraft(source: unknown, profile?: LifeProfile): VisionDraft | null {
  try {
    const value = source as Record<string, any>;
    if (!value || typeof value.goalsText !== 'string' || typeof value.idealLife !== 'string') return null;
    const draft = newVisionDraft(profile);
    draft.goalsText = value.goalsText.slice(0, 4000);
    draft.idealLife = value.idealLife.slice(0, 4000);
    draft.horizon = value.horizon === 2 ? 2 : 1;
    if (value.version !== 2) return draft;
    draft.sessionId = typeof value.sessionId === 'string' ? value.sessionId : draft.sessionId;
    draft.revision = Number.isSafeInteger(value.revision) ? value.revision : 0;
    draft.editToken = typeof value.editToken === 'string' ? value.editToken : `${draft.sessionId}:${draft.revision}`;
    draft.writeToken = typeof value.writeToken === 'string' ? value.writeToken : undefined;
    draft.step = [1, 2, 3, 4].includes(value.step) ? value.step : 1;
    draft.operationId = typeof value.operationId === 'string' ? value.operationId : undefined;
    draft.expectedProfileUpdatedAt = typeof value.expectedProfileUpdatedAt === 'string' ? value.expectedProfileUpdatedAt : null;
    draft.manual = value.manual === true;
    if (value.plan) {
      // An editing draft can legitimately contain an empty title or summary.
      // Strict semantic validation belongs to confirmation, not restoration.
      const plan = value.plan;
      if (typeof plan.summary === 'string' && plan.summary.length <= 2000 && Array.isArray(plan.goals) && plan.goals.length > 0 && plan.goals.length <= 8 && plan.goals.every((goal: LifePlan['goals'][number]) => goal && typeof goal.title === 'string' && goal.title.length <= 160 && typeof goal.direction === 'string' && goal.direction.length <= 40 && typeof goal.reason === 'string' && goal.reason.length <= 500 && Number.isInteger(goal.importance) && goal.importance >= 1 && goal.importance <= 5)) draft.plan = plan;
      else draft.step = 2;
    }
    const count = draft.plan?.goals.length ?? 0;
    draft.goalIds = Array.from({ length: count }, (_, i) => typeof value.goalIds?.[i] === 'string' ? value.goalIds[i] : null);
    draft.selected = Array.from({ length: count }, (_, i) => value.selected?.[i] !== false);
    draft.page = Math.max(0, Math.min(Math.ceil(count / 3) - 1, Number.isInteger(value.page) ? value.page : 0));
    if (draft.step >= 3 && !draft.plan) draft.step = 2;
    return draft;
  } catch { return null; }
}

/** Match once before editing. A changed title never changes its existing identity. */
export function matchVisionGoalIds(plan: LifePlan, goals: { id: string; title: string }[]): (string | null)[] {
  const used = new Set<string>();
  return plan.goals.map((goal) => {
    const match = goals.find((old) => !used.has(old.id) && old.title.trim() === goal.title.trim());
    if (match) used.add(match.id);
    return match?.id ?? null;
  });
}

export function draftFromOperation(operation: AiOperationRecord, profile?: LifeProfile): VisionDraft {
  const snapshot = operation.inputSnapshot as VisionSnapshot;
  const draft = newVisionDraft(profile);
  draft.goalsText = snapshot.goalsText ?? '';
  draft.idealLife = snapshot.idealLife ?? '';
  draft.horizon = snapshot.horizonYears === 2 ? 2 : 1;
  draft.step = 2;
  draft.operationId = operation.id;
  draft.sessionId = snapshot.draftSessionId ?? draft.sessionId;
  draft.revision = snapshot.draftRevision ?? 0;
  // Old requests predate conflict snapshots. Treat unknown prior profile as null;
  // never silently authorize replacing a newer profile on their behalf.
  draft.expectedProfileUpdatedAt = snapshot.expectedProfileUpdatedAt ?? null;
  draft.manual = snapshot.manual;
  return draft;
}
