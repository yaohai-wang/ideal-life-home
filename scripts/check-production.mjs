import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { existsSync } from 'node:fs';

const storage = await mkdtemp(join(tmpdir(), 'ideal-life-production-check-'));
const env = { ...process.env, NODE_ENV: 'production', RUN_STATIC: '1', HOST: '127.0.0.1',
  OPENAI_API_KEY: '', LIFE_DISABLE_AI: '1', LIFE_REQUIRE_GOOGLE_AUTH: '1',
  GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', LIFE_PUBLIC_URL: '',
  LIFE_LOCAL_ONLY: '0',
  RENDER_EXTERNAL_URL: 'https://account-check.example',
  LIFE_ACCOUNT_DIR: join(storage, 'accounts'), LIFE_OPERATION_DIR: join(storage, 'operations') };
let service;
try {
  const missing = spawn(process.execPath, ['server-dist/index.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let error = '';
  missing.stderr.on('data', chunk => { error += chunk; });
  const [code] = await once(missing, 'exit');
  assert.notEqual(code, 0);
  assert.match(error, /Google sign-in is required/);


  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  service = spawn(process.execPath, ['server-dist/index.mjs'], {
    env: { ...env, PORT: String(port), GOOGLE_CLIENT_ID: 'production-smoke-client', GOOGLE_CLIENT_SECRET: 'production-smoke-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Production server did not start')), 10000);
    service.once('error', e => { clearTimeout(timer); reject(e); });
    service.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}`)); });
    service.stdout.on('data', chunk => { if (String(chunk).includes('Ideal Life server listening')) { clearTimeout(timer); resolve(); } });
  });
  const origin = `http://127.0.0.1:${port}`;
  const health = await fetch(`${origin}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).aiConfigured, false);
  const home = await fetch(origin);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.match(await home.text(), /<div id="root">/);
  assert.equal((await (await fetch(`${origin}/api/account/session`)).json()).configured, true);
  assert.equal((await fetch(`${origin}/api/account/data`)).status, 401);
  const login = await fetch(`${origin}/api/account/google`, { redirect: 'manual' });
  assert.equal(login.status, 302);
  const authorization = new URL(login.headers.get('location'));
  assert.equal(authorization.hostname, 'accounts.google.com');
  assert.equal(authorization.searchParams.get('redirect_uri'), 'https://account-check.example/api/account/google/callback');
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.match(login.headers.get('set-cookie'), /Secure/);
  const bundleRequest = await fetch(`${origin}/server-dist/index.mjs`);
  assert.match(bundleRequest.headers.get('content-type'), /text\/html/);
  service.kill('SIGTERM');
  await once(service, 'exit');
  const localAccounts = join(storage, 'must-not-create-accounts');
  const localOperations = join(storage, 'must-not-create-operations');
  service = spawn(process.execPath, ['server-dist/index.mjs'], {
    env: { ...env, PORT: String(port), LIFE_LOCAL_ONLY: '1', LIFE_REQUIRE_GOOGLE_AUTH: '0',
      LIFE_ACCOUNT_DIR: localAccounts, LIFE_OPERATION_DIR: localOperations },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local-storage production server did not start')), 10000);
    service.once('error', e => { clearTimeout(timer); reject(e); });
    service.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}`)); });
    service.stdout.on('data', chunk => { if (String(chunk).includes('Ideal Life server listening')) { clearTimeout(timer); resolve(); } });
  });
  const localSession = await (await fetch(`${origin}/api/account/session`)).json();
  assert.equal(localSession.configured, false);
  assert.equal(localSession.storage, 'local');
  assert.equal((await fetch(origin)).status, 200);
  for (const path of ['data', 'history']) {
    const unavailable = await fetch(`${origin}/api/account/${path}`);
    assert.equal(unavailable.status, 409);
    assert.equal((await unavailable.json()).code, 'local_storage_only');
  }
  const write = await fetch(`${origin}/api/account/data`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(write.status, 409);
  assert.equal(existsSync(localAccounts), false);
  assert.equal(existsSync(localOperations), false);
  console.log('Production smoke passed: static UI, OAuth protections, local-only sessions, disabled cloud save/history, no account or AI files, and private server bundle. No Google/AI requests sent.');
} finally {
  if (service && service.exitCode === null) { service.kill('SIGTERM'); await once(service, 'exit'); }
  await rm(storage, { recursive: true, force: true });
}
