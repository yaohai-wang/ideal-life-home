import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { handleAsNodeRequest } from 'cloudflare:node';
import type { DurableObjectNamespace, DurableObjectStub, ExecutionContext } from '@cloudflare/workers-types';
import { createApp } from '../server/app';
import type { AccountStorage, AccountUser, PendingLogin, Session } from '../server/account';
import { uncheckedAiStatus } from '../server/ai-diagnostics';
import { cloudModels, createWorkersAI, IMAGE_NOTICE, type AiBinding } from './ai';
import { LifeState } from './state';
export { LifeState };

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  AI: AiBinding;
  LIFE_STATE: DurableObjectNamespace<LifeState>;
  LIFE_ENV: 'production' | 'preview' | 'local';
  LIFE_PUBLIC_URL: string;
  LIFE_AI_ENABLED: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}
const scope = new AsyncLocalStorage<{ ctx: ExecutionContext; visitor: string; ipHash: string }>();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const servers = new WeakMap<object, number>();
let nextPort = 8100;

function authStore(state: () => DurableObjectStub<LifeState>): AccountStorage {
  return {
    user: async id => await state().authRead(`user:${id}`) as AccountUser | null,
    saveUser: user => state().authWrite(`user:${user.id}`, user, Date.now() + 31 * 86400_000),
    session: async token => await state().authRead(`session:${hash(token)}`) as Session | null,
    saveSession: (token, session) => state().authWrite(`session:${hash(token)}`, session, session.expiresAt),
    deleteSession: token => state().authDelete(`session:${hash(token)}`),
    beginLogin: (token, pending) => state().authWrite(`oauth:${hash(token)}`, pending, pending.expiresAt),
    consumeLogin: async token => await state().authConsume(`oauth:${hash(token)}`) as PendingLogin | null,
    document: () => { throw new Error('Cloudflare deployment uses browser game saves.'); },
    saveDocument: () => { throw new Error('Cloudflare deployment uses browser game saves.'); },
  };
}
function server(env: Env) {
  let handler = servers.get(env);
  if (handler) return handler;
  if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) throw new Error('Google credentials must be configured together.');
  const getState = () => env.LIFE_STATE.get(env.LIFE_STATE.idFromName('coordinator-v1'));
  const enabled = env.LIFE_AI_ENABLED === '1';
  const service = enabled ? createWorkersAI(env.AI, value => getState().recordUsage(value)) : undefined;
  const app = createApp({
    models: cloudModels, service, localOnly: true, jsonLimit: '2mb',
    account: { clientId: env.GOOGLE_CLIENT_ID ?? '', clientSecret: env.GOOGLE_CLIENT_SECRET ?? '', publicUrl: env.LIFE_PUBLIC_URL, directory: '', localOnly: true, store: authStore(getState) },
    capabilities: { text: enabled, room: enabled, image: false, imageNotice: IMAGE_NOTICE },
    fingerprintInput: (kind, body, locale) => {
      const { operationId: _id, ...input } = body as Record<string, unknown>;
      return JSON.stringify({ kind, locale, input });
    },
    readAiStatus: async () => ({ ...uncheckedAiStatus(enabled, cloudModels), imageModels: [], error: IMAGE_NOTICE }),
    defer: work => scope.getStore()!.ctx.waitUntil(work),
    requestOperations: (_request, response) => {
      const context = scope.getStore()!;
      const state = getState();
      const owner = response.locals.account?.user.id ? `user:${response.locals.account.user.id}` : `visitor:${hash(context.visitor)}`;
      return {
        reserve: operation => state.reserve(owner, context.ipHash, operation),
        get: async id => await state.get(owner, id),
        complete: (id, outcome) => state.complete(owner, id, outcome),
        ack: (id, discard) => state.ack(owner, id, discard),
      };
    },
  });
  app.use('/api', (_request, response) => { response.status(404).json({ error: '接口不存在。' }); });
  handler = nextPort++;
  createServer(app).listen(handler);
  servers.set(env, handler);
  return handler;
}
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    try {
      // Reject cross-origin writes before Express/body parsing. Localhost is allowed only in local config.
      const origin = request.headers.get('origin');
      if ((origin && origin !== new URL(env.LIFE_PUBLIC_URL).origin) || request.headers.get('sec-fetch-site') === 'cross-site') return Response.json({ error: '仅允许本站调用。' }, { status: 403, headers });
      if (!['GET', 'HEAD'].includes(request.method) && origin !== new URL(env.LIFE_PUBLIC_URL).origin) return Response.json({ error: '请求来源无效。' }, { status: 403, headers });
      if (url.pathname === '/api/future-homes') return Response.json({ error: IMAGE_NOTICE }, { status: 503, headers });
      if (request.method === 'POST' && /^\/api\/(life|daily|goals|rooms)\//.test(url.pathname)) {
        if (env.LIFE_AI_ENABLED !== '1') return Response.json({ error: 'AI 暂未启用，输入会保留。房间和记账仍可使用。' }, { status: 503, headers });
        if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return Response.json({ error: '请使用 JSON 请求。' }, { status: 415, headers });
      }
      const cookieName = url.protocol === 'https:' ? '__Host-life_ai' : 'life_ai_local';
      const match = (request.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${cookieName}=([A-Za-z0-9_-]{43})(?:;|$)`));
      const visitor = match?.[1] ?? randomBytes(32).toString('base64url');
      // IP comes only from Cloudflare, never X-Forwarded-For. Hashes rotate daily and are not logged.
      const ipHash = hash(`${new Date().toISOString().slice(0, 10)}:${request.headers.get('CF-Connecting-IP') ?? 'local'}`);
      const result = await scope.run({ ctx, visitor, ipHash }, () => handleAsNodeRequest(server(env), request, env, ctx));
      const response = new Response(result.body, result);
      for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      if (!match) response.headers.append('Set-Cookie', `${cookieName}=${visitor}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${url.protocol === 'https:' ? '; Secure' : ''}`);
      return response;
    } catch {
      return Response.json({ error: '服务暂时不可用，请稍后重试。浏览器中的记录仍保留。' }, { status: 503, headers });
    }
  },
};
