import { defineConfig, devices } from '@playwright/test';
import { E2E_ORIGIN } from './e2e/fixtures.js';

/**
 * Browser tests: real Chromium against pages under e2e/ that render app
 * components with fake data, served by vite.e2e.config.ts. No backend needed.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1100, height: 900 },
  },
  webServer: {
    command: 'bunx vite --config vite.e2e.config.ts',
    url: `${E2E_ORIGIN}/e2e/task-graph/`,
    reuseExistingServer: !process.env.CI,
  },
});
