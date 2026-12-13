import { chromium, test as base, type Page } from '@playwright/test';

/**
 * Pages open in Playwright's own Chromium. With ORCA_E2E_CDP_URL set, they
 * open in a browser that is already running with remote debugging on (such
 * as Electron started with --remote-debugging-port), for machines where
 * Playwright can't download one. Such a browser has one context, so the test
 * reuses its first page, cleared first: a goto that changes only the hash
 * would otherwise keep the last test's page and its state.
 */
const cdpUrl = process.env.ORCA_E2E_CDP_URL;

export const test = cdpUrl
  ? base.extend<{ page: Page }>({
      // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from this object pattern, so it must be one
      page: async ({}, use) => {
        const browser = await chromium.connectOverCDP(cdpUrl);
        const [context] = browser.contexts();
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto('about:blank');
        await use(page);
        await browser.close();
      },
    })
  : base;

export { expect } from '@playwright/test';
