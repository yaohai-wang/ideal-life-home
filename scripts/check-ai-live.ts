/** Explicitly paid, synthetic-only text integration check. Never imported by tests. */
import { parse } from 'dotenv';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Server } from 'node:http';
import OpenAI from 'openai';
import { createApp } from '../server/app';
import { createAIService, modelRouting } from '../server/ai';
import { safeAiFailure } from '../server/ai-errors';
import { validateDailyActions, validateLifePlan, type LifePlan } from '../src/domain/life-schemas';

if (!process.argv.includes('--run')) {
  console.log('Not run. Explicit opt-in: pnpm exec tsx scripts/check-ai-live.ts --run (up to two paid Luna requests using synthetic data).');
  process.exit(0);
}

type StepReport = {
  endpoint: string; model: string; submittedHttp: number; pollHttp: number[];
  status: string; elapsedMs: number; schemaValid?: boolean; error?: string; result?: unknown;
};
type Report = {
  startedAt: string; syntheticOnly: true; model: string; ok: boolean;
  providerRequests: number; providerHttp: number[]; steps: StepReport[];
  semanticChecks?: Record<string, boolean>; error?: string; finishedAt?: string;
};
const report: Report = { startedAt: new Date().toISOString(), syntheticOnly: true, model: 'gpt-6-luna', ok: false, providerRequests: 0, providerHttp: [], steps: [] };
const output = resolve('artifacts/ai-text-live-check.json');
let server: Server | undefined;
let directory: string | undefined;

try {
  // Read only for the API credential; do not load account settings or print environment contents.
  const key = parse(readFileSync(resolve('.env.local')))['OPENAI_API_KEY']?.trim();
  if (!key) throw new Error('Live-check API key unavailable.');
  const models = modelRouting({});
  if (models.goal !== 'gpt-6-luna') throw new Error('Live check only permits the fixed Luna text model.');
  const client = new OpenAI({
    apiKey: key, maxRetries: 0, timeout: 180_000,
    fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (url.origin !== 'https://api.openai.com' || url.pathname !== '/v1/responses' || init?.method !== 'POST' || body?.model !== 'gpt-6-luna' || report.providerRequests >= 2) throw new Error('Live-check request guard rejected an unexpected API call.');
      report.providerRequests++;
      const response = await fetch(input, init);
      report.providerHttp.push(response.status);
      return response;
    },
  });
  directory = mkdtempSync(join(tmpdir(), 'ideal-life-text-live-'));
  server = createApp({ models, service: createAIService(client, models), operationDirectory: directory }).listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => { server!.once('listening', resolve); server!.once('error', reject); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Live-check server unavailable.');
  const base = `http://127.0.0.1:${address.port}`;
  async function operation(endpoint: string, input: Record<string, unknown>) {
    const started = performance.now(), id = crypto.randomUUID();
    const submit = await fetch(`${base}${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-life-locale': 'zh' }, body: JSON.stringify({ operationId: id, ...input }), signal: AbortSignal.timeout(15_000) });
    const step: StepReport = { endpoint, model: models.goal, submittedHttp: submit.status, pollHttp: [], status: 'unknown', elapsedMs: 0 };
    report.steps.push(step);
    let result = await submit.json();
    if (!submit.ok) { step.status = 'rejected'; step.error = typeof result.error === 'string' ? result.error : 'Request rejected.'; return step; }
    while (result.status === 'running' && performance.now() - started < 185_000) {
      await new Promise(resolve => setTimeout(resolve, 750));
      const poll = await fetch(`${base}/api/operations/${id}`, { signal: AbortSignal.timeout(15_000) });
      step.pollHttp.push(poll.status);
      if (!poll.ok) throw new Error('Live-check operation polling failed.');
      result = await poll.json();
    }
    step.elapsedMs = Math.round(performance.now() - started);
    step.status = typeof result.status === 'string' ? result.status : 'unknown';
    if (typeof result.error === 'string') step.error = result.error;
    if (step.status === 'completed') step.result = result.result;
    return step;
  }

  const vision = await operation('/api/life/plan', { goalsText: '一年内每周阅读两次，学会三道家常菜', idealLife: '', horizonYears: 1 });
  if (vision.status === 'completed') {
    const plan: LifePlan = validateLifePlan(vision.result);
    vision.schemaValid = true;
    const goals = plan.goals.map(goal => ({ id: crypto.randomUUID(), title: goal.title, direction: goal.direction, importance: goal.importance }));
    const daily = await operation('/api/daily/evaluate', { text: '今天读书30分钟，做了一道家常菜，也吃了午饭。', day: '2026-10-11', profile: { idealSummary: plan.summary }, goals, previousActions: [] });
    if (daily.status === 'completed') {
      const actions = validateDailyActions({ actions: daily.result }, goals);
      daily.schemaValid = true;
      const reading = goals.find(goal => /阅读|读书/.test(goal.title));
      const cooking = goals.find(goal => /菜|烹饪|做饭/.test(goal.title));
      report.semanticChecks = {
        readingLinked: Boolean(reading && actions.some(action => action.category === 'goal' && action.goalId === reading.id)),
        cookingLinked: Boolean(cooking && actions.some(action => action.category === 'goal' && action.goalId === cooking.id)),
        lunchIsBasicMeal: actions.some(action => action.category === 'meal' && action.goalId === null && action.importance === 1),
        allGoalLinksValid: actions.every(action => action.goalId === null || goals.some(goal => goal.id === action.goalId)),
      };
      report.ok = Object.values(report.semanticChecks).every(Boolean);
      // Replace synthetic UUIDs with their synthetic goal titles for an easily reviewed report.
      daily.result = actions.map(({ goalId, ...action }) => ({ ...action, goal: goals.find(goal => goal.id === goalId)?.title ?? null }));
    }
  }
} catch (cause) {
  report.error = safeAiFailure(cause);
} finally {
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  if (directory) rmSync(directory, { recursive: true, force: true });
  report.finishedAt = new Date().toISOString();
  mkdirSync(resolve('artifacts'), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
}
console.log(JSON.stringify({ ...report, report: output }, null, 2));
if (!report.ok) process.exitCode = 1;
