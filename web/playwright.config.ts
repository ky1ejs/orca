import { defineConfig, devices } from '@playwright/test';
import { E2E_ORIGIN, PHONE_BACKEND_ORIGIN, PHONE_ORIGIN, PHONE_PORT } from './e2e/origin.js';

/**
 * Browser tests: real Chromium against pages under e2e/ that render app
 * components with fake data, served by vite.e2e.config.ts, and against the web
 * app itself (the phone checks), answered from recorded responses. No backend
 * needed.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  // A browser attached over CDP has one page, which tests can't share.
  workers: process.env.ORCA_E2E_CDP_URL ? 1 : undefined,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1100, height: 900 },
  },
  webServer: [
    {
      command: 'bunx vite --config vite.e2e.config.ts',
      url: `${E2E_ORIGIN}/e2e/task-graph/`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `bunx vite --config vite.web.config.ts --port ${PHONE_PORT} --strictPort`,
      url: PHONE_ORIGIN,
      // Overrides any backend in web/.env, so no call leaves the machine.
      env: { VITE_BACKEND_URL: PHONE_BACKEND_ORIGIN },
      reuseExistingServer: !process.env.CI,
    },
  ],
});
