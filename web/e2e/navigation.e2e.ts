import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const pageText = (page: Page) => page.getByTestId('page');
const pathname = (page: Page) => page.evaluate(() => window.location.pathname);
const hash = (page: Page) => page.evaluate(() => window.location.hash);

test('each page has an address that back, forward and reload follow', async ({
  page,
}, testInfo) => {
  await page.goto(`${E2E_ORIGIN}/orca`);
  await expect(pageText(page)).toHaveText(/^home\s*$/);
  await expect(page).toHaveURL(`${E2E_ORIGIN}/orca/home`);

  await page.getByRole('button', { name: 'Open project' }).click();
  await expect(pageText(page)).toHaveText(/^project p1/);
  expect(await pathname(page)).toBe('/orca/projects/p1');

  await page.getByRole('button', { name: 'Open task' }).click();
  expect(await pathname(page)).toBe('/orca/tasks/ORCA-1');
  await page.getByRole('button', { name: 'Open graph tab' }).click();
  expect(await pathname(page)).toBe('/orca/tasks/ORCA-1/graph');
  await testInfo.attach('task graph tab', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });

  // The browser's own buttons.
  await page.goBack();
  await expect(pageText(page)).toHaveText(/^task t1\s*$/);
  await page.goBack();
  await expect(pageText(page)).toHaveText(/^project p1/);
  expect(await pathname(page)).toBe('/orca/projects/p1');
  await page.goForward();
  await expect(pageText(page)).toHaveText(/^task t1/);

  // A reload keeps the page and its place in history.
  await page.reload();
  await expect(pageText(page)).toHaveText(/^task t1/);
  await expect(page.getByText('Make links work')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(pageText(page)).toHaveText(/^project p1/);
});

test('a link opens its page directly', async ({ page }, testInfo) => {
  await page.goto(`${E2E_ORIGIN}/orca/settings/members`);
  await expect(pageText(page)).toHaveText(/^settings\s+members/);
  await testInfo.attach('members link', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });

  await page.goto(`${E2E_ORIGIN}/orca/tasks/ORCA-7/graph`);
  await expect(pageText(page)).toHaveText(/^task ORCA-7 graph/);
});

test('a link to a spot on the page keeps the page and Back', async ({ page }) => {
  await page.goto(`${E2E_ORIGIN}/orca/projects/p1`);
  await page.getByRole('button', { name: 'Open task' }).click();

  await page.getByRole('link', { name: 'See note 1' }).click();
  await expect(page.getByText('Note 1', { exact: true })).toBeInViewport();
  await expect(pageText(page)).toHaveText(/^task t1/);

  // The first Back undoes the jump to the note, the second leaves the task.
  await page.getByRole('button', { name: 'Back' }).click();
  await expect.poll(() => hash(page)).toBe('');
  await expect(pageText(page)).toHaveText(/^task t1/);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(pageText(page)).toHaveText(/^project p1/);
});

test('the desktop app keeps the page after #', async ({ page }, testInfo) => {
  await page.goto(`${E2E_ORIGIN}/e2e/navigation/#/orca`);
  await expect(pageText(page)).toHaveText(/^home\s*$/);
  await expect(page).toHaveURL(`${E2E_ORIGIN}/e2e/navigation/#/orca/home`);

  await page.goto(`${E2E_ORIGIN}/e2e/navigation/#/orca/settings/members`);
  await expect(pageText(page)).toHaveText(/^settings\s+members/);

  await page.getByRole('button', { name: 'Open task' }).click();
  expect(await hash(page)).toBe('#/orca/tasks/ORCA-1');

  // A note link puts the page's address back after #, so a reload still opens it.
  await page.getByRole('link', { name: 'See note 1' }).click();
  await expect(pageText(page)).toHaveText(/^task t1/);
  expect(await hash(page)).toBe('#/orca/tasks/ORCA-1');

  // The reload restores the page from history, with the names the address doesn't carry.
  await page.reload();
  await expect(pageText(page)).toHaveText(/^task t1/);
  await expect(page.getByText('Make links work')).toBeVisible();
  await testInfo.attach('desktop task', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(pageText(page)).toHaveText(/^task t1/);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(pageText(page)).toHaveText(/^settings\s+members/);
  await page.goForward();
  await expect(pageText(page)).toHaveText(/^task t1/);
});

for (const [client, prefix] of [
  ['browser', E2E_ORIGIN],
  ['desktop', `${E2E_ORIGIN}/e2e/navigation/#`],
] as const) {
  test(`the ${client} restores Home from a saved old workspace root`, async ({ page }) => {
    const settings = `${prefix}/orca/settings/members`;
    const home = `${prefix}/orca/home`;
    await page.goto(settings);
    await expect(pageText(page)).toHaveText(/^settings\s+members/);
    // Pre-cutover history used the workspace root as the Initiatives address.
    await page.evaluate(
      ({ root, settings }) => {
        const settingsState = {
          orcaNav: { entry: { view: 'settings', tab: 'members' }, index: 2 },
        };
        history.pushState({ orcaNav: { entry: { view: 'initiatives' }, index: 1 } }, '', root);
        history.pushState(settingsState, '', settings);
        history.pushState({ orcaNav: { entry: { view: 'initiatives' }, index: 3 } }, '', root);
      },
      { root: `${prefix}/orca`, settings },
    );

    await page.reload();
    await expect(pageText(page)).toHaveText(/^home\s*$/);
    await expect(page).toHaveURL(home);
    // Back still works from the reloaded entry and from other pre-cutover entries.
    const back = page.getByRole('button', { name: 'Back', exact: true });
    await back.click();
    await expect(page).toHaveURL(settings);
    await expect(pageText(page)).toHaveText(/^settings\s+members/);
    await back.click();
    await expect(page).toHaveURL(home);
    await expect(pageText(page)).toHaveText(/^home\s*$/);
    await back.click();
    await expect(page).toHaveURL(settings);
  });
}
