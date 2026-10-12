import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createApp } from '../server/app';
import { AccountStore, type AccountConfig } from '../server/account';
import { modelRouting, type AiService } from '../server/ai';

const ORIGIN = 'http://127.0.0.1:4173';
const directories: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true }));
  vi.restoreAllMocks();
});
const directory = () => { const value = mkdtempSync(join(tmpdir(), 'life-account-test-')); directories.push(value); return value; };
const snapshot = (title: string) => ({ format: 'ideal-life-account', version: 1, tables: { goals: [{ id: 'goal-1', title }], settings: [] } });
const mockGoogle = (sub = 'google-user-a', verified = true): typeof fetch => async (input, init) => {
  if (String(input) === 'https://oauth2.googleapis.com/token') {
    const form = init!.body as URLSearchParams;
    expect(form.get('client_secret')).toBe('test-client-secret');
    expect(form.get('code_verifier')).toMatch(/^[\w-]{43}$/);
    expect(form.get('redirect_uri')).toBe(`${ORIGIN}/api/account/google/callback`);
    return Response.json({ access_token: 'private-google-access-token' });
  }
  expect(String(input)).toBe('https://openidconnect.googleapis.com/v1/userinfo');
  expect((init!.headers as Record<string, string>).authorization).toBe('Bearer private-google-access-token');
  return Response.json({ sub, email: `${sub}@example.com`, email_verified: verified, name: `Name ${sub}`, picture: 'https://example.com/avatar.png' });
};
const config = (root = directory(), fetchGoogle = mockGoogle()): AccountConfig => ({ clientId: 'test-client-id', clientSecret: 'test-client-secret', publicUrl: ORIGIN, directory: join(root, 'accounts'), fetch: fetchGoogle });
async function start(account?: AccountConfig, extra: { service?: AiService; operationDirectory?: string } = {}) {
  const server = createApp({ models: modelRouting({}), account, ...extra }).listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server unavailable.');
  const base = `http://127.0.0.1:${address.port}`;
  return { base, request: (path: string, init?: RequestInit) => fetch(`${base}${path}`, { redirect: 'manual', ...init }) };
}
async function login(client: Awaited<ReturnType<typeof start>>) {
  const begin = await client.request('/api/account/google');
  expect(begin.status).toBe(302);
  const googleUrl = new URL(begin.headers.get('location')!);
  const cookie = begin.headers.get('set-cookie')!.split(';')[0];
  const callback = await client.request(`/api/account/google/callback?state=${googleUrl.searchParams.get('state')}&code=valid-code`, { headers: { cookie } });
  expect(callback.status).toBe(302);
  expect(callback.headers.get('location')).toBe('/');
  const sessionCookie = callback.headers.getSetCookie().find((value) => value.startsWith('life_session='))!.split(';')[0];
  const session = await (await client.request('/api/account/session', { headers: { cookie: sessionCookie } })).json();
  const headers = { cookie: sessionCookie, origin: ORIGIN, 'content-type': 'application/json', 'x-csrf-token': session.csrfToken };
  return { session, headers, cookie: sessionCookie };
}

