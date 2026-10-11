import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LifeDB, ensureInitialized } from '../src/storage/db';
import { beginAiOperation, updateAiOperation } from '../src/domain/ai-operations';
import { confirmDailySelection, previewDailySelection, saveLifePlan } from '../src/domain/life-journal';
import { beginJournalCorrection, confirmJournalCorrection, previewJournalCorrection } from '../src/domain/journal-corrections';
import { clearDraftVersion, migrateLegacyDrafts, readDraft, saveDraft } from '../src/domain/drafts';
import { verifyLedger } from '../src/domain/actions';
import type { EvaluatedAction } from '../src/domain/economy';
import { exportBackup, inspectBackup, restoreBackup } from '../src/domain/backup';

let database: LifeDB;
let datasetId: string, chapterId: string, goalId: string;
beforeEach(async () => {
  database = new LifeDB(`confirmation-${crypto.randomUUID()}`); await ensureInitialized(database);
  const meta = (await database.meta.get('singleton'))!; datasetId = meta.activeDatasetId; chapterId = meta.currentChapterId;
  const id = crypto.randomUUID();
  await beginAiOperation({ id, kind: 'life', inputSnapshot: { goalsText: '完成作品集', idealLife: '', horizonYears: 2 } }, database);
  await updateAiOperation(id, 'received', { result: { summary: '专注创作，认真生活。', goals: [{ title: '完成作品集', direction: '创作', importance: 5, reason: '我选择的方向。' }] } }, database);
  await saveLifePlan(id, database); goalId = (await database.goals.toArray())[0].id;
});
afterEach(async () => database.delete());
const action = (title = '完成首页', effort = 5): EvaluatedAction => ({ title, goalId, category: 'goal', importance: 5, effort, reason: '推动目标。' });
async function evaluate(actions: EvaluatedAction[], day = '2026-10-07') {
  const id = crypto.randomUUID();
  await beginAiOperation({ id, kind: 'daily', inputSnapshot: { text: '这是应当清理的原始手记', day, goals: await database.goals.toArray() } }, database);
  await updateAiOperation(id, 'received', { result: actions }, database); return id;
}
async function confirm(id: string, indices = [0]) {
  const selectedIds = indices.map((index) => `${id}:${index}`);
  const preview = await previewDailySelection(id, selectedIds, database);
  return confirmDailySelection({ operationId: id, selectedIds, expectedPreviewToken: preview.token }, database);
}
async function correction(entryId: string, result: EvaluatedAction | null, description = '完成修改后的首页') {
  const id = crypto.randomUUID();
  await beginJournalCorrection({ id, datasetId, chapterId: (await database.meta.get('singleton'))!.currentChapterId, entryId, mode: 'edit', description }, database);
  await updateAiOperation(id, 'received', { result: { action: result } }, database);
  return previewJournalCorrection(id, database);
}

