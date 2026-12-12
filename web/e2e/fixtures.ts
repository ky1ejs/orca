import { chromium, test as base, type Page } from '@playwright/test';

/** Where vite.e2e.config.ts serves the pages under e2e/. */
export const E2E_ORIGIN = 'http://localhost:5175';

/**
 * Pages open in Playwright's own Chromium. With ORCA_E2E_CDP_URL set, they
 * open in a browser that is already running with remote debugging on (such
 * as Electron started with --remote-debugging-port), for machines where
 * Playwright can't download one. Such a browser has one context, so the test
 * reuses its first page.
 */
const cdpUrl = process.env.ORCA_E2E_CDP_URL;

export const test = cdpUrl
  ? base.extend<{ page: Page }>({
      page: async ({}, use) => {
        const browser = await chromium.connectOverCDP(cdpUrl);
        const [context] = browser.contexts();
        await use(context.pages()[0] ?? (await context.newPage()));
        await browser.close();
      },
    })
  : base;

export { expect } from '@playwright/test';