describe('Google account authentication and durable data', () => {
  it('reports unconfigured sign-in without inventing an account', async () => {
    const client = await start();
    expect(await (await client.request('/api/account/session')).json()).toEqual({ configured: false, storage: 'cloud', user: null });
    expect((await client.request('/api/account/google')).status).toBe(503);
    expect((await client.request('/api/account/data')).status).toBe(503);
  });

  it('binds OAuth to a one-use state cookie, uses PKCE, and keeps credentials off the browser', async () => {
    const account = config();
    const client = await start(account);
    const begin = await client.request('/api/account/google');
    const url = new URL(begin.headers.get('location')!);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.toString()).not.toContain('test-client-secret');
    expect(begin.headers.get('set-cookie')).toContain('HttpOnly');
    expect(begin.headers.get('set-cookie')).toContain('SameSite=Lax');
    const cookie = begin.headers.get('set-cookie')!.split(';')[0];
    const callbackPath = `/api/account/google/callback?state=${url.searchParams.get('state')}&code=valid-code`;
    expect((await client.request(callbackPath)).headers.get('location')).toBe('/?authError=invalid_state');
    const callback = await client.request(callbackPath, { headers: { cookie } });
    expect(callback.headers.get('location')).toBe('/');
    expect((await client.request(callbackPath, { headers: { cookie } })).headers.get('location')).toBe('/?authError=expired');
    const rawToken = callback.headers.getSetCookie().find((value) => value.startsWith('life_session='))!.split(';')[0].split('=')[1];
    const sessionFiles = readdirSync(join(account.directory, 'sessions'));
    expect(sessionFiles).toEqual([`${createHash('sha256').update(rawToken).digest('hex')}.json`]);
    const stored = readFileSync(join(account.directory, 'sessions', sessionFiles[0]), 'utf8');
    expect(stored).not.toContain(rawToken);
    expect(stored).not.toContain('private-google-access-token');
    const profile = await (await client.request('/api/account/session', { headers: { cookie: `life_session=${rawToken}` } })).json();
    expect(profile).toMatchObject({ configured: true, user: { email: 'google-user-a@example.com' } });
    expect(profile.csrfToken).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify(profile)).not.toContain('test-client-secret');
  });

  it('does not create sessions from expired state or unverified Google identities', async () => {
    let now = Date.now();
    const client = await start({ ...config(), now: () => now });
    const begin = await client.request('/api/account/google');
    const state = new URL(begin.headers.get('location')!).searchParams.get('state');
    now += 11 * 60 * 1000;
    const expired = await client.request(`/api/account/google/callback?state=${state}&code=valid`, { headers: { cookie: begin.headers.get('set-cookie')!.split(';')[0] } });
    expect(expired.headers.get('location')).toBe('/?authError=expired');
    const unverified = await start(config(directory(), mockGoogle('unverified', false)));
    const begin2 = await unverified.request('/api/account/google');
    const state2 = new URL(begin2.headers.get('location')!).searchParams.get('state');
    const failed = await unverified.request(`/api/account/google/callback?state=${state2}&code=valid`, { headers: { cookie: begin2.headers.get('set-cookie')!.split(';')[0] } });
    expect(failed.headers.get('location')).toBe('/?authError=sign_in_failed');
    expect(failed.headers.getSetCookie().some((value) => value.startsWith('life_session='))).toBe(false);
  });

  it('isolates two accounts, rejects stale writes, records history, and survives a restart', async () => {
    const root = directory();
    let identity = 'alice';
    const fetchGoogle: typeof fetch = (...args) => mockGoogle(identity)(...args);
    const account = config(root, fetchGoogle);
    const client = await start(account);
    const alice = await login(client);
    identity = 'bob';
    const bob = await login(client);
    expect((await client.request('/api/account/data')).status).toBe(401);
    const save = (auth: typeof alice, baseRevision: number, title: string) => client.request('/api/account/data', { method: 'PUT', headers: auth.headers, body: JSON.stringify({ baseRevision, snapshot: snapshot(title), userId: bob.session.user.id }) });
    expect(await (await save(alice, 0, 'Alice only')).json()).toMatchObject({ revision: 1, snapshot: snapshot('Alice only') });
    expect(await (await client.request('/api/account/data', { headers: bob.headers })).json()).toEqual({ revision: 0, snapshot: null, updatedAt: null });
    expect((await save(alice, 0, 'stale')).status).toBe(409);
    expect((await save(bob, 0, 'Bob only')).status).toBe(200);
    expect((await save(alice, 1, 'Alice updated')).status).toBe(200);
    const history = await (await client.request('/api/account/history', { headers: alice.headers })).json();
    expect(history.entries.map((entry: { revision: number }) => entry.revision)).toEqual([2, 1]);
    expect(history.entries[0]).toMatchObject({ changedTables: ['goals'], recordCount: 1 });
    const restarted = await start(account);
    expect(await (await restarted.request('/api/account/data', { headers: alice.headers })).json()).toMatchObject({ revision: 2, snapshot: snapshot('Alice updated') });
    expect(await (await restarted.request('/api/account/data', { headers: bob.headers })).json()).toMatchObject({ revision: 1, snapshot: snapshot('Bob only') });
    const resumed = await (await restarted.request('/api/account/session', { headers: alice.headers })).json();
    expect(resumed.csrfToken).toBe(alice.session.csrfToken);
  });

  it('requires the session CSRF token and exact origin, and invalidates logout cookies', async () => {
    const client = await start(config());
    const auth = await login(client);
    const body = JSON.stringify({ baseRevision: 0, snapshot: snapshot('private') });
    for (const headers of [
      { cookie: auth.cookie, 'content-type': 'application/json', origin: ORIGIN },
      { ...auth.headers, origin: 'https://attacker.example' },
      { ...auth.headers, origin: 'http://localhost:4173' },
      { ...auth.headers, 'x-csrf-token': 'wrong' },
    ]) expect((await client.request('/api/account/data', { method: 'PUT', headers, body })).status).toBe(403);
    expect((await client.request('/api/account/data', { method: 'PUT', headers: auth.headers, body })).status).toBe(200);
    expect((await client.request('/api/account/logout', { method: 'POST', headers: { cookie: auth.cookie } })).status).toBe(403);
    expect((await client.request('/api/account/logout', { method: 'POST', headers: auth.headers })).status).toBe(200);
    expect((await client.request('/api/account/data', { headers: auth.headers })).status).toBe(401);
    expect(await (await client.request('/api/account/session', { headers: auth.headers })).json()).toEqual({ configured: true, storage: 'cloud', user: null });
  });

  it('requires authentication and scopes AI operation results and acknowledgements by account', async () => {
    const root = directory();
    let identity = 'alice';
    let calls = 0;
    const service: AiService = { analyzeGoals: async () => { calls++; return []; }, analyzeRoom: async () => ({ summary: '', lifestyleSignals: [] }), generateFuture: async () => ({ base64: '', mimeType: 'image/png', responseId: '' }) };
    const client = await start(config(root, (...args) => mockGoogle(identity)(...args)), { service, operationDirectory: join(root, 'operations') });
    const alice = await login(client);
    identity = 'bob';
    const bob = await login(client);
    const operationId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const goal = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', title: 'Private', direction: 'Health', importance: 3, urgency: 3, difficulty: 3 };
    const body = JSON.stringify({ operationId, profile: null, goals: [goal] });
    expect((await client.request('/api/goals/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status).toBe(401);
    expect((await client.request('/api/goals/analyze', { method: 'POST', headers: { cookie: alice.cookie, 'content-type': 'application/json' }, body })).status).toBe(403);
    expect((await client.request('/api/goals/analyze', { method: 'POST', headers: alice.headers, body })).status).toBe(202);
    expect((await client.request(`/api/operations/${operationId}`, { headers: alice.headers })).status).toBe(200);
    expect((await client.request(`/api/operations/${operationId}`, { headers: bob.headers })).status).toBe(404);
    expect((await client.request(`/api/operations/${operationId}/ack`, { method: 'POST', headers: bob.headers, body: '{}' })).status).toBe(404);
    expect((await client.request('/api/goals/analyze', { method: 'POST', headers: bob.headers, body })).status).toBe(202);
    expect(calls).toBe(2);
  });

  it('allows only one writer from the same base revision and rejects malformed snapshots', async () => {
    const client = await start(config());
    const auth = await login(client);
    const write = (value: unknown) => client.request('/api/account/data', { method: 'PUT', headers: auth.headers, body: JSON.stringify(value) });
    for (const value of [{ baseRevision: -1, snapshot: snapshot('bad') }, { baseRevision: 0, snapshot: null }, { baseRevision: 0.5, snapshot: {} }]) {
      expect((await write(value)).status).toBe(400);
    }
    const results = await Promise.all(['First', 'Second'].map((title) => write({ baseRevision: 0, snapshot: snapshot(title) })));
    expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
    const document = await (await client.request('/api/account/data', { headers: auth.headers })).json();
    expect(document.revision).toBe(1);
    expect((await (await client.request('/api/account/history', { headers: auth.headers })).json()).entries).toHaveLength(1);
  });

  it('expires sessions server-side and never treats a corrupt stored account as empty', async () => {
    let now = Date.now();
    const account = { ...config(), now: () => now };
    const client = await start(account);
    const auth = await login(client);
    const saved = await client.request('/api/account/data', { method: 'PUT', headers: auth.headers, body: JSON.stringify({ baseRevision: 0, snapshot: snapshot('Keep me') }) });
    expect(saved.status).toBe(200);
    const path = join(account.directory, 'data', `${auth.session.user.id}.json`);
    writeFileSync(path, '{corrupt-private-record');
    const failedRead = await client.request('/api/account/data', { headers: auth.headers });
    expect(failedRead.status).toBe(500);
    expect(await failedRead.text()).not.toContain('corrupt-private-record');
    const failedWrite = await client.request('/api/account/data', { method: 'PUT', headers: auth.headers, body: JSON.stringify({ baseRevision: 0, snapshot: snapshot('Overwrite') }) });
    expect(failedWrite.status).toBe(500);
    expect(readFileSync(path, 'utf8')).toBe('{corrupt-private-record');
    now += 31 * 24 * 60 * 60 * 1000;
    expect((await client.request('/api/account/data', { headers: auth.headers })).status).toBe(401);
    expect((await (await client.request('/api/account/session', { headers: auth.headers })).json()).user).toBe(null);
  });

  it('marks production cookies Secure and rejects insecure public deployment origins', async () => {
    expect(() => createApp({ models: modelRouting({}), account: { ...config(), publicUrl: 'http://example.com' } })).toThrow('HTTPS');
    const client = await start({ ...config(), publicUrl: 'https://life.example.com' });
    expect((await client.request('/api/account/google')).headers.get('set-cookie')).toContain('Secure');
  });
});

describe('player-device storage mode', () => {
  it('reports local storage without Google sign-in and rejects snapshot requests before parsing their bodies', async () => {
    const account = { ...config(), clientId: '', clientSecret: '', localOnly: true };
    const client = await start(account);
    expect(await (await client.request('/api/account/session')).json()).toEqual({ configured: false, storage: 'local', user: null });
    for (const path of ['/api/account/data', '/api/account/history']) {
      const response = await client.request(path);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'local_storage_only' });
    }
    const upload = await client.request('/api/account/data', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{unparsed-private-snapshot',
    });
    expect(upload.status).toBe(409);
    expect(await upload.json()).toMatchObject({ code: 'local_storage_only' });
    expect(existsSync(account.directory)).toBe(false);
  });

  it('allows optional Google authentication using memory while never creating game save files', async () => {
    const account = { ...config(), localOnly: true };
    const client = await start(account);
    const auth = await login(client);
    expect(auth.session).toMatchObject({ configured: true, storage: 'local', user: { email: 'google-user-a@example.com' } });
    for (const path of ['/api/account/data', '/api/account/history']) {
      const response = await client.request(path, { headers: auth.headers });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'local_storage_only' });
    }
    const save = await client.request('/api/account/data', { method: 'PUT', headers: auth.headers,
      body: JSON.stringify({ baseRevision: 0, snapshot: snapshot('Must remain on the player device') }),
    });
    expect(save.status).toBe(409);
    expect(await save.json()).toMatchObject({ code: 'local_storage_only' });
    expect(existsSync(account.directory)).toBe(false);
    expect((await client.request('/api/account/logout', { method: 'POST', headers: auth.headers })).status).toBe(200);
    expect(await (await client.request('/api/account/session', { headers: auth.headers })).json()).toEqual({ configured: true, storage: 'local', user: null });
    expect(existsSync(account.directory)).toBe(false);
  });

  it('never accesses a provided cloud document store when an older client attempts to sync', async () => {
    const account = { ...config(), localOnly: true };
    const store = new AccountStore(account.directory);
    const read = vi.spyOn(store, 'document'), save = vi.spyOn(store, 'saveDocument');
    const client = await start({ ...account, store });
    const auth = await login(client);
    const session = vi.spyOn(store, 'session');
    await client.request('/api/account/data', { headers: auth.headers });
    await client.request('/api/account/history', { headers: auth.headers });
    await client.request('/api/account/data', { method: 'PUT', headers: auth.headers,
      body: JSON.stringify({ baseRevision: 0, snapshot: snapshot('Private device data') }),
    });
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
    expect(existsSync(join(account.directory, 'data'))).toBe(false);
  });
});
