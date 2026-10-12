// Test-only entry. Never referenced by the deployment config; no real AI binding.
import worker, { LifeState, type Env } from '../../cloudflare/index';
import type { ExecutionContext } from '@cloudflare/workers-types';
export { LifeState };
const environments = new WeakMap<object, Env>();
let calls = 0;
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    let fixture = environments.get(env);
    if (!fixture) {
      fixture = { ...env, AI: { async run(_model, input) {
        calls++;
        const messages = input.messages as { content: string }[];
        const text = messages[1].content;
        if (text.includes('invalid-json')) return { response: 'bad JSON' };
        // Delay proves waitUntil completes after the 202 response and supports polling.
        await new Promise(resolve => setTimeout(resolve, 40));
        return { response: { summary: `中文模拟结果-${calls}`, goals: [{ title: '每周阅读', direction: '学习', importance: 3, reason: '保留阅读的时间。' }] }, usage: { prompt_tokens: 200, completion_tokens: 120 } };
      } } };
      environments.set(env, fixture);
    }
    return worker.fetch(request, fixture, ctx);
  },
};
