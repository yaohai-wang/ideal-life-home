import { t } from '../i18n';
import { db, type GoalRecord, type LifeDB, type LifeProfile, type TaskKind, type TaskRecord } from '../storage/db';
import { RuleError } from './actions';
export interface ProfileInput {
    directions: string[];
    description: string;
    background: string;
    availableTime: string;
    difficulty: string;
    values: string;
    habits: string;
    socialPreference: string;
    desiredFeeling: string;
}
export interface PlanInput {
    title: string;
    direction: string;
    importance: number;
    urgency: number;
    difficulty: number;
    dueDate?: string;
    taskTitle: string;
    taskKind: TaskKind;
    reward: number;
}
export interface OnboardingDraft {
    profile: ProfileInput;
    plan: PlanInput;
}
function assertPlan(plan: PlanInput) {
    if (!plan.title.trim())
        throw new RuleError(t("请填写一个具体目标。"));
    if (!plan.taskTitle.trim())
        throw new RuleError(t("请填写一项可以执行的行动。"));
    for (const value of [plan.importance, plan.urgency, plan.difficulty])
        if (!Number.isInteger(value) || value < 1 || value > 5)
            throw new RuleError(t("重要度、紧急度和难度需要选择 1 到 5。"));
    if (!Number.isInteger(plan.reward) || plan.reward < 0 || plan.reward > 100)
        throw new RuleError(t("行动积分需要是 0 到 100 的整数。"));
    if (plan.taskKind !== 'once' && plan.taskKind !== 'daily')
        throw new RuleError(t("行动类型无效。"));
}
export async function saveOnboardingDraft(draft: OnboardingDraft, step: number, database: LifeDB = db) {
    if (!Number.isInteger(step) || step < 0 || step > 2)
        throw new RuleError(t("引导步骤无效。"));
    return database.transaction('rw', database.meta, database.drafts, async () => {
        const meta = await database.meta.get('singleton');
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        const now = new Date().toISOString();
        await database.drafts.put({ id: `onboarding:${meta.activeDatasetId}`, datasetId: meta.activeDatasetId, kind: 'onboarding', data: draft, updatedAt: now });
        await database.meta.put({ ...meta, onboardingStep: step, revision: meta.revision + 1, updatedAt: now });
    });
}
export async function finishOnboarding(draft: OnboardingDraft, database: LifeDB = db) {
    assertPlan(draft.plan);
    return database.transaction('rw', [database.meta, database.profiles, database.goals, database.tasks, database.drafts], async () => {
        const meta = await database.meta.get('singleton');
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        if (meta.onboardingDone)
            throw new RuleError(t("初始设定已经完成。"));
        const now = new Date().toISOString();
        const profile: LifeProfile = { id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, ...draft.profile, directions: [...draft.profile.directions], updatedAt: now };
        const goalId = crypto.randomUUID();
        const taskId = crypto.randomUUID();
        const goal: GoalRecord = { id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: draft.plan.title.trim(), direction: draft.plan.direction.trim(), importance: draft.plan.importance, urgency: draft.plan.urgency, difficulty: draft.plan.difficulty, dueDate: draft.plan.dueDate || undefined, status: 'active', createdAt: now };
        const task: TaskRecord = { id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title: draft.plan.taskTitle.trim(), kind: draft.plan.taskKind, reward: draft.plan.reward, status: 'active', createdAt: now };
        await database.profiles.add(profile);
        await database.goals.add(goal);
        await database.tasks.add(task);
        await database.drafts.delete(`onboarding:${meta.activeDatasetId}`);
        await database.meta.put({ ...meta, onboardingDone: true, onboardingStep: 0, revision: meta.revision + 1, updatedAt: now });
        return { profile, goal, task };
    });
}
export async function saveProfile(input: ProfileInput, database: LifeDB = db) {
    return database.transaction('rw', [database.meta, database.profiles], async () => {
        const meta = await database.meta.get('singleton');
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        const old = await database.profiles.where('chapterId').equals(meta.currentChapterId).first();
        const now = new Date().toISOString();
        const profile: LifeProfile = { id: old?.id ?? crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, ...input, directions: [...input.directions], updatedAt: now };
        await database.profiles.put(profile);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return profile;
    });
}
export async function addManualPlan(input: PlanInput, database: LifeDB = db) {
    assertPlan(input);
    return database.transaction('rw', [database.meta, database.goals, database.tasks], async () => {
        const meta = await database.meta.get('singleton');
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        const now = new Date().toISOString();
        const goalId = crypto.randomUUID();
        const taskId = crypto.randomUUID();
        const goal: GoalRecord = { id: goalId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, sourceId: goalId, title: input.title.trim(), direction: input.direction.trim(), importance: input.importance, urgency: input.urgency, difficulty: input.difficulty, dueDate: input.dueDate || undefined, status: 'active', createdAt: now };
        const task: TaskRecord = { id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId, sourceId: taskId, title: input.taskTitle.trim(), kind: input.taskKind, reward: input.reward, status: 'active', createdAt: now };
        await database.goals.add(goal);
        await database.tasks.add(task);
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return { goal, task };
    });
}
export interface GoalAiSuggestion {
    goalId: string;
    priority: number;
    reason: string;
    taskTitle: string;
    taskKind: TaskKind;
    reward: number;
}
export interface GoalAiEdit {
    goalId: string;
    taskTitle: string;
    taskKind: TaskKind;
    reward: number;
}
export async function confirmGoalSuggestions(operationId: string, edits: GoalAiEdit[], database: LifeDB = db) {
    return database.transaction('rw', [database.meta, database.aiOperations, database.goals, database.tasks], async () => {
        const meta = await database.meta.get('singleton');
        const operation = await database.aiOperations.get(operationId);
        if (!meta || !operation || operation.datasetId !== meta.activeDatasetId || operation.chapterId !== meta.currentChapterId || operation.kind !== 'goal' || operation.status !== 'received')
            throw new RuleError(t("当前没有可确认的 AI 建议。"));
        const suggestions = operation.result as GoalAiSuggestion[];
        if (!Array.isArray(suggestions) || !suggestions.length || edits.length !== suggestions.length || new Set(edits.map((edit) => edit.goalId)).size !== edits.length)
            throw new RuleError(t("请确认全部目标建议。"));
        const goals = await database.goals.where('chapterId').equals(meta.currentChapterId).toArray();
        const byId = new Map(goals.map((goal) => [goal.id, goal]));
        for (const edit of edits) {
            const goal = byId.get(edit.goalId);
            const suggestion = suggestions.find((row) => row.goalId === edit.goalId);
            if (!goal || goal.status !== 'active' || !suggestion)
                throw new RuleError(t("目标已改变，请重新分析。"));
            if (!edit.taskTitle.trim() || edit.taskTitle.length > 160 || !['once', 'daily'].includes(edit.taskKind) || !Number.isInteger(edit.reward) || edit.reward < 0 || edit.reward > 100)
                throw new RuleError(t("建议行动或积分无效。"));
        }
        const now = new Date().toISOString();
        for (const edit of edits) {
            const goal = byId.get(edit.goalId)!;
            const suggestion = suggestions.find((row) => row.goalId === edit.goalId)!;
            await database.goals.put({ ...goal, priority: suggestion.priority, aiReason: suggestion.reason, suggestionVersion: (goal.suggestionVersion ?? 0) + 1 });
            const taskId = crypto.randomUUID();
            await database.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId: goal.id, sourceId: taskId, title: edit.taskTitle.trim(), kind: edit.taskKind, reward: edit.reward, status: 'active', createdAt: now });
        }
        await database.aiOperations.put({ ...operation, status: 'saved', updatedAt: now });
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
    });
}
