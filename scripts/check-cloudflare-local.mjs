import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const directory = mkdtempSync(join(tmpdir(), 'ideal-life-worker-test-'));
const base = 'http://127.0.0.1:8791';
const env = { ...process.env, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false', CI: '1', WRANGLER_SEND_METRICS: 'false' };
const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--config', 'tests/fixtures/wrangler.jsonc', '--port', '8791', '--persist-to', directory], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
let logs = '';
child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  let ready = false;
  for (let i = 0; i < 600; i++) {
    try { ready = (await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) })).ok; } catch {}
    if (ready) break;
    if (child.exitCode !== null) throw new Error('Local Worker exited before readiness.');
    await pause(200);
  }
  assert.ok(ready, 'Local Worker becomes ready');
  const session = await fetch(base + '/api/account/session');
  assert.deepEqual(await session.json(), { configured: false, storage: 'local', user: null });
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const request = (path, body, overrides = {}) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', ...overrides }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.equal((await request('/api/operations/' + crypto.randomUUID())).status, 404);
  assert.equal((await request('/api/life/plan', {})).status, 400);
  assert.equal((await request('/api/life/plan', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await request('/api/future-homes', {})).status, 503);
  assert.equal((await request('/api/account/data')).status, 409);
  assert.equal((await request('/api/unknown')).status, 404);
  const body = { operationId: crypto.randomUUID(), goalsText: '阅读', idealLife: '', horizonYears: 1 };
  const first = await request('/api/life/plan', body); assert.equal(first.status, 202);
  let result;
  for (let i = 0; i < 50; i++) {
    result = await (await request('/api/operations/' + body.operationId)).json();
    if (result.status === 'completed') break;
    await pause(100);
  }
  assert.equal(result.status, 'completed', JSON.stringify(result));
  assert.match(result.result.summary, /^中文模拟结果-1$/);
  const replay = await (await request('/api/life/plan', body)).json(); assert.deepEqual(replay.result, result.result);
  assert.equal((await request('/api/life/plan', { ...body, goalsText: '更改' })).status, 409);
  assert.equal((await request('/api/life/plan', { ...body, operationId: crypto.randomUUID() })).status, 429);
  assert.equal((await fetch(base + '/api/operations/' + body.operationId)).status, 404, 'No cookie cannot read another visitor');
  assert.equal((await request(`/api/operations/${body.operationId}/ack`, {})).status, 200);
  const acknowledged = await (await request('/api/life/plan', body)).json(); assert.equal(acknowledged.result, undefined);
  const failure = { ...body, operationId: crypto.randomUUID(), goalsText: 'invalid-json' };
  assert.equal((await request('/api/life/plan', failure)).status, 202);
  await pause(100);
  const failed = await (await request('/api/operations/' + failure.operationId)).json(); assert.equal(failed.status, 'failed'); assert.match(failed.error, /JSON/);
  assert.equal((await request('/api/life/plan', { ...body, operationId: crypto.randomUUID(), goalsText: '限流' })).status, 429);
  assert.equal((await fetch(base + '/')).status, 200);
  if (process.argv.includes('--browser')) {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(base + '/');
      await page.locator('.welcome[data-assets-ready="true"][data-room-ready="true"]').waitFor({ timeout: 60_000 });
      await page.getByRole('button', { name: '跳过动画', exact: true }).click();
      await page.locator('.welcome').waitFor({ state: 'detached', timeout: 30_000 });
      assert.equal(await page.getByRole('navigation', { name: '房间中的模块入口' }).getByRole('button').count(), 8);
      mkdirSync('artifacts/cloudflare-migration', { recursive: true });
      await page.screenshot({ path: 'artifacts/cloudflare-migration/runtime-desktop.png' });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => { location.hash = '#/furnish'; });
      await page.getByRole('region', { name: '布置工作台' }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: 'artifacts/cloudflare-migration/runtime-mobile.png' });
      assert.deepEqual(errors, []);
      console.log('PASS: built frontend on native Worker, desktop room/entrance and mobile furnishing UI; no page errors.');
    } finally { await browser.close(); }
  }
  console.log('PASS: native workerd + Express + SQLite DO, async mock AI, JSON failure, cookie isolation, recovery/ack, deduplication, rate limits, static assets. No remote AI calls.');
} catch (cause) { await pause(300); console.error(logs); throw cause; }
finally {
  if (child.exitCode === null) {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM'); else child.kill('SIGTERM');
    await new Promise(resolve => { child.once('exit', resolve); setTimeout(resolve, 3000).unref(); });
  }
  rmSync(directory, { recursive: true, force: true });
}
