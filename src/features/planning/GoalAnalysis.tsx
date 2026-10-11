import { t, translateError } from '../../i18n';
import { ControlIcon } from "../../components/ControlIcon";
import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ApiRequestError, acknowledgeOperation, awaitOperation, getOperation, submitOperation, type ServerOperation } from '../../ai/client';
import { beginAiOperation, updateAiOperation } from '../../domain/ai-operations';
import { confirmGoalSuggestions, type GoalAiEdit, type GoalAiSuggestion } from '../../domain/planning';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { db, type GoalRecord, type LifeProfile } from '../../storage/db';
export function GoalAnalysis({ chapterId, goals }: {
    chapterId: string;
    goals: GoalRecord[];
}) {
    const database = db;
    const requireCurrent = () => { if (database !== db) throw new Error(t("任务状态已经改变，请读取现有结果。")); };
    const profile = useLiveQuery(() => database.profiles.where('chapterId').equals(chapterId).first(), [chapterId, database.name]);
    const operations = useLiveQuery(() => database.aiOperations.where('chapterId').equals(chapterId).filter((item) => item.kind === 'goal').toArray(), [chapterId]) ?? [];
    const latest = [...operations].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const [busy, setBusy] = useState(false);
    const [open, setOpen] = useState(false);
    const dialogRef = useRef<HTMLElement>(null);
    useDialogFocus(open, dialogRef, () => setOpen(false));
    const [edits, setEdits] = useState<GoalAiEdit[]>([]);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const suggestions = latest?.status === 'received' && Array.isArray(latest.result) ? latest.result as GoalAiSuggestion[] : [];
    const editable = (rows: GoalAiSuggestion[]) => rows.map((item) => ({ goalId: item.goalId, taskTitle: item.taskTitle, taskKind: item.taskKind, reward: item.reward }));
    async function receive(operationId: string, initial?: ServerOperation<GoalAiSuggestion[]>) {
        requireCurrent();
        const response = await awaitOperation(operationId, initial, 120_000, () => database === db);
        requireCurrent();
        if (response.status === 'failed') {
            await updateAiOperation(operationId, 'failed', { error: response.error }, database);
            throw new Error(translateError(response.error) || t("目标分析失败。"));
        }
        if (!Array.isArray(response.result))
            throw new Error(t("目标分析结果无效。"));
        await updateAiOperation(operationId, 'received', { result: response.result }, database);
        requireCurrent();
        setEdits(editable(response.result));
        setOpen(true);
        setMessage(t("建议已返回，确认前不会改变现有计划。"));
    }
    async function analyze() {
        if (!goals.length || goals.length > 10) {
            setError(t("请先准备 1 到 10 个目标。"));
            return;
        }
        setBusy(true);
        setError('');
        setMessage('');
        const operationId = crypto.randomUUID();
        const inputs = goals.filter((goal) => goal.status === 'active').map(({ id, title, direction, importance, urgency, difficulty, dueDate }) => ({ id, title, direction, importance, urgency, difficulty, dueDate }));
        try {
            const frozenProfile: LifeProfile | null = profile ? { ...profile, directions: [...profile.directions] } : null;
            await beginAiOperation({ id: operationId, kind: 'goal', inputSnapshot: { profile: frozenProfile, goals: inputs } }, database);
            requireCurrent();
            const initial = await submitOperation<GoalAiSuggestion[]>('/api/goals/analyze', { operationId, profile: frozenProfile, goals: inputs });
            requireCurrent();
            await updateAiOperation(operationId, 'running', {}, database);
            await receive(operationId, initial);
        }
        catch (cause) {
            if (database !== db) return;
            const current = await database.aiOperations.get(operationId);
            const status = cause instanceof ApiRequestError && cause.status !== 404 ? 'failed' : 'unknown';
            if (current?.status !== 'failed' && current?.status !== 'received')
                await updateAiOperation(operationId, status, { error: cause instanceof Error ? cause.message : t("请求状态未知。") }, database).catch(() => undefined);
            setError(cause instanceof Error ? cause.message : t("目标分析失败。"));
        }
        finally {
            setBusy(false);
        }
    }
    async function query() {
        if (!latest)
            return;
        setBusy(true);
        setError('');
        try {
            await receive(latest.id, await getOperation<GoalAiSuggestion[]>(latest.id));
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("无法查询结果。"));
        }
        finally {
            setBusy(false);
        }
    }
    async function confirm() {
        if (!latest)
            return;
        setBusy(true);
        setError('');
        try {
            await confirmGoalSuggestions(latest.id, edits, database);
            requireCurrent();
            await acknowledgeOperation(latest.id);
            setOpen(false);
            setMessage(t("AI 建议已加入行动计划。"));
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : t("保存建议失败。"));
        }
        finally {
            setBusy(false);
        }
    }
    const waiting = latest && ['pending', 'running', 'unknown'].includes(latest.status);
    return <section className="planning-ai"><div><h2>{t("AI 目标分析")}</h2></div><div className="planning-ai__actions"><button className="button button--primary" onClick={analyze} disabled={busy || !goals.length}>{busy ? t("正在分析…") : t("AI 分析目标")}</button>{waiting && <button className="button" onClick={query} disabled={busy}>{t("查询上次结果")}</button>}{suggestions.length > 0 && <button className="button" onClick={() => { setEdits(editable(suggestions)); setOpen(true); }} disabled={busy}>{t("查看上次建议")}</button>}</div>{message && <p className="space-notice" role="status">{message}</p>}{error && <p className="space-error" role="alert">{translateError(error)}</p>}{open && <div className="wizard-backdrop"><section className="chapter-wizard planning-dialog" role="dialog" aria-modal="true" aria-label={t("AI 目标建议")} ref={dialogRef} tabIndex={-1}><header><div><h2>{t("AI 目标建议")}</h2></div><button aria-label={t("关闭目标建议")} onClick={() => setOpen(false)} disabled={busy}><ControlIcon name="close"/></button></header><div className="wizard-body planning-ai__results">{[...suggestions].sort((a, b) => a.priority - b.priority).map((item) => { const edit = edits.find((entry) => entry.goalId === item.goalId); const goal = goals.find((entry) => entry.id === item.goalId); return <article key={item.goalId}><strong>{item.priority}. {goal?.title ?? t("已变化的目标")}</strong><p>{item.reason}</p><label>{t("建议行动")}<input value={edit?.taskTitle ?? ''} onChange={(event) => setEdits((current) => current.map((entry) => entry.goalId === item.goalId ? { ...entry, taskTitle: event.target.value } : entry))}/></label><div className="planning-row"><label>{t("类型")}<select value={edit?.taskKind ?? 'once'} onChange={(event) => setEdits((current) => current.map((entry) => entry.goalId === item.goalId ? { ...entry, taskKind: event.target.value as GoalAiEdit['taskKind'] } : entry))}><option value="once">{t("一次性")}</option><option value="daily">{t("每日")}</option></select></label><label>{t("积分")}<input type="number" min="0" max="100" value={edit?.reward ?? 0} onChange={(event) => setEdits((current) => current.map((entry) => entry.goalId === item.goalId ? { ...entry, reward: Number(event.target.value) } : entry))}/></label></div></article>; })}</div>{error && <p className="space-error" role="alert">{translateError(error)}</p>}<footer><button className="button" onClick={() => setOpen(false)} disabled={busy}>{t("暂不采用")}</button><button className="button button--primary" onClick={confirm} disabled={busy}>{busy ? t("正在保存…") : t("确认并加入行动")}</button></footer></section></div>}</section>;
}
