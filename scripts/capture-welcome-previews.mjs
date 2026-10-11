import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const destination = resolve('设计预览');
await mkdir(destination, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const base = process.env.WELCOME_PREVIEW_URL ?? 'http://127.0.0.1:4173';
  await page.goto(base + '/#/welcome');
  await page.getByRole('heading', { name: /欢迎搭建/ }).waitFor();
  await page.waitForLoadState('networkidle');
  await page.clock.install({ time: new Date('2026-10-07T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-10-07T00:00:01Z'));
  await page.screenshot({ path: resolve(destination, '入场页-桌面.png') });
  await page.getByRole('button', { name: '进入世界' }).click();
  let elapsed = 0;
  for (const [time, name] of [[950, '室外行走'], [1750, '开门'], [2750, '门框遮罩'], [3450, '遮罩全屏'], [4050, '玄关一步'], [4800, '玄关两步'], [5350, '房间UI显现']]) {
    await page.clock.runFor(time - elapsed);
    elapsed = time;
    await page.screenshot({ path: resolve(destination, '入场页-' + name + '.png') });
    console.log(name + '：' + await page.locator('.welcome').getAttribute('data-phase'));
  }
  await page.clock.runFor(600);
  await page.getByRole('heading', { name: '我的空间' }).waitFor();
  await page.screenshot({ path: resolve(destination, '入场页-房间UI.png') });
  for (const [width, height] of [[1280, 800], [390, 844], [320, 740]]) {
    const preview = await browser.newPage({ viewport: { width, height } });
    await preview.goto(base + '/#/welcome');
    await preview.getByRole('button', { name: '进入世界' }).waitFor();
    await preview.waitForLoadState('networkidle');
    await preview.screenshot({ path: resolve(destination, width === 390 ? '入场页-窄屏.png' : '入场页-' + width + '.png'), fullPage: true });
    await preview.close();
  }
  console.log('预览已保存：' + destination);
} finally { await browser.close(); }
