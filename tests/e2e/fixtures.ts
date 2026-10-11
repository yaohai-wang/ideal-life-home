import { test as base, expect } from '@playwright/test';

// Browser tests never spend the user's API credits. AI-specific tests override these routes.
const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    for (const path of ['goals/analyze', 'rooms/analyze', 'future-homes', 'life/plan', 'daily/evaluate', 'daily/re-evaluate']) {
      await page.route(`**/api/${path}`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: '浏览器测试未启用真实 AI。' }) }));
    }
    await use(page);
    if (process.env.HOUSE_QA_DIAGNOSTICS === "1" || pageErrors.length) {
      await testInfo.attach("browser-page-errors", { body: JSON.stringify(pageErrors), contentType: "application/json" });
    }
  },
});

export { test, expect };
