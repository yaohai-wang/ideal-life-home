import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const STATE_MS = 10 * 60 * 1000;
export const MAX_ACCOUNT_BYTES = 100 * 1024 * 1024;
const SESSION_COOKIE = 'life_session';
const STATE_COOKIE = 'life_oauth_state';
const token = () => randomBytes(32).toString('base64url');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const equal = (left: string, right: string) => {
  const leftBytes = Buffer.from(left), rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
};
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export interface AccountUser { id: string; email: string; name: string; picture: string }
export interface AccountConfig {
  clientId: string;
  clientSecret: string;
  publicUrl: string;
  directory: string;
  store?: AccountStorage;
  /** Keep game snapshots on the player's device; authentication is optional. */
  localOnly?: boolean;
  /** Dependency injection for deterministic OAuth tests; never controlled by requests. */
  fetch?: typeof globalThis.fetch;
  now?: () => number;
}
export interface Session { userId: string; csrfToken: string; expiresAt: number }
export interface PendingLogin { verifier: string; expiresAt: number }
export interface AccountData { revision: number; snapshot: unknown | null; updatedAt: string | null }
export interface AccountHistoryEntry { revision: number; updatedAt: string; changedTables: string[]; recordCount: number }
export interface AccountDocument extends AccountData { history: AccountHistoryEntry[] }
export type Awaitable<T> = T | Promise<T>;
export interface AccountStorage {
  user(id: string): Awaitable<AccountUser | null>;
  saveUser(user: AccountUser): Awaitable<void>;
  session(rawToken: string): Awaitable<Session | null>;
  saveSession(rawToken: string, session: Session): Awaitable<void>;
  deleteSession(rawToken: string): Awaitable<void>;
  beginLogin(state: string, pending: PendingLogin): Awaitable<void>;
  consumeLogin(state: string): Awaitable<PendingLogin | null>;
  document(userId: string): Awaitable<AccountDocument>;
  saveDocument(userId: string, baseRevision: number, snapshot: unknown, now: number): Awaitable<AccountDocument | null>;
}
export const emptyAccountDocument = (): AccountDocument => ({ revision: 0, snapshot: null, updatedAt: null, history: [] });
export const MAX_ACCOUNT_HISTORY = 1000;

/** Keep the complete current snapshot; bound only the change-summary history. */
export function nextAccountDocument(current: AccountDocument, snapshot: unknown, now: number): AccountDocument {
  const tables = isRecord(snapshot) && isRecord(snapshot.tables) ? snapshot.tables : isRecord(snapshot) ? snapshot : {};
  const previous = isRecord(current.snapshot) && isRecord(current.snapshot.tables) ? current.snapshot.tables : isRecord(current.snapshot) ? current.snapshot : {};
  const changedTables = [...new Set([...Object.keys(tables), ...Object.keys(previous)])]
    .filter((name) => JSON.stringify(tables[name]) !== JSON.stringify(previous[name]));
  const entry: AccountHistoryEntry = {
    revision: current.revision + 1, updatedAt: new Date(now).toISOString(), changedTables,
    recordCount: Object.values(tables).reduce<number>((count, rows) => count + (Array.isArray(rows) ? rows.length : 0), 0),
  };
  return { revision: entry.revision, snapshot, updatedAt: entry.updatedAt, history: [...current.history.slice(-(MAX_ACCOUNT_HISTORY - 1)), entry] };
}

