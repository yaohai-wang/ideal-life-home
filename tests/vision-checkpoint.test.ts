import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LifeDB, ensureInitialized } from '../src/storage/db';
import { readDraft, saveDraft } from '../src/domain/drafts';
import { beginAiOperation, updateAiOperation } from '../src/domain/ai-operations';
import { saveLifePlan } from '../src/domain/life-journal';
import { newVisionDraft, restoreVisionDraft, type VisionDraft } from '../src/features/vision/vision-draft';
import { acknowledgeVisionCheckpoint, recoverVisionCheckpoint, stageVisionCheckpoint, visionCheckpointKey } from '../src/features/vision/vision-checkpoint';

let database: LifeDB, datasetId: string, chapterId: string, operationId: string, storage: Storage;
const plan = { summary: '原本的 AI 摘要', goals: [{ title: '原目标', direction: '创作', importance: 3, reason: '来自自己的选择。' }, { title: '另一目标', direction: '健康', importance: 2, reason: '照顾自己的生活。' }] };
const edit = (draft: VisionDraft, changes: Partial<VisionDraft>): VisionDraft => ({ ...draft, ...changes, revision: draft.revision + 1, editToken: crypto.randomUUID(), writeToken: crypto.randomUUID() });
const persist = (draft: VisionDraft) => saveDraft({ kind: 'vision', datasetId, chapterId, scopeId: chapterId, data: draft }, database);
function fresh(): VisionDraft { return { ...newVisionDraft(), writeToken: crypto.randomUUID(), goalsText: '把生活过成喜欢的样子', step: 3, operationId, plan: structuredClone(plan), goalIds: [null, null], selected: [true, true] }; }

beforeEach(async () => {
  database = new LifeDB(`vision-checkpoint-${crypto.randomUUID()}`);
  const meta = await ensureInitialized(database); datasetId = meta.activeDatasetId; chapterId = meta.currentChapterId;
  const values = new Map<string, string>();
  storage = { get length() { return values.size; }, key: index => [...values.keys()][index] ?? null, getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: key => { values.delete(key); }, clear: () => values.clear() };
  operationId = crypto.randomUUID();
  await beginAiOperation({ id: operationId, kind: 'life', inputSnapshot: { goalsText: '自己的生活', idealLife: '', horizonYears: 1, expectedProfileUpdatedAt: null } }, database);
  await updateAiOperation(operationId, 'received', { result: plan }, database);
});
afterEach(async () => { vi.restoreAllMocks(); await database.delete(); });