describe('确认手记与积分更正', () => {
  it('预览不写账，只保存明确勾选条目，正式保存移除原文并保持幂等', async () => {
    const id = await evaluate([action(), action('完成第二页')]);
    const preview = await previewDailySelection(id, [`${id}:1`], database);
    expect(preview.awarded).toBe(50); expect(await database.completions.count()).toBe(0);
    await confirm(id, [1]);
    expect((await database.completions.toArray()).map((row) => row.description)).toEqual(['完成第二页']);
    expect(await database.aiOperations.get(id)).toMatchObject({ status: 'saved', inputSnapshot: { day: '2026-10-07' }, result: undefined });
    expect(JSON.stringify(await database.aiOperations.get(id))).not.toContain('原始手记');
    expect((await confirmDailySelection({ operationId: id, selectedIds: [`${id}:1`] }, database)).awarded).toBe(0);
    expect(await verifyLedger(database)).toMatchObject({ valid: true, growth: 50, spendable: 50 });
  });
  it('确认旧结果不会清除同一天较新的草稿', async () => {
    const id = await evaluate([action()]);
    const submitted = await saveDraft({ kind: 'journal', datasetId, chapterId, scopeId: `${chapterId}:2026-10-07`, data: { text: '旧原文', operationId: id } }, database);
    const newer = await saveDraft({ kind: 'journal', datasetId, chapterId, scopeId: `${chapterId}:2026-10-07`, data: { text: '新草稿' } }, database);
    await confirmDailySelection({ operationId: id, selectedIds: [`${id}:0`], draftId: submitted.id, draftRevision: submitted.revision, draftSessionId: submitted.sessionId }, database);
    expect(await database.drafts.get(newer.id)).toEqual(newer);
    expect(await clearDraftVersion(newer.id, submitted.revision, submitted.sessionId, database)).toBe(false);
  });
  it('匹配已确认版本的原文草稿会在同一交易清理', async () => {
    const id = await evaluate([action()]);
    const draft = await saveDraft({ kind: 'journal', datasetId, chapterId, scopeId: `${chapterId}:2026-10-07`, data: { text: '原文', operationId: id } }, database);
    await confirmDailySelection({ operationId: id, selectedIds: [`${id}:0`], draftId: draft.id, draftRevision: draft.revision, draftSessionId: draft.sessionId }, database);
    expect(await database.drafts.get(draft.id)).toBeUndefined();
  });
  it('更正归档章记录保留原日期与目标，差额入原章账，重复确认不再入账', async () => {
    await confirm(await evaluate([action()]));
    const entry = (await database.completions.toArray())[0];
    const meta = (await database.meta.get('singleton'))!;
    const nextChapterId = crypto.randomUUID();
    await database.chapters.update(chapterId, { status: 'archived' });
    await database.chapters.add({ id: nextChapterId, datasetId, title: '下一章', status: 'current', startedAt: new Date().toISOString() });
    const room = (await database.rooms.where('chapterId').equals(chapterId).first())!;
    await database.rooms.add({ ...room, id: crypto.randomUUID(), chapterId: nextChapterId });
    await database.meta.put({ ...meta, currentChapterId: nextChapterId });
    const preview = await correction(entry.id, action('模型标题忽略', 1));
    expect(preview.delta).toBe(-16);
    const input = { operationId: preview.operationId, expectedPreviewToken: preview.token };
    await confirmJournalCorrection(input, database);
    expect(await database.completions.get(entry.id)).toMatchObject({ chapterId, goalId, localDate: '2026-10-07', description: '完成修改后的首页', reward: 34, revision: 2 });
    expect((await database.ledger.toArray()).find((row) => row.type === 'reward_adjustment')).toMatchObject({ chapterId, amount: -16, referenceId: entry.id });
    expect((await confirmJournalCorrection(input, database)).alreadySaved).toBe(true);
    expect(await verifyLedger(database)).toMatchObject({ valid: true, growth: 34, spendable: 34 });
    const exported = await exportBackup(database);
    await expect(inspectBackup(exported.blob)).resolves.toBeDefined();
  });
  it('原日期上限只重算被更正条目，其他条目奖励不重排', async () => {
    await confirm(await evaluate([action('一'), action('二'), action('三'), action('四')]), [0,1,2,3]);
    const entries = await database.completions.toArray();
    const target = entries.find((row) => row.description === '一')!;
    const other = entries.filter((row) => row.id !== target.id);
    const preview = await correction(target.id, action('新描述', 1));
    expect(preview.reward).toBe(34);
    await confirmJournalCorrection({ operationId: preview.operationId, expectedPreviewToken: preview.token }, database);
    expect(await Promise.all(other.map((row) => database.completions.get(row.id)))).toEqual(other);
    expect((await database.wallets.get(datasetId))!.spendable).toBe(144);
    const duplicate = await evaluate([action('完成修改后的首页')]);
    expect((await previewDailySelection(duplicate, undefined, database)).candidates[0].duplicate).toBe(true);
  });
  it('余额不足时删除原子拒绝，原记录、账目、草稿和任务保持不变', async () => {
    await confirm(await evaluate([action()]));
    const entry = (await database.completions.toArray())[0];
    await database.wallets.update(datasetId, { spendable: 0 });
    const id = crypto.randomUUID();
    await beginJournalCorrection({ id, datasetId, chapterId, entryId: entry.id, mode: 'delete' }, database);
    const preview = await previewJournalCorrection(id, database);
    const before = { completions: await database.completions.toArray(), ledger: await database.ledger.toArray(), wallet: await database.wallets.get(datasetId) };
    await expect(confirmJournalCorrection({ operationId: id, expectedPreviewToken: preview.token }, database)).rejects.toThrow('当前只有');
    expect({ completions: await database.completions.toArray(), ledger: await database.ledger.toArray(), wallet: await database.wallets.get(datasetId) }).toEqual(before);
    expect(await database.journalCorrections.count()).toBe(0);
    expect((await database.aiOperations.get(id))?.status).toBe('received');
  });
  it('两次并发更正只采用第一份，删除扣回当前有效奖励', async () => {
    await confirm(await evaluate([action()]));
    const entry = (await database.completions.toArray())[0];
    const a = await correction(entry.id, action('a',1));
    const b = await correction(entry.id, action('b',2));
    await confirmJournalCorrection({ operationId: a.operationId, expectedPreviewToken: a.token }, database);
    await expect(confirmJournalCorrection({ operationId: b.operationId, expectedPreviewToken: b.token }, database)).rejects.toThrow('另一处更改');
    const deletion = crypto.randomUUID();
    await beginJournalCorrection({ id: deletion, datasetId, chapterId, entryId: entry.id, mode: 'delete' }, database);
    const preview = await previewJournalCorrection(deletion, database);
    expect(preview.delta).toBe(-34);
    await confirmJournalCorrection({ operationId: deletion, expectedPreviewToken: preview.token }, database);
    expect((await database.completions.get(entry.id))?.status).toBe('deleted');
    expect(await verifyLedger(database)).toMatchObject({ valid: true, growth: 0, spendable: 0 });
  });
  it('放弃后晚到结果不能复活原文或任务，跨章响应被阻断', async () => {
    const id = await evaluate([action()]);
    await updateAiOperation(id, 'abandoned', {}, database);
    await updateAiOperation(id, 'received', { result: [action()] }, database);
    expect(await database.aiOperations.get(id)).toMatchObject({ status: 'abandoned', result: undefined, inputSnapshot: { day: '2026-10-07' } });
    const next = await evaluate([action()]);
    await database.meta.update('singleton', { currentChapterId: crypto.randomUUID() });
    await expect(updateAiOperation(next, 'received', { result: [action()] }, database)).rejects.toThrow('当前章节');
  });
});

