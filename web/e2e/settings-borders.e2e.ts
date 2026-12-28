import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { PHONE_BACKEND_ORIGIN, PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';

const settings = {
  WorkspaceIntegrations: {
    workspace: {
      __typename: 'Workspace',
      id: 'cmxlmfqre00067dx1j70ttnon',
      role: 'OWNER',
      githubInstallation: null,
      settings: {
        __typename: 'WorkspaceSettings',
        id: 'acme-settings',
        autoCloseOnMerge: true,
        autoInReviewOnPrOpen: false,
        autoCleanupWorktree: false,
      },
    },
  },
  GitHubAppInstallUrl: { githubAppInstallUrl: 'https://example.test/install' },
  GitHubOAuthUrl: { githubOAuthUrl: 'https://example.test/authorize' },
  NotificationSettings: {
    me: { __typename: 'User', id: 'cmxlmfqq600007dx1z5pd5xj7', email: 'sam@example.com' },
    notificationSettings: {
      __typename: 'NotificationSettings',
      notifyByEmail: false,
      emailAvailable: true,
    },
  },
};

async function useSettingsBackend(page: Page) {
  const missing = await useFakeBackend(page);
  await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const { operationName } = route.request().postDataJSON() as { operationName: string };
    if (!Object.hasOwn(settings, operationName)) return route.fallback();
    return route.fulfill({ json: { data: settings[operationName as keyof typeof settings] } });
  });
  return missing;
}

test.afterEach(async ({ page }) => {
  // The optional CDP fixture reuses one page across tests.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`ORCA-257 Integrations comparison at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      const missing = await useSettingsBackend(page);
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${PHONE_ORIGIN}/acme/settings/integrations`);

      const installation = page.getByRole('button', { name: 'Use existing installation' });
      const offSwitches = page.getByRole('switch', { checked: false });
      await expect(installation).toBeVisible();
      await expect(offSwitches).toHaveCount(2);
      const controlBorder = theme === 'dark' ? 'rgb(108, 108, 106)' : 'rgb(125, 125, 123)';
      for (const control of [installation, ...(await offSwitches.all())]) {
        await expect(control).toHaveCSS('border-top-width', '1px');
        await expect(control).toHaveCSS('border-top-color', controlBorder);
      }

      // Recreate the visible styles on main (34013d1) using the same app and data.
      const tokens =
        theme === 'dark'
          ? '--fg-muted: #8d8d8b; --edge: #252525; --edge-subtle: #363635'
          : '--warning-text: #a16207';
      const baseline = await page.addStyleTag({
        content: `:root${theme === 'light' ? ':not(.dark)' : ''} { ${tokens} }
          main button.border-edge-control {
            border-color: var(--edge-subtle);
            transition: none;
          }`,
      });
      if (theme === 'light') {
        await expect
          .poll(() =>
            page
              .locator('html')
              .evaluate((root) => getComputedStyle(root).getPropertyValue('--warning-text').trim()),
          )
          .toBe('#a16207');
      }
      await expect(installation).toHaveCSS(
        'border-top-color',
        theme === 'dark' ? 'rgb(54, 54, 53)' : 'rgb(230, 230, 228)',
      );
      await testInfo.attach(`integrations-before-${width}-${theme}`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
      await baseline.evaluate((style) => style.remove());
      await expect(installation).toHaveCSS('border-top-color', controlBorder);
      await testInfo.attach(`integrations-after-${width}-${theme}`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
      expect(missing).toEqual([]);
    });
  }
}

test('the off notification switch keeps its border on the dark inset panel', async ({ page }) => {
  const missing = await useSettingsBackend(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${PHONE_ORIGIN}/acme/settings/notifications`);
  const offSwitch = page.getByRole('switch', { checked: false });
  await expect(offSwitch).toHaveCSS('border-top-width', '1px');
  await expect(offSwitch).toHaveCSS('border-top-color', 'rgb(108, 108, 106)');
  expect(missing).toEqual([]);
});
