import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4281';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: 'artifacts/iteration-browser-results',
  use: { baseURL, ...devices['Desktop Chrome'], locale: 'zh-CN', timezoneId: 'Asia/Tokyo' },
  webServer: process.env.PLAYWRIGHT_EXTERNAL_SERVER === '1' ? undefined : {
    command: 'pnpm run dev:qa',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
