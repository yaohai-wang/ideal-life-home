import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

// Separate headed hardware profile derived from benchmark-room-frames.mjs. The original baseline script is unchanged.
// This script measures real browser animation-frame intervals while dragging
// OrbitControls. It never changes application source or invokes a real AI API.
const options = Object.fromEntries(process.argv.slice(2).map(value => {
  const separator = value.indexOf('=');
  return [value.slice(0, separator), value.slice(separator + 1)];
}));
const output = path.resolve(options['--output'] || 'artifacts/iteration-20261011/frame-benchmark/headed-hardware');
const baselineUrl = options['--baseline'] || 'http://127.0.0.1:4284';
const currentUrl = options['--current'] || 'http://127.0.0.1:4281';
const releaseFile = path.resolve(options['--continue-file'] || `${output}/current-ready`);
const viewport = { width: 1440, height: 900 };
const durationMs = 8000;
const repetitions = 3;
const fixture = {
  room: { width: 16, height: 12, floors: 1, walls: [], windows: [], stations: [], regions: [], inactiveFloors: [], environment: { season: 'spring', timeMode: 'manual', hour: 14 } },
  items: [
    ['sofa', 1, 2], ['bed', 1, 6], ['desk', 9, 2], ['chair', 10, 4],
    ['bookshelf', 12, 6], ['table', 6, 2], ['cabinet', 10, 9], ['lamp', 4, 7],
    ['fern', 13, 2], ['cactus', 2, 10], ['rug', 6, 7], ['painting', 12, 9],
  ].map(([catalogId, x, y]) => ({ catalogId, x, y, floorLevel: 1, rotation: 0, state: 'placed' })),
  preference: { quality: 'high', reducedMotion: false, hints: { enabled: false } },
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const command = (...args) => { try { return execFileSync(args[0], args.slice(1), { encoding: 'utf8' }).trim(); } catch { return null; } };
function stats(intervals) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const percentile = value => sorted[Math.max(0, Math.ceil(sorted.length * value) - 1)];
  const round = value => Math.round(value * 1000) / 1000;
  return { count: sorted.length, medianMs: round(percentile(.5)), p95Ms: round(percentile(.95)), meanMs: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length), maxMs: round(sorted.at(-1)), over20MsPercent: round(100 * intervals.filter(value => value > 20).length / intervals.length), over33_4MsPercent: round(100 * intervals.filter(value => value > 33.4).length / intervals.length) };
}
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: false, executablePath: chromium.executablePath() });
const record = {
  startedAt: new Date().toISOString(), status: 'baseline-running',
  method: { metric: 'requestAnimationFrame timestamp intervals during continuous real mouse orbit input; not isolated CPU/GPU render time', viewport, deviceScaleFactor: 1, headless: false, reducedMotion: 'no-preference', warmupMs: 5000, durationMs, repetitions, input: 'left mouse drag; 2-second sinusoidal horizontal orbit with 4-second vertical oscillation; next input every approximately 16 ms; one foreground page only', noCpuOrNetworkThrottle: true, allApiRequestsIntercepted: true, rendererQualityLowered: false },
  machine: { platform: os.platform(), arch: os.arch(), cpuModel: os.cpus()[0]?.model, logicalCpuCount: os.cpus().length, memoryBytes: os.totalmem(), macModel: command('sysctl', '-n', 'hw.model'), osVersion: command('sw_vers', '-productVersion'), osBuild: command('sw_vers', '-buildVersion'), browserVersion: browser.version(), nodeVersion: process.version },
  fixture,
  source: { baseline: 'artifacts/iteration-20261011/source-before-163830.tar.gz', baselineUrl, currentUrl, baselineUsesSharedNodeModulesAndPublic: true, baselineHtmlWrapperRecreated: true },
  limitations: [
    'One device, one Chromium process, desktop viewport, three eight-second runs per version; not mobile or a population-level benchmark.',
    'Development Vite builds with React development overhead; not production bundles. No CPU, network or GPU throttle was applied.',
    'The baseline archive did not contain index.html or public assets. A minimal HTML entry wrapper was recreated, and installed node_modules/public were shared. The selected baseline furniture models are procedural.',
    'rAF intervals include scheduling, browser rendering and system contention; they do not isolate GPU draw duration. Frame cadence may be capped by the display/browser scheduler; the headed window must remain unobscured and foreground during sampling.',
    'Application default room camera and UI framing are preserved. Canvas bounds and screenshots are recorded to expose layout differences; no CSS or model quality is altered for this benchmark.',
    'Versions are measured in order rather than randomized. The same browser remains alive between phases while the current source/models are finalized; timing/order and other OS activity may affect results.',
  ],
  variants: [],
};
const persist = () => writeFile(path.join(output, 'results.json'), JSON.stringify(record, null, 2) + '\n');
async function measure(label, url) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: 'no-preference', locale: 'zh-CN', timezoneId: 'Asia/Tokyo' });
  await context.route('**/api/**', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Performance benchmark: real AI disabled.' }) }));
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const startedAt = new Date().toISOString();
  await page.goto(`${url}/#/space`, { waitUntil: 'networkidle' });
  await page.bringToFront();
  await page.evaluate(async fixture => {
    const { db, ensureInitialized } = await import(new URL('/src/storage/db.ts', location.href).href);
    const meta = await ensureInitialized();
    const room = await db.rooms.where('chapterId').equals(meta.currentChapterId).first();
    const now = new Date().toISOString();
    await db.transaction('rw', [db.rooms, db.items, db.preferences, db.meta].filter(Boolean), async () => {
      await db.items.where('chapterId').equals(meta.currentChapterId).delete();
      await db.rooms.put({ id: room.id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, ...fixture.room, revision: room.revision + 1, updatedAt: now });
      await db.items.bulkPut(fixture.items.map((item, index) => ({ ...item, id: `benchmark-item-${index}`, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, purchaseOperationId: `benchmark-fixture-${index}`, acquiredAt: now })));
      if (db.preferences) await db.preferences.put({ id: meta.activeDatasetId, datasetId: meta.activeDatasetId, ...fixture.preference, updatedAt: now });
      await db.meta.update('singleton', { onboardingDone: true, revision: meta.revision + 1, updatedAt: now });
    });
  }, fixture);
  // Both historical and current welcome flows are supported; none is included
  // in the timed room interaction samples.
  const enter = page.getByRole('button', { name: '进屋坐坐', exact: true });
  if (await enter.isVisible().catch(() => false)) await enter.click({ timeout: 15000 }).catch(() => {});
  const skip = page.getByRole('button', { name: '跳过动画', exact: true });
  if (await skip.isVisible().catch(() => false)) await skip.click({ timeout: 15000 }).catch(() => {});
  await page.locator('.welcome').waitFor({ state: 'detached' });
  const canvas = page.locator('.room-world canvas');
  await canvas.waitFor({ state: 'visible' });
  await page.waitForTimeout(5000);
  const environment = await canvas.evaluate(canvas => {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    const rect = canvas.getBoundingClientRect();
    return { userAgent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency, devicePixelRatio, canvas: { cssX: rect.x, cssY: rect.y, cssWidth: rect.width, cssHeight: rect.height, bufferWidth: canvas.width, bufferHeight: canvas.height }, cameraMode: canvas.closest('.room-world')?.getAttribute('data-camera-mode'), webgl: gl ? { version: gl.getParameter(gl.VERSION), renderer: gl.getParameter(gl.RENDERER), vendor: gl.getParameter(gl.VENDOR), unmaskedRenderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null, unmaskedVendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : null } : null };
  });
  const rendererName = environment.webgl?.unmaskedRenderer || '';
  if (!rendererName || /swiftshader|llvmpipe|software/i.test(rendererName)) { await context.close(); throw new Error(`Headed GPU comparison requires verified hardware renderer; received: ${rendererName || 'unknown'}`); }
  await page.screenshot({ path: path.join(output, `${label}-before.png`) });
  const runs = [];
  for (let run = 1; run <= repetitions; run++) {
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error(`${label}: no canvas bounds`);
    const centerX = bounds.x + bounds.width * .53;
    const centerY = bounds.y + bounds.height * .50;
    await page.mouse.move(centerX, centerY);
    await page.mouse.down();
    const sampling = page.evaluate(durationMs => new Promise(resolve => {
      const intervals = [];
      let first, previous;
      function frame(timestamp) {
        first ??= timestamp;
        if (previous !== undefined) intervals.push(timestamp - previous);
        previous = timestamp;
        if (timestamp - first >= durationMs) resolve(intervals);
        else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }), durationMs);
    const inputStarted = performance.now();
    let moves = 0;
    while (performance.now() - inputStarted < durationMs + 100) {
      const elapsed = performance.now() - inputStarted;
      await page.mouse.move(centerX + Math.sin(elapsed / 2000 * Math.PI * 2) * bounds.width * .10, centerY + Math.sin(elapsed / 4000 * Math.PI * 2) * bounds.height * .025);
      moves++;
      await sleep(16);
    }
    await page.mouse.up();
    const intervals = await sampling;
    const result = { run, inputEvents: moves, inputDurationMs: Math.round(performance.now() - inputStarted), ...stats(intervals), intervalsMs: intervals.map(value => Math.round(value * 1000) / 1000) };
    runs.push(result);
    console.log(`${label} run ${run}: median ${result.medianMs} ms, P95 ${result.p95Ms} ms, ${result.count} frames`);
    await page.waitForTimeout(750);
  }
  await page.screenshot({ path: path.join(output, `${label}-after.png`) });
  const result = { label, url, startedAt, finishedAt: new Date().toISOString(), environment, pageErrors: errors, runs, aggregate: stats(runs.flatMap(run => run.intervalsMs)) };
  await context.close();
  return result;
}
try {
  record.variants.push(await measure('baseline', baselineUrl));
  record.status = 'awaiting-current-freeze';
  await persist();
  console.log(`BASELINE_DONE. All baseline pages closed. Waiting for ${releaseFile}`);
  while (true) { try { await access(releaseFile); break; } catch { await sleep(1000); } }
  record.currentReleaseNote = (await readFile(releaseFile, 'utf8')).trim();
  record.status = 'current-running';
  await persist();
  record.variants.push(await measure('current', currentUrl));
  const before = record.variants[0].aggregate, after = record.variants[1].aggregate;
  record.comparison = { medianDeltaMs: Math.round((after.medianMs - before.medianMs) * 1000) / 1000, p95DeltaMs: Math.round((after.p95Ms - before.p95Ms) * 1000) / 1000, medianChangePercent: Math.round((after.medianMs / before.medianMs - 1) * 10000) / 100, p95ChangePercent: Math.round((after.p95Ms / before.p95Ms - 1) * 10000) / 100 };
  record.status = 'complete';
  record.finishedAt = new Date().toISOString();
  await persist();
  console.log(JSON.stringify({ status: record.status, before, after, comparison: record.comparison }));
} catch (error) {
  record.status = 'failed'; record.error = error.stack || String(error); await persist(); throw error;
} finally { await browser.close(); }