describe('旧草稿迁移', () => {
  it('备份恢复保留明确的无关联目标，不把生活行动改成合成目标', async () => {
    await confirm(await evaluate([{ title: '认真吃饭', goalId: null, category: 'meal', importance: 1, effort: 1, reason: '照顾自己。' }]));
    const exported = await exportBackup(database), inspected = await inspectBackup(exported.blob);
    await restoreBackup(inspected, (await database.meta.get('singleton'))!.revision, database);
    const entry = (await database.completions.toArray())[0];
    expect(entry.goalId).toBeNull(); expect(entry.goalSnapshot).toBeNull();
    expect(await verifyLedger(database)).toMatchObject({ valid: true, growth: 3, spendable: 3 });
  });
  it('待确认候选在备份恢复后重映射复合选择ID，仍可预览原候选', async () => {
    const id = await evaluate([action(), action('完成第二页')]);
    await saveDraft({ kind: 'journal', datasetId, chapterId, scopeId: `${chapterId}:2026-10-07`, data: { text: '保留的未提交草稿', day: '2026-10-07', operationId: id, selectedIds: [`${id}:1`], view: 'review' } }, database);
    const exported = await exportBackup(database), inspected = await inspectBackup(exported.blob);
    await restoreBackup(inspected, (await database.meta.get('singleton'))!.revision, database);
    const draft = (await database.drafts.toArray()).find((row) => row.kind === 'journal')!.data as { operationId: string; selectedIds: string[] };
    expect(draft.operationId).not.toBe(id);
    expect(draft.selectedIds).toEqual([`${draft.operationId}:1`]);
    expect((await previewDailySelection(draft.operationId, draft.selectedIds, database)).awarded).toBe(50);
    expect((await database.aiOperations.get(draft.operationId))?.recoveryId).toBe(id);
  });
  it('仅迁移当前数据集，保留原始手记并在持久成功后移除旧键', async () => {
    const entries = new Map([[`life-journal:${datasetId}:${chapterId}:2026-10-07`, '尚未提交的原文'], [`life-vision:${datasetId}:${chapterId}`, JSON.stringify({ goalsText: '新愿景', step: 2 })], ['unrelated', '保留']]);
    const storage = { get length() { return entries.size; }, key: (index: number) => [...entries.keys()][index] ?? null, getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key,value); }, removeItem: (key: string) => { entries.delete(key); }, clear: () => entries.clear() };
    await migrateLegacyDrafts(datasetId, database, storage);
    expect((await readDraft('journal', datasetId, `${chapterId}:2026-10-07`, database))?.data).toMatchObject({ text: '尚未提交的原文' });
    expect((await readDraft('vision', datasetId, chapterId, database))?.data).toMatchObject({ goalsText: '新愿景', step: 2 });
    expect(entries).toEqual(new Map([['unrelated', '保留']]));
  });
});
