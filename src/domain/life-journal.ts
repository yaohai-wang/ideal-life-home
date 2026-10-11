import { t } from '../i18n';
import { db, type LifeDB, type LifeProfile, type GoalRecord, } from "../storage/db";
import { RuleError } from "./actions";
import { STARTER_POINTS, DAILY_POINT_CAP, WELLBEING_POINT_CAP, actionPoints, type EvaluatedAction, } from "./economy";
import { validateLifePlan, validateLifePlanInput, validateDailyActions, type LifePlan, type LifePlanInput, } from "./life-schemas";
export type { LifePlan, LifePlanInput } from "./life-schemas";
export function localDay(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export async function grantStarterPoints(database: LifeDB = db) {
    return database.transaction("rw", [database.meta, database.wallets, database.ledger], async () => {
        const meta = await database.meta.get("singleton");
        if (!meta)
            throw new RuleError(t("本地记录尚未初始化。"));
        if (await database.ledger
            .where("datasetId")
            .equals(meta.activeDatasetId)
            .filter((entry) => entry.type === "starter")
            .count())
            return 0;
        const wallet = await database.wallets.get(meta.activeDatasetId);
        if (!wallet)
            throw new RuleError(t("积分记录不完整。"));
        const now = new Date().toISOString();
        await database.ledger.add({
            id: crypto.randomUUID(),
            datasetId: meta.activeDatasetId,
            chapterId: meta.currentChapterId,
            operationId: `starter:${meta.activeDatasetId}`,
            type: "starter",
            amount: STARTER_POINTS,
            referenceId: meta.activeDatasetId,
            createdAt: now,
        });
        await database.wallets.put({
            ...wallet,
            spendable: wallet.spendable + STARTER_POINTS,
            revision: wallet.revision + 1,
        });
        await database.meta.put({
            ...meta,
            revision: meta.revision + 1,
            updatedAt: now,
        });
        return STARTER_POINTS;
    });
}
export interface ConfirmedLifePlan {
    plan: LifePlan;
    /** Per-row identity. Explicit null means a new goal; omission uses exact titles. */
    goalIds?: (string | null)[];
    /** null expects the first vision; undefined retains the legacy save behavior. */
    expectedProfileUpdatedAt?: string | null;
}
export async function saveLifePlan(operationId: string, database: LifeDB = db, confirmed?: ConfirmedLifePlan) {
    return database.transaction("rw", [database.meta, database.aiOperations, database.profiles, database.goals], async () => {
        const meta = await database.meta.get("singleton");
        const operation = await database.aiOperations.get(operationId);
        if (!meta ||
            !operation ||
            operation.kind !== "life" ||
            operation.chapterId !== meta.currentChapterId ||
            operation.datasetId !== meta.activeDatasetId)
            throw new RuleError(t("生活规划已不属于当前章节。"));
        if (operation.status === "saved")
            return;
        if (operation.status !== "received")
            throw new RuleError(t("规划尚未完成。"));
        const input = validateLifePlanInput(operation.inputSnapshot);
        const plan = validateLifePlan(confirmed?.plan ?? operation.result);
        const old = await database.profiles
            .where("chapterId")
            .equals(meta.currentChapterId)
            .filter((profile) => profile.datasetId === meta.activeDatasetId)
            .first();
        if (confirmed?.expectedProfileUpdatedAt !== undefined &&
            (old?.updatedAt ?? null) !== confirmed.expectedProfileUpdatedAt)
            throw new RuleError(t("愿景已在别处更新，请重新打开后再保存。"));
        // Two confirmations within a millisecond must still get distinct revisions.
        const previousTime = old ? Date.parse(old.updatedAt) : 0;
        const now = new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString();
        const previous = (await database.goals
            .where("chapterId")
            .equals(meta.currentChapterId)
            .toArray()).filter((goal) => goal.datasetId === meta.activeDatasetId && goal.horizonYears);
        const goalIds = confirmed?.goalIds;
        if (goalIds && goalIds.length !== plan.goals.length)
            throw new RuleError(t("愿景目标与原目标的对应关系不完整。"));
        const reused = new Set<string>();
        const matches = plan.goals.map((goal, index) => {
            const requestedId = goalIds?.[index];
            if (goalIds && requestedId !== null && typeof requestedId !== "string")
                throw new RuleError(t("愿景目标的对应关系无效。"));
            const candidates = goalIds
                ? previous.filter((entry) => entry.id === requestedId)
                : previous.filter((entry) => entry.status === "active" && entry.title === goal.title);
            const matched = candidates.length === 1 ? candidates[0] : undefined;
            if (goalIds && requestedId !== null && !matched)
                throw new RuleError(t("原目标已改变，请重新打开愿景后再保存。"));
            if (matched && reused.has(matched.id))
                throw new RuleError(t("同一个原目标不能对应多项愿景。"));
            if (matched)
                reused.add(matched.id);
            return matched;
        });
        const profile: LifeProfile = {
            id: old?.id ?? crypto.randomUUID(),
            datasetId: meta.activeDatasetId,
            chapterId: meta.currentChapterId,
            background: "",
            availableTime: "",
            difficulty: "",
            values: "",
            habits: "",
            socialPreference: "",
            desiredFeeling: "",
            ...old,
            directions: [...new Set(plan.goals.map((goal) => goal.direction))],
            description: input.idealLife,
            horizonYears: input.horizonYears,
            idealSummary: plan.summary,
            goalsText: input.goalsText,
            updatedAt: now,
        };
        await database.profiles.put(profile);
        // Keep historical actions/accounting and the identity of retained goals.
        for (const goal of previous.filter((goal) => goal.status === "active" && !reused.has(goal.id)))
            await database.goals.update(goal.id, { status: "draft" });
        for (const [index, goal] of plan.goals.entries()) {
            const matched = matches[index];
            const id = matched?.id ?? crypto.randomUUID();
            const due = new Date();
            due.setFullYear(due.getFullYear() + input.horizonYears);
            await database.goals.put({
                ...matched,
                id,
                sourceId: matched?.sourceId ?? id,
                datasetId: meta.activeDatasetId,
                chapterId: meta.currentChapterId,
                title: goal.title,
                direction: goal.direction,
                importance: goal.importance,
                urgency: matched?.urgency ?? 3,
                difficulty: matched?.difficulty ?? 3,
                priority: index + 1,
                horizonYears: input.horizonYears,
                dueDate: matched && matched.horizonYears === input.horizonYears
                    ? matched.dueDate
                    : localDay(due),
                aiReason: goal.reason,
                status: "active",
                createdAt: matched?.createdAt ?? now,
            });
        }
        await database.aiOperations.update(operationId, {
            status: "saved",
            result: plan,
            updatedAt: now,
        });
        await database.meta.put({
            ...meta,
            onboardingDone: true,
            revision: meta.revision + 1,
            updatedAt: now,
        });
    });
}
export interface DailyCandidate {
    id: string;
    action: EvaluatedAction;
    reward: number;
    duplicate: boolean;
}
export interface DailyPreview {
    operationId: string;
    day: string;
    candidates: DailyCandidate[];
    awarded: number;
    token: string;
}
export interface DailyConfirmation {
    operationId: string;
    selectedIds: string[];
    expectedPreviewToken?: string;
    draftId?: string;
    draftRevision?: number;
    draftSessionId?: string;
}
export const dailyActionKey = (datasetId: string, day: string, action: Pick<EvaluatedAction, "title" | "category">) => {
    const normalized = action.title.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
    return `${datasetId}:journal:${day}:${["meal", "sleep", "wellbeing"].includes(action.category) ? action.category : normalized}`;
};
export const wellbeingCategory = (category?: string) => ["meal", "sleep", "wellbeing"].includes(category ?? "");
export async function hasValidVision(chapterId: string, database: LifeDB = db) {
    const profile = await database.profiles.where("chapterId").equals(chapterId).first();
    const goals = await database.goals.where("chapterId").equals(chapterId).toArray();
    return Boolean(profile?.idealSummary?.trim() && goals.some((goal) => goal.status === "active" && goal.horizonYears));
}
export async function previewDailySelection(operationId: string, selectedIds?: string[], database: LifeDB = db): Promise<DailyPreview> {
    const meta = await database.meta.get("singleton");
    const operation = await database.aiOperations.get(operationId);
    if (!meta || !operation || operation.kind !== "daily" || operation.chapterId !== meta.currentChapterId || operation.datasetId !== meta.activeDatasetId)
        throw new RuleError(t("每日记录已不属于当前章节。"));
    if (operation.status !== "received" || !Array.isArray(operation.result))
        throw new RuleError(t("记录尚未评估完成。"));
    const input = operation.inputSnapshot as {
        day: string;
        goals: GoalRecord[];
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day))
        throw new RuleError(t("记录日期无效。"));
    const actions = validateDailyActions({ actions: operation.result }, input.goals);
    const selected = new Set(selectedIds ?? actions.map((_, index) => `${operationId}:${index}`));
    if (selectedIds && (selected.size !== selectedIds.length || selectedIds.some((id) => !actions.some((_, index) => id === `${operationId}:${index}`))))
        throw new RuleError(t("候选条目已改变，请重新选择。"));
    const existing = await database.completions.where("datasetId").equals(meta.activeDatasetId).filter((entry) => entry.localDate === input.day).toArray();
    const oldTasks = await database.tasks.where("datasetId").equals(meta.activeDatasetId).toArray();
    const active = existing.filter((entry) => entry.status !== "deleted");
    let total = active.reduce((sum, entry) => sum + entry.reward, 0);
    let wellbeing = active.reduce((sum, entry) => sum + (wellbeingCategory(entry.evaluation?.category ?? oldTasks.find((task) => task.id === entry.taskId)?.evaluationCategory) ? entry.reward : 0), 0);
    const keys = new Set(existing.map((entry) => entry.dedupeKey));
    for (const entry of existing) {
        const task = oldTasks.find((row) => row.id === entry.taskId);
        const title = entry.description ?? task?.title;
        const category = entry.evaluation?.category ?? task?.evaluationCategory;
        if (title && category)
            keys.add(dailyActionKey(meta.activeDatasetId, input.day, { title, category: category as EvaluatedAction['category'] }));
    }
    const wallet = await database.wallets.get(meta.activeDatasetId);
    if (!wallet)
        throw new RuleError(t("积分记录不完整。"));
    const candidates = actions.map((action, index) => {
        const id = `${operationId}:${index}`;
        const key = dailyActionKey(meta.activeDatasetId, input.day, action);
        const duplicate = keys.has(key);
        const reward = !selected.has(id) || duplicate ? 0 : Math.max(0, Math.min(actionPoints(action), DAILY_POINT_CAP - total, wellbeingCategory(action.category) ? WELLBEING_POINT_CAP - wellbeing : DAILY_POINT_CAP));
        if (selected.has(id) && !duplicate) {
            total += reward;
            if (wellbeingCategory(action.category))
                wellbeing += reward;
            keys.add(key);
        }
        return { id, action, reward, duplicate };
    });
    const token = JSON.stringify([operationId, wallet.revision, existing.map((row) => [row.id, row.revision ?? 0, row.reward, row.status ?? "active"]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [...selected].sort(), candidates.map((row) => [row.id, row.reward, row.duplicate])]);
    return { operationId, day: input.day, candidates, awarded: candidates.reduce((sum, row) => sum + row.reward, 0), token };
}
export async function confirmDailySelection(input: DailyConfirmation, database: LifeDB = db) {
    return database.transaction("rw", [database.meta, database.aiOperations, database.profiles, database.goals, database.tasks, database.completions, database.ledger, database.wallets, database.drafts], async () => {
        const meta = await database.meta.get("singleton");
        const operation = await database.aiOperations.get(input.operationId);
        if (!meta || !operation || operation.datasetId !== meta.activeDatasetId || operation.chapterId !== meta.currentChapterId || operation.kind !== "daily")
            throw new RuleError(t("每日记录已不属于当前章节。"));
        if (operation.status === "saved")
            return { awarded: 0, duplicate: true, empty: false };
        if (!await hasValidVision(meta.currentChapterId, database))
            throw new RuleError(t("先保存一份有效愿景，再确认这些行动。"));
        const preview = await previewDailySelection(input.operationId, input.selectedIds, database);
        if (input.expectedPreviewToken && preview.token !== input.expectedPreviewToken)
            throw new RuleError(t("积分或记录已更新，请查看新预览后再确认。"));
        const selected = new Set(input.selectedIds);
        const rows = preview.candidates.filter((row) => selected.has(row.id) && !row.duplicate);
        const wallet = (await database.wallets.get(meta.activeDatasetId))!;
        const goals = await database.goals.where("chapterId").equals(meta.currentChapterId).toArray();
        let dailyGoal = goals.find((goal) => goal.sourceId.startsWith('journal:') && !goal.horizonYears);
        const now = new Date().toISOString();
        for (const row of rows) {
            const action = row.action;
            const linked = goals.find((goal) => goal.id === action.goalId && goal.status === "active");
            if (action.category === "goal" && !linked)
                throw new RuleError(t("关联目标已改变，请返回输入重新整理。"));
            if (!linked && !dailyGoal) {
                const id = crypto.randomUUID();
                dailyGoal = { id, sourceId: `journal:${meta.currentChapterId}`, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, title: t("照顾自己的日常"), direction: t("日常"), importance: 1, urgency: 1, difficulty: 1, status: "active", createdAt: now };
                await database.goals.add(dailyGoal);
            }
            const taskId = crypto.randomUUID();
            const completionId = crypto.randomUUID();
            await database.tasks.add({ id: taskId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, goalId: (linked ?? dailyGoal)!.id, sourceId: taskId, title: action.title, kind: "once", reward: row.reward, status: "completed", importance: action.importance, evaluationCategory: action.category, aiReason: action.reason, reportOperationId: input.operationId, createdAt: now });
            await database.completions.add({ id: completionId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, taskId, sourceId: taskId, dedupeKey: dailyActionKey(meta.activeDatasetId, preview.day, action), completedAt: now, localDate: preview.day, reward: row.reward, operationId: row.id,
                description: action.title, revision: 1, status: "active", goalId: action.goalId,
                goalSnapshot: linked ? { id: linked.id, title: linked.title, direction: linked.direction, importance: linked.importance } : null,
                evaluation: { category: action.category, importance: action.importance, effort: action.effort, reason: action.reason, ruleVersion: 1 }, updatedAt: now });
            await database.ledger.add({ id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, operationId: row.id, type: "reward", amount: row.reward, referenceId: completionId, createdAt: now });
        }
        await database.wallets.put({ ...wallet, spendable: wallet.spendable + preview.awarded, lifetimeGrowth: wallet.lifetimeGrowth + preview.awarded, revision: wallet.revision + 1 });
        // The confirmed actions are the history. The original free-form report is temporary.
        await database.aiOperations.put({ ...operation, status: "saved", inputSnapshot: { day: preview.day }, result: undefined, updatedAt: now });
        if (input.draftId && input.draftRevision !== undefined) {
            const draft = await database.drafts.get(input.draftId);
            if (draft && draft.datasetId === meta.activeDatasetId && draft.revision === input.draftRevision && (!input.draftSessionId || draft.sessionId === input.draftSessionId) && (draft.data as {
                operationId?: string;
            }).operationId === operation.id)
                await database.drafts.delete(draft.id);
        }
        await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
        return { awarded: preview.awarded, duplicate: rows.length === 0, empty: preview.candidates.length === 0 };
    });
}
/** Kept for older callers; the current UI always passes an explicit selection. */
export async function saveDailyEvaluation(operationId: string, database: LifeDB = db) {
    const operation = await database.aiOperations.get(operationId);
    if (operation?.status === "saved")
        return { awarded: 0, duplicate: true, empty: false };
    const result = Array.isArray(operation?.result) ? operation.result : [];
    return confirmDailySelection({ operationId, selectedIds: result.map((_, index) => `${operationId}:${index}`) }, database);
}