describe('愿景输入的刷新保护', () => {
  it('数据库写入前刷新仍恢复空摘要，恢复不提交正式愿景', async () => {
    const draft = fresh(), base = await persist(draft);
    stageVisionCheckpoint(datasetId, chapterId, edit(draft, { plan: { ...draft.plan!, summary: '' } }), base, storage);
    database.close(); await database.open();
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('recovered');
    const saved = await readDraft<VisionDraft>('vision', datasetId, chapterId, database);
    const restored = restoreVisionDraft(saved!.data)!;
    expect(restored.plan?.summary).toBe(''); expect(restored.step).toBe(3);
    expect((await database.aiOperations.get(operationId))?.result).toEqual(plan);
    await expect(saveLifePlan(operationId, database, { plan: restored.plan! })).rejects.toThrow();
    expect(await database.profiles.count()).toBe(0); expect(await database.goals.count()).toBe(0);
    expect(storage.getItem(visionCheckpointKey(datasetId, chapterId))).toBeNull();
  });

  it('清空一个目标、继续编辑另一个目标后即时刷新，保留两项最新输入', async () => {
    const draft = { ...fresh(), step: 4 as const }, base = await persist(draft);
    const empty = edit(draft, { plan: { ...draft.plan!, goals: draft.plan!.goals.map((goal, index) => index ? goal : { ...goal, title: '' }) } });
    const olderCheckpoint = stageVisionCheckpoint(datasetId, chapterId, empty, base, storage);
    const latest = edit(empty, { plan: { ...empty.plan!, goals: empty.plan!.goals.map((goal, index) => index ? { ...goal, title: '旁边的编辑也要保留' } : goal) } });
    stageVisionCheckpoint(datasetId, chapterId, latest, base, storage);
    acknowledgeVisionCheckpoint(datasetId, chapterId, olderCheckpoint, await persist(empty), storage);
    expect(storage.getItem(visionCheckpointKey(datasetId, chapterId))).not.toBeNull();
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('recovered');
    const restored = restoreVisionDraft((await readDraft<VisionDraft>('vision', datasetId, chapterId, database))!.data)!;
    expect(restored.plan?.goals.map(goal => goal.title)).toEqual(['', '旁边的编辑也要保留']); expect(restored.step).toBe(4);
    expect(await database.profiles.count()).toBe(0);
  });

  it('同一内容版本但不同编辑token的新草稿优先，旧缓冲不覆盖另一窗口', async () => {
    const draft = fresh(), base = await persist(draft);
    const pending = edit(draft, { plan: { ...draft.plan!, summary: '' } });
    stageVisionCheckpoint(datasetId, chapterId, pending, base, storage);
    const other = edit(draft, { plan: { ...draft.plan!, summary: '另一个窗口刚刚写下的文字' } });
    const otherSaved = await persist(other);
    expect(pending.revision).toBe(other.revision); expect(pending.editToken).not.toBe(other.editToken);
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('conflict');
    expect(await readDraft('vision', datasetId, chapterId, database)).toEqual(otherSaved);
    expect(storage.getItem(visionCheckpointKey(datasetId, chapterId))).not.toBeNull();
  });

  it('内容revision和editToken相同的新AI预览也不能误认为当前标签页的祖先写入', async () => {
    const draft = fresh(), base = await persist(draft);
    const pending = { ...draft, step: 4 as const, writeToken: crypto.randomUUID() };
    stageVisionCheckpoint(datasetId, chapterId, pending, base, storage);
    const other = { ...draft, writeToken: crypto.randomUUID(), plan: { ...draft.plan!, summary: '另一窗口安装了新的预览' } };
    const otherSaved = await persist(other);
    expect(other.revision).toBe(pending.revision); expect(other.editToken).toBe(pending.editToken);
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('conflict');
    expect(await readDraft('vision', datasetId, chapterId, database)).toEqual(otherSaved);
  });

  it('没有独立writeToken的旧缓冲仅接受原DB版本，不猜测后续写入来自自身', async () => {
    const draft = { ...fresh(), writeToken: undefined }, base = await persist(draft);
    stageVisionCheckpoint(datasetId, chapterId, { ...draft, step: 4 }, base, storage);
    const otherSaved = await persist({ ...draft, plan: { ...draft.plan!, summary: '旧格式也要保护新预览' } });
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('conflict');
    expect(await readDraft('vision', datasetId, chapterId, database)).toEqual(otherSaved);
  });

  it('另一窗口已经确认并清理草稿后，旧缓冲不能复活', async () => {
    const draft = fresh(), base = await persist(draft);
    stageVisionCheckpoint(datasetId, chapterId, edit(draft, { plan: { ...draft.plan!, summary: '' } }), base, storage);
    await saveLifePlan(operationId, database);
    await database.drafts.delete(base.id);
    const confirmed = await database.profiles.toArray();
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('obsolete');
    expect(await database.drafts.count()).toBe(0); expect(await database.profiles.toArray()).toEqual(confirmed);
    expect(storage.getItem(visionCheckpointKey(datasetId, chapterId))).toBeNull();
  });

  it('没有operationId的旧输入也不能覆盖另一窗口新确认的愿景', async () => {
    const draft = { ...fresh(), operationId: undefined, plan: undefined, step: 1 as const };
    stageVisionCheckpoint(datasetId, chapterId, draft, undefined, storage);
    await saveLifePlan(operationId, database);
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('obsolete');
    expect(await database.drafts.count()).toBe(0);
    expect((await database.profiles.toArray())[0].idealSummary).toBe(plan.summary);
  });

  it.each(['dataset', 'chapter'] as const)('切换%s后不把缓冲迁入新的活动范围', async scope => {
    stageVisionCheckpoint(datasetId, chapterId, fresh(), undefined, storage);
    await database.meta.update('singleton', scope === 'dataset' ? { activeDatasetId: 'restored-dataset' } : { currentChapterId: 'next-chapter' });
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('obsolete');
    expect(await database.drafts.count()).toBe(0);
  });

  it('显式清理过的草稿不会因为旧缓冲再次出现，写失败时则保留刷新保护', async () => {
    const draft = fresh(), base = await persist(draft);
    stageVisionCheckpoint(datasetId, chapterId, edit(draft, { plan: { ...draft.plan!, summary: '' } }), base, storage);
    const put = vi.spyOn(database.drafts, 'put').mockRejectedValueOnce(new Error('存储空间不足'));
    await expect(recoverVisionCheckpoint(datasetId, chapterId, database, storage)).rejects.toThrow('存储空间不足');
    expect(storage.getItem(visionCheckpointKey(datasetId, chapterId))).not.toBeNull(); expect(await readDraft('vision', datasetId, chapterId, database)).toEqual(base);
    put.mockRestore(); await database.drafts.delete(base.id);
    expect(await recoverVisionCheckpoint(datasetId, chapterId, database, storage)).toBe('obsolete');
    expect(await database.drafts.count()).toBe(0);
  });
});
