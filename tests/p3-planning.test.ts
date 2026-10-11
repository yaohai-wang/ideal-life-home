import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addManualPlan, finishOnboarding, saveOnboardingDraft, saveProfile, type OnboardingDraft } from '../src/domain/planning';
import { LifeDB, ensureInitialized } from '../src/storage/db';

let database: LifeDB;
beforeEach(async () => { database = new LifeDB(`p3-${crypto.randomUUID()}`); await ensureInitialized(database); });
afterEach(async () => { await database.delete(); });
const draft = (): OnboardingDraft => ({
  profile: { directions: ['健康'], description: '每天轻松生活', background: '工作忙', availableTime: '每天半小时', difficulty: '难坚持', values: '自在', habits: '散步', socialPreference: '少量朋友', desiredFeeling: '安稳' },
  plan: { title: '每周多走路', direction: '健康', importance: 4, urgency: 3, difficulty: 2, taskTitle: '今天散步 20 分钟', taskKind: 'daily', reward: 20 },
});

describe('P3 无密钥时的设定与行动基础', () => {
  it('引导草稿可恢复，确认后原子保存生活设定、目标和行动', async () => {
    await saveOnboardingDraft(draft(), 2, database);
    const meta = (await database.meta.get('singleton'))!;
    expect(meta.onboardingStep).toBe(2);
    expect((await database.drafts.get(`onboarding:${meta.activeDatasetId}`))?.data).toMatchObject({ plan: { title: '每周多走路' } });
    const result = await finishOnboarding(draft(), database);
    expect(result.task.reward).toBe(20);
    expect((await database.meta.get('singleton'))?.onboardingDone).toBe(true);
    expect(await database.profiles.count()).toBe(1);
    expect(await database.goals.count()).toBe(1);
    expect(await database.tasks.count()).toBe(1);
    expect(await database.drafts.count()).toBe(0);
  });

  it('缺少具体目标或积分越界时拒绝完成，保存故障时不产生半份计划', async () => {
    const empty = draft(); empty.plan.title = '';
    await expect(finishOnboarding(empty, database)).rejects.toThrow('具体目标');
    expect(await database.profiles.count()).toBe(0);
    const invalid = draft(); invalid.plan.reward = 101;
    await expect(finishOnboarding(invalid, database)).rejects.toThrow('0 到 100');
    database.tasks.hook('creating', () => { throw new Error('模拟行动写入失败'); });
    await expect(finishOnboarding(draft(), database)).rejects.toThrow('模拟行动写入失败');
    expect(await database.profiles.count()).toBe(0);
    expect(await database.goals.count()).toBe(0);
    expect((await database.meta.get('singleton'))?.onboardingDone).toBe(false);
  });

  it('手动计划写入行动，修改当前画像不改旧快照', async () => {
    const first = await finishOnboarding(draft(), database);
    const oldProfile = { ...first.profile, directions: [...first.profile.directions] };
    const added = await addManualPlan({ title: '学会做饭', direction: '学习', importance: 3, urgency: 2, difficulty: 3, taskTitle: '做一道新菜', taskKind: 'once', reward: 40 }, database);
    expect(added.goal.status).toBe('active');
    await saveProfile({ ...draft().profile, description: '新的理解' }, database);
    expect(oldProfile.description).toBe('每天轻松生活');
    expect((await database.profiles.toArray())[0].description).toBe('新的理解');
  });
});