/** Atomic files, one server process, on a persistent filesystem. Session tokens are only stored as hashes. */
export class AccountStore implements AccountStorage {
  constructor(readonly directory: string) { mkdirSync(directory, { recursive: true, mode: 0o700 }); }
  private path(kind: string, id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid account storage key.');
    const directory = join(this.directory, kind);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    return join(directory, `${id}.json`);
  }
  private read<T>(kind: string, id: string): T | null {
    const path = this.path(kind, id);
    if (!existsSync(path)) return null;
    // A corrupt or unreadable document must fail closed, never become a blank account.
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  }
  private write(kind: string, id: string, value: unknown) {
    const path = this.path(kind, id);
    const temporary = `${path}.${randomUUID()}.tmp`;
    let fd: number | undefined;
    try {
      fd = openSync(temporary, 'wx', 0o600);
      writeFileSync(fd, JSON.stringify(value));
      fsyncSync(fd);
      closeSync(fd); fd = undefined;
      renameSync(temporary, path);
      const directoryFd = openSync(join(this.directory, kind), 'r');
      try { fsyncSync(directoryFd); } finally { closeSync(directoryFd); }
    } finally {
      if (fd !== undefined) closeSync(fd);
      rmSync(temporary, { force: true });
    }
  }
  user(id: string) { return this.read<AccountUser>('users', id); }
  saveUser(user: AccountUser) { this.write('users', user.id, user); }
  session(rawToken: string) { return this.read<Session>('sessions', hash(rawToken)); }
  saveSession(rawToken: string, session: Session) { this.write('sessions', hash(rawToken), session); }
  deleteSession(rawToken: string) { rmSync(this.path('sessions', hash(rawToken)), { force: true }); }
  beginLogin(state: string, pending: PendingLogin) { this.write('oauth', hash(state), pending); }
  consumeLogin(state: string) {
    const pending = this.read<PendingLogin>('oauth', hash(state));
    rmSync(this.path('oauth', hash(state)), { force: true });
    return pending;
  }
  document(userId: string): AccountDocument { return this.read<AccountDocument>('data', userId) ?? emptyAccountDocument(); }
  saveDocument(userId: string, baseRevision: number, snapshot: unknown, now: number): AccountDocument | null {
    const current = this.document(userId);
    if (current.revision !== baseRevision) return null;
    const next = nextAccountDocument(current, snapshot, now);
    this.write('data', userId, next);
    return next;
  }
}

/** Local-save mode may authenticate a player without creating server save files. */
class MemoryAccountAuthStore implements AccountStorage {
  private readonly users = new Map<string, AccountUser>();
  private readonly sessions = new Map<string, Session>();
  private readonly pending = new Map<string, PendingLogin>();
  constructor(private readonly now: () => number) {}
  user(id: string): AccountUser | null { const user = this.users.get(id); return user ? { ...user } : null; }
  saveUser(user: AccountUser): void { this.users.set(user.id, { ...user }); }
  session(rawToken: string): Session | null { const session = this.sessions.get(hash(rawToken)); return session ? { ...session } : null; }
  saveSession(rawToken: string, session: Session): void {
    for (const [id, previous] of this.sessions) if (previous.expiresAt <= this.now()) this.sessions.delete(id);
    this.sessions.set(hash(rawToken), { ...session });
  }
  deleteSession(rawToken: string): void { this.sessions.delete(hash(rawToken)); }
  beginLogin(state: string, pending: PendingLogin): void {
    for (const [id, previous] of this.pending) if (previous.expiresAt <= this.now()) this.pending.delete(id);
    this.pending.set(hash(state), { ...pending });
  }
  consumeLogin(state: string): PendingLogin | null {
    const pending = this.pending.get(hash(state));
    this.pending.delete(hash(state));
    return pending ? { ...pending } : null;
  }
  document(): never { throw new Error('Game data is stored only on the player device.'); }
  saveDocument(): never { throw new Error('Game data is stored only on the player device.'); }
}

function cookies(request: express.Request) {
  return Object.fromEntries((request.headers.cookie ?? '').split(';').map((part) => {
    const index = part.indexOf('=');
    return index < 0 ? ['', ''] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }));
}
function publicDocument(document: AccountData): AccountData {
  return { revision: document.revision, snapshot: document.snapshot, updatedAt: document.updatedAt };
}

