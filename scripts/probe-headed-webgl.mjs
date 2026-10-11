import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// Explicit invocation only: opens a fresh Playwright temporary profile, never
// the user's installed-browser profile, and loads no application or network.
if (!process.argv.includes('--run-headed')) {
  console.log('Ready only. Pass --run-headed after the shared browser slot is released.');
  process.exit(0);
}
const outputArgument = process.argv.find(value => value.startsWith('--output='));
const output = path.resolve(outputArgument?.slice('--output='.length) || 'artifacts/iteration-20261011/frame-benchmark/headed-renderer-probe.json');
const browser = await chromium.launch({ headless: false, executablePath: chromium.executablePath() });
let context;
try {
  context = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await context.route('**/*', route => route.abort());
  const page = await context.newPage();
  await page.setContent('<!doctype html><meta charset="utf-8"><title>WebGL 渲染器自检 · 独立临时环境</title><canvas width="16" height="16"></canvas>');
  const webgl = await page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { available: false };
    gl.clearColor(.4, .5, .4, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.finish();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return { available: true, version: gl.getParameter(gl.VERSION), renderer: gl.getParameter(gl.RENDERER), vendor: gl.getParameter(gl.VENDOR), unmaskedRenderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null, unmaskedVendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : null };
  });
  const renderer = webgl.unmaskedRenderer || '';
  const softwareRenderer = /swiftshader|llvmpipe|software/i.test(renderer);
  const result = { measuredAt: new Date().toISOString(), headless: false, profile: 'Playwright automatically created isolated temporary profile; no user profile used', loadedApplication: false, networkRequestsAllowed: false, browserVersion: browser.version(), browserExecutable: chromium.executablePath(), machine: { platform: os.platform(), architecture: os.arch(), cpu: os.cpus()[0]?.model }, webgl, softwareRenderer, hardwareRendererIndicated: Boolean(renderer) && !softwareRenderer, note: 'Renderer identification only; no frame-time or production performance conclusion.' };
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally {
  await context?.close();
  await browser.close();
}
