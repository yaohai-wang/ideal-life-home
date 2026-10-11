import { t } from '../i18n';
import { db, type CompletionRecord, type LifeDB } from '../storage/db';
import { RuleError } from './actions';
export async function readJournalEntries(datasetId: string, chapterId: string, database: LifeDB = db) {
    const rows = await database.completions.where('chapterId').equals(chapterId).filter((entry) => entry.datasetId === datasetId && entry.status !== 'deleted').toArray();
    const tasks = await database.tasks.where('chapterId').equals(chapterId).toArray();
    const goals = await database.goals.where('chapterId').equals(chapterId).toArray();
    return rows.map((entry) => {
        const task = tasks.find((row) => row.id === entry.taskId);
        const goal = goals.find((row) => row.id === task?.goalId);
        return { ...entry, description: entry.description ?? task?.title ?? t("历史行动"), revision: entry.revision ?? 0,
            goalSnapshot: entry.goalSnapshot !== undefined ? entry.goalSnapshot : task?.evaluationCategory === 'goal' && goal ? { id: goal.id, title: goal.title, direction: goal.direction, importance: goal.importance } : null,
            reason: entry.evaluation?.reason ?? task?.aiReason ?? '', };
    }).sort((a, b) => b.localDate.localeCompare(a.localDate) || b.completedAt.localeCompare(a.completedAt));
}
export async function readJournalEntry(id: string, datasetId: string, database: LifeDB = db) {
    const entry: CompletionRecord | undefined = await database.completions.get(id);
    if (!entry || entry.datasetId !== datasetId || entry.status === 'deleted')
        throw new RuleError(t("这条记录已不存在，请刷新列表。"));
    const rows = await readJournalEntries(datasetId, entry.chapterId, database);
    return rows.find((row) => row.id === id)!;
}