export function configureAccounts(app: express.Express, config?: AccountConfig) {
  const router = express.Router();
  const configured = Boolean(config?.clientId && config.clientSecret);
  const publicUrl = new URL(config?.publicUrl ?? 'http://127.0.0.1:4173');
  if (publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash || publicUrl.pathname !== '/') throw new Error('LIFE_PUBLIC_URL must be a bare origin.');
  if (publicUrl.protocol !== 'https:' && !(publicUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname))) throw new Error('LIFE_PUBLIC_URL must use HTTPS outside localhost.');
  const publicOrigin = publicUrl.origin;
  const secure = publicUrl.protocol === 'https:';
  const now = config?.now ?? Date.now;
  const localOnly = config?.localOnly === true;
  const store = configured && config ? config.store ?? (localOnly ? new MemoryAccountAuthStore(now) : new AccountStore(config.directory)) : undefined;
  const fetchGoogle = config?.fetch ?? globalThis.fetch;
  const cookieOptions = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' };
  const context = async (request: express.Request) => {
    if (!configured || !store) return null;
    const rawToken = cookies(request)[SESSION_COOKIE];
    if (!rawToken || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) return null;
    const session = await store.session(rawToken);
    if (!session || session.expiresAt <= now()) {
      if (session) await store.deleteSession(rawToken);
      return null;
    }
    const user = await store.user(session.userId);
    return user ? { user, session, rawToken } : null;
  };
  const requireSession: express.RequestHandler = async (request, response, next) => {
    if (!configured) { response.status(503).json({ error: 'Google sign-in is not configured.', code: 'account_not_configured' }); return; }
    const account = await context(request);
    if (!account) { response.status(401).json({ error: 'Please sign in.', code: 'sign_in_required' }); return; }
    response.locals.account = account;
    next();
  };
  const requireCsrf: express.RequestHandler = (request, response, next) => {
    const account = response.locals.account as NonNullable<Awaited<ReturnType<typeof context>>>;
    const csrfToken = request.get('x-csrf-token') ?? '';
    if (request.get('origin') !== publicOrigin || !equal(csrfToken, account.session.csrfToken)) {
      response.status(403).json({ error: 'This request could not be verified.', code: 'csrf_failed' }); return;
    }
    next();
  };
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    response.set('Referrer-Policy', 'no-referrer');
    next();
  });
  // Reject before authentication and body parsing: local mode never reads or
  // accepts an account snapshot, even if an old client still tries to sync.
  if (localOnly) router.use(['/data', '/history'], (_request, response) => {
    response.status(409).json({ error: 'Game data is saved only on this device.', code: 'local_storage_only' });
  });
  router.get('/session', async (request, response) => {
    const account = await context(request);
    response.json({ configured, storage: localOnly ? 'local' : 'cloud', user: account?.user ?? null, ...(account ? { csrfToken: account.session.csrfToken } : {}) });
  });
  router.get('/google', async (_request, response) => {
    if (!configured || !store || !config) { response.status(503).json({ error: 'Google sign-in is not configured.', code: 'account_not_configured' }); return; }
    const state = token();
    const verifier = token();
    await store.beginLogin(state, { verifier, expiresAt: now() + STATE_MS });
    response.cookie(STATE_COOKIE, state, { ...cookieOptions, maxAge: STATE_MS });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config.clientId, redirect_uri: `${publicOrigin}/api/account/google/callback`,
      response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    }).toString();
    response.redirect(url.toString());
  });
  router.get('/google/callback', async (request, response) => {
    if (!configured || !store || !config) { response.redirect('/?authError=not_configured'); return; }
    const state = typeof request.query.state === 'string' ? request.query.state : '';
    const stateCookie = cookies(request)[STATE_COOKIE] ?? '';
    response.clearCookie(STATE_COOKIE, cookieOptions);
    if (!/^[A-Za-z0-9_-]{43}$/.test(state) || !equal(state, stateCookie)) { response.redirect('/?authError=invalid_state'); return; }
    const pending = await store.consumeLogin(state);
    if (!pending || pending.expiresAt <= now()) { response.redirect('/?authError=expired'); return; }
    if (request.query.error) { response.redirect('/?authError=cancelled'); return; }
    const code = typeof request.query.code === 'string' ? request.query.code : '';
    if (!code || code.length > 4096) { response.redirect('/?authError=invalid_response'); return; }
    try {
      const tokenResponse = await fetchGoogle('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: config.clientId, client_secret: config.clientSecret,
          redirect_uri: `${publicOrigin}/api/account/google/callback`, grant_type: 'authorization_code', code_verifier: pending.verifier }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!tokenResponse.ok) throw new Error('Google token exchange failed.');
      const tokens = await tokenResponse.json() as Record<string, unknown>;
      if (typeof tokens.access_token !== 'string' || !tokens.access_token) throw new Error('Missing access token.');
      // Identity is obtained directly from Google's authenticated backchannel, never from browser claims.
      const profileResponse = await fetchGoogle('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15_000),
      });
      if (!profileResponse.ok) throw new Error('Google user information failed.');
      const profile = await profileResponse.json() as Record<string, unknown>;
      if (typeof profile.sub !== 'string' || !profile.sub || profile.sub.length > 255 ||
        typeof profile.email !== 'string' || profile.email.length > 320 || profile.email_verified !== true) throw new Error('Unverified Google identity.');
      const picture = typeof profile.picture === 'string' && /^https:\/\//.test(profile.picture) ? profile.picture.slice(0, 2000) : '';
      const user: AccountUser = { id: hash(`google:${profile.sub}`), email: profile.email,
        name: typeof profile.name === 'string' ? profile.name.slice(0, 200) : profile.email.split('@')[0], picture };
      await store.saveUser(user);
      const existingToken = cookies(request)[SESSION_COOKIE];
      if (existingToken) await store.deleteSession(existingToken);
      const rawToken = token();
      await store.saveSession(rawToken, { userId: user.id, csrfToken: token(), expiresAt: now() + SESSION_MS });
      response.cookie(SESSION_COOKIE, rawToken, { ...cookieOptions, maxAge: SESSION_MS });
      response.redirect('/');
    } catch {
      // Neither authorization codes, provider tokens, nor provider error bodies are returned or logged.
      response.redirect('/?authError=sign_in_failed');
    }
  });
  router.post('/logout', requireSession, requireCsrf, async (_request, response) => {
    await store!.deleteSession(response.locals.account.rawToken);
    response.clearCookie(SESSION_COOKIE, cookieOptions);
    response.json({ ok: true });
  });
  router.get('/data', requireSession, async (_request, response) => {
    response.json(publicDocument(await store!.document(response.locals.account.user.id)));
  });
  router.put('/data', requireSession, requireCsrf, express.json({ limit: MAX_ACCOUNT_BYTES }), async (request, response) => {
    const input = request.body as Record<string, unknown> | undefined;
    if (!input || !Number.isSafeInteger(input.baseRevision) || Number(input.baseRevision) < 0 || !isRecord(input.snapshot)) {
      response.status(400).json({ error: 'A non-negative baseRevision and snapshot object are required.', code: 'invalid_snapshot' }); return;
    }
    const userId = response.locals.account.user.id;
    const next = await store!.saveDocument(userId, Number(input.baseRevision), input.snapshot, now());
    if (!next) {
      const latest = await store!.document(userId);
      response.status(409).json({ error: 'This account was changed in another session. Reload before saving.', code: 'revision_conflict', revision: latest.revision, updatedAt: latest.updatedAt }); return;
    }
    response.json(publicDocument(next));
  });
  router.get('/history', requireSession, async (request, response) => {
    const before = request.query.beforeRevision === undefined ? Number.MAX_SAFE_INTEGER : Number(request.query.beforeRevision);
    if (!Number.isSafeInteger(before) || before < 1) { response.status(400).json({ error: 'Invalid history cursor.', code: 'invalid_cursor' }); return; }
    const history = (await store!.document(response.locals.account.user.id)).history.filter((entry) => entry.revision < before);
    const entries = history.slice(-100).reverse();
    response.json({ entries, nextBefore: history.length > 100 ? entries.at(-1)!.revision : null });
  });
  router.use((cause: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const status = isRecord(cause) && cause.type === 'entity.too.large' ? 413 : isRecord(cause) && cause.type === 'entity.parse.failed' ? 400 : 500;
    response.status(status).json({ error: status === 413 ? 'Account snapshot exceeds the 100 MiB limit.' : status === 400 ? 'Invalid JSON.' : 'Account storage is temporarily unavailable.', code: status === 413 ? 'snapshot_too_large' : 'account_storage_error' });
  });
  app.use('/api/account', router);
  return {
    configured, publicOrigin,
    /** The caller must apply this before every account-scoped AI endpoint. */
    protect: async (request: express.Request, response: express.Response, next: express.NextFunction) => {
      if (!configured) { next(); return; }
      response.set('Cache-Control', 'no-store');
      await requireSession(request, response, (error?: unknown) => {
        if (error) { next(error); return; }
        if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) next();
        else requireCsrf(request, response, next);
      });
    },
    userId: (response: express.Response): string | undefined => response.locals.account?.user.id,
  };
}
