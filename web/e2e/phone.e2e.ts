import type { CDPSession, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { PHONE_BACKEND_ORIGIN, PHONE_ORIGIN } from './origin.js';
import { saveRecording, useFakeBackend } from './phone/fake-backend.js';

/**
 * The web app on a phone: every page fits the screen without scrolling
 * sideways, and every page can be reached with a finger, without a keyboard.
 * The app runs as built for the web, against recorded backend responses.
 */

const PHONE = { width: 375, height: 812 };

test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

// A recording keeps its responses in one worker's memory until the end.
if (process.env.ORCA_E2E_RECORD_BACKEND) test.describe.configure({ mode: 'serial' });

let missingFixtures: string[] = [];
let cdp: CDPSession | undefined;

test.beforeEach(async ({ page }) => {
  // A browser attached over CDP ignores test.use's viewport.
  await page.setViewportSize(PHONE);
  // Nor does it emulate a touch screen, which the app's (pointer: coarse)
  // rules need: 16px fields, bigger tap areas, controls shown without hover.
  cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  missingFixtures = await useFakeBackend(page);
});

test.afterEach(async ({ page }) => {
  // A browser attached over CDP keeps one page for every test, so drop this
  // test's routes, phone size and touch screen before the next test, in any
  // file, starts.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await cdp?.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await cdp?.send('Emulation.clearDeviceMetricsOverride');
  await cdp?.detach();
  cdp = undefined;
  // A page that asked for something the recording lacks was tested half
  // loaded. Record again (web/AGENTS.md, "Phone checks").
  expect(missingFixtures, 'operations missing from graphql-fixtures.json').toEqual([]);
});

test.afterAll(() => saveRecording());

/**
 * Fails if the page, or its main area, is wider than the screen, or
 * if anything shown (the header and the open menu included) reaches past the
 * screen's right edge, where the main area, which clips, would hide it.
 * Elements in a box that scrolls sideways or hides its overflow on purpose,
 * such as the task graph, don't count.
 */
async function expectNoSidewaysScroll(page: Page) {
  const result = await page.evaluate(() => {
    const doc = document.documentElement;
    const main = document.querySelector('main');
    if (!main) return { overflow: Infinity, offenders: ['the page has no <main>'] };
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(p).overflowX)) return true;
      }
      return false;
    };
    const offenders: string[] = [];
    for (const el of document.body.querySelectorAll('*')) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.right <= doc.clientWidth + 1) continue;
      if (getComputedStyle(el).visibility === 'hidden' || inScroller(el)) continue;
      offenders.push(`<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}">`);
      if (offenders.length === 5) break;
    }
    const scroll = Math.max(doc.scrollWidth - doc.clientWidth, main.scrollWidth - main.clientWidth);
    return { overflow: Math.max(scroll, offenders.length), offenders };
  });
  expect(
    result.overflow,
    `wider than the screen: ${result.offenders.join(', ')}`,
  ).toBeLessThanOrEqual(0);
}

/** The pages with fixed addresses, and text that shows once each has loaded. */
const PAGES = [
  ['home', '/acme', 'Relaunch the website'],
  ['projects', '/acme/projects', 'Support inbox'],
  ['my tasks', '/acme/my-tasks', 'My Tasks'],
  ['decisions', '/acme/decisions', '2 decisions left'],
  ['decision', '/acme/decisions/ACME-D1', 'Keep until cleared'],
  ['task', '/acme/tasks/ACME-1', 'Customers drop off at this step.'],
  ['task graph', '/acme/tasks/ACME-1/graph', '2 links'],
  ['task with a long title', '/acme/tasks/ACME-8', 'Customers drop off at this step.'],
  ['sub-task', '/acme/tasks/ACME-10', 'Sub-task of'],
  ['settings', '/acme/settings/general', 'Workspace Name'],
  ['members', '/acme/settings/members', 'sam@example.com'],
  ['labels', '/acme/settings/labels', 'customer'],
  ['API keys', '/acme/settings/apiKeys', 'API Keys'],
  ['appearance', '/acme/settings/appearance', 'Theme'],
] as const;

for (const [name, path, loadedText] of PAGES) {
  test(`the ${name} page fits a phone in light and dark mode`, async ({ page }, testInfo) => {
    await page.goto(`${PHONE_ORIGIN}${path}`);
    await expect(page.locator('main').getByText(loadedText).first()).toBeVisible();
    // The app follows a change of system theme without reloading.
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expectNoSidewaysScroll(page);
      await testInfo.attach(`${name} (${theme})`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    }
  });
}

test('the menu reaches every kind of page', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme`);
  const menuButton = page.getByRole('button', { name: 'Open menu' });
  const drawer = page.getByTestId('sidebar-drawer');
  await expect(drawer).toBeHidden();

  /** Opens the menu, picks a page from it, and checks the menu closed. */
  async function pick(name: string | RegExp, url: RegExp) {
    await menuButton.click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name }).first().click();
    await expect(page).toHaveURL(url);
    await expect(drawer).toBeHidden();
    await expectNoSidewaysScroll(page);
  }

  await pick('My Tasks', /\/acme\/my-tasks$/);
  await pick('Relaunch the website', /\/acme\/initiatives\/[^/]+$/);
  // The header names the page, and its back button replaces the page's own.
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(
    'Relaunch the website',
  );
  await pick('Projects', /\/acme\/projects$/);
  await openCheckout(page);

  const cart = page.getByRole('row').filter({ hasText: 'Save the cart between visits' });
  await expect(cart.getByText('Blocked', { exact: true })).toBeVisible();
  await cart.click();
  await expect(page).toHaveURL(/\/acme\/tasks\/ACME-1$/);
  await page.getByRole('button', { name: 'Go to parent' }).click();
  await expect(page).toHaveURL(/\/acme\/projects\/[^/]+$/);

  await pick('Settings', /\/acme\/settings/);
});

test('search and quick create open from the header', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/my-tasks`);

  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByPlaceholder('Search tasks, projects, actions...')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /ACME-1 ?Save the cart between visits/ }),
  ).toContainText('Blocked');
  await expectNoSidewaysScroll(page);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'New task' }).click();
  const title = page.getByPlaceholder('Task title');
  await expect(title).toBeVisible();
  // iOS Safari zooms into a field whose text is smaller than 16px.
  const fontSize = await title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);
});

test('quick create scopes projects and submits to the selected workspace', async ({ page }) => {
  test.skip(Boolean(process.env.ORCA_E2E_RECORD_BACKEND), 'Uses synthetic create responses');
  const inputs: unknown[] = [];
  const personalId = 'cmxlmfqqa00027dx1gl3wpddf';
  await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, (route) => {
    const { operationName, variables } = route.request().postDataJSON();
    if (operationName === 'QuickCreateProjects') {
      expect(variables).toEqual({ slug: 'sam-rivera' });
      return route.fulfill({
        json: {
          data: {
            workspace: {
              __typename: 'Workspace',
              id: personalId,
              projects: [
                { __typename: 'Project', id: 'personal-project', name: 'Personal project' },
              ],
            },
          },
        },
      });
    }
    if (operationName === 'CreateTask') {
      inputs.push(variables.input);
      return route.fulfill({ json: { errors: [{ message: 'Workspace access has changed.' }] } });
    }
    return route.fallback();
  });
  await page.goto(`${PHONE_ORIGIN}/acme/my-tasks`);
  await page.getByRole('button', { name: 'New task' }).click();
  await page.getByPlaceholder('Task title').fill('Follow up');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('option', { name: 'Checkout', exact: true }).click();
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('option', { name: 'Personal', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Project', exact: true })).toContainText(
    'No project',
  );
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await expect(page.getByRole('option', { name: 'Checkout', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'Personal project', exact: true }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Workspace access has changed.');
  expect(inputs).toEqual([
    { title: 'Follow up', workspaceId: personalId, projectId: 'personal-project' },
  ]);
  await expect(page.getByPlaceholder('Task title')).toHaveValue('Follow up');
  await expect(page).toHaveURL(/\/acme\/my-tasks$/);
});

for (const theme of ['light', 'dark'] as const) {
  test(`quick create uses a keyboard-only focus ring in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${PHONE_ORIGIN}/acme/my-tasks`);
    await page.getByRole('button', { name: 'New task' }).click();
    const title = page.getByPlaceholder('Task title');
    const workspace = page.getByRole('button', { name: 'Workspace', exact: true });
    await workspace.focus();
    await title.click();
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS('outline-style', 'none');
    await page.keyboard.type('x');
    await expect(title).toHaveValue('x');
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS('outline-style', 'none');
    await testInfo.attach(`task-title-pointer-${theme}`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    await page.keyboard.press('Tab');
    await expect(workspace).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS('outline-style', 'solid');
    await expect(title).toHaveCSS('outline-width', '2px');
    await expect(title).toHaveCSS('outline-offset', '2px');
    await expect(title).toHaveCSS(
      'outline-color',
      theme === 'dark' ? 'rgb(125, 211, 252)' : 'rgb(29, 78, 216)',
    );
    await testInfo.attach(`task-title-keyboard-${theme}`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });
}

test('a large field keeps its size when it takes focus', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1`);
  const heading = page.getByRole('button', { name: 'Save the cart between visits' });
  const shown = await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await heading.click();
  const field = page.locator('main input').first();
  await expect(field).toBeFocused();
  expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBe(shown);
});

test('controls that appear on hover show without one', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-10`);
  const detach = page.getByRole('button', { name: 'Remove from ACME-1' });
  await expect(detach).toHaveCSS('opacity', '1');
  // Its touch area reaches 44px, though the icon is smaller.
  const touchArea = await detach.evaluate((el) => {
    const after = getComputedStyle(el, '::after');
    return Math.min(parseFloat(after.width), parseFloat(after.height));
  });
  expect(touchArea).toBeGreaterThanOrEqual(44);
});

test('a wide window keeps the sidebar and the full breadcrumb', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1`);
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Projects' }),
  ).toBeVisible();
});

/** How far the page has scrolled, and every other element that has scrolled. */
async function scrollState(page: Page) {
  return page.evaluate(() => ({
    page: document.scrollingElement!.scrollTop,
    inner: [...document.body.querySelectorAll('*')]
      .filter((el) => el.scrollTop > 0)
      .map((el) => el.tagName.toLowerCase()),
  }));
}

test('the page scrolls as a whole, under a header that stays put', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1`);
  await expect(page.locator('main').getByText('Customers drop off at this step.')).toBeVisible();
  await page.mouse.move(PHONE.width / 2, PHONE.height / 2);
  await page.mouse.wheel(0, 900);
  // The document scrolls, not a box inside it that a swipe can get caught in,
  // so a phone's browser bars can shrink as the page moves.
  await expect.poll(async () => (await scrollState(page)).page).toBeGreaterThan(0);
  expect((await scrollState(page)).inner).toEqual([]);
  const header = (await page.getByRole('button', { name: 'Open menu' }).boundingBox())!;
  expect(header.y).toBeGreaterThanOrEqual(0);
  expect(header.y).toBeLessThan(10);

  // Another page opens at its top, not where this one was left.
  await page.getByRole('button', { name: /Build the button component/ }).click();
  await expect(page).toHaveURL(/ACME-4$/);
  expect((await scrollState(page)).page).toBe(0);
});

test('the page stays still behind the open menu', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1`);
  await expect(page.locator('main').getByText('Customers drop off at this step.')).toBeVisible();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByTestId('sidebar-drawer-backdrop')).toBeVisible();
  await page.mouse.move(PHONE.width - 20, PHONE.height / 2);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(300);
  expect((await scrollState(page)).page).toBe(0);
});

test('the background reaches past the app, under the status bar and browser bars', async ({
  page,
}) => {
  await page.goto(`${PHONE_ORIGIN}/acme/my-tasks`);
  await expect(page.locator('main').getByText('My Tasks').first()).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    const colours = await page.evaluate(() => {
      const root = document.documentElement;
      const surface = getComputedStyle(root).getPropertyValue('--surface').trim();
      // The same colour as an rgb() string, to compare with a computed background.
      const probe = document.createElement('div');
      probe.style.color = surface;
      document.body.append(probe);
      const surfaceRgb = getComputedStyle(probe).color;
      probe.remove();
      return {
        surface,
        surfaceRgb,
        page: getComputedStyle(root).backgroundColor,
      };
    });
    // The browser paints the page's own background in the strips the app
    // doesn't cover (status bar, notch, Safari's bars, an overscroll).
    expect(colours.page, theme).toBe(colours.surfaceRgb);
    // Browsers that colour their bars with theme-color get the same colour,
    // once the app has seen the theme change.
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(
            (meta) => meta.content,
          ),
        ),
      )
      .toEqual([colours.surface, colours.surface]);
  }
});

test('a wide window keeps the sidebar and header in place as the page scrolls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1`);
  await expect(page.locator('main').getByText('Customers drop off at this step.')).toBeVisible();
  await page.mouse.move(550, 300);
  await page.mouse.wheel(0, 900);
  await expect.poll(async () => (await scrollState(page)).page).toBeGreaterThan(0);
  expect((await scrollState(page)).inner).toEqual([]);
  expect((await page.getByTestId('sidebar').boundingBox())!.y).toBeCloseTo(0, 0);
  const breadcrumb = (await page.getByRole('navigation', { name: 'Breadcrumb' }).boundingBox())!;
  expect(breadcrumb.y).toBeLessThan(10);
});

/** Opens Checkout from its initiative. */
async function openCheckout(page: Page) {
  await page.goto(`${PHONE_ORIGIN}/acme`);
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.getByTestId('sidebar-drawer');
  await drawer.getByRole('button', { name: 'Relaunch the website' }).click();
  await page.getByRole('button', { name: /^Checkout/ }).click();
  await expect(page.getByRole('grid', { name: 'Tasks' })).toBeVisible();
}

test('unbroken project metadata fits the phone activity timeline', async ({ page }) => {
  test.skip(Boolean(process.env.ORCA_E2E_RECORD_BACKEND), 'Uses synthetic activity');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const value = 'x'.repeat(2000);
  missingFixtures = await useFakeBackend(page, (operation, answer) => {
    if (operation === 'ProjectActivity') {
      const { project } = (
        answer as { data: { project: { activity: { edges: Array<{ node: object }> } } } }
      ).data;
      Object.assign(project.activity.edges[0].node, {
        action: 'UPDATED',
        changes: [
          {
            __typename: 'AuditChange',
            field: 'metadata',
            oldValue: null,
            newValue: `run=${value}`,
          },
        ],
      });
    }
    return answer;
  });

  await openCheckout(page);
  const change = page.getByText(`set metadata run to ${value}`, { exact: true });
  await expect(change).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectNoSidewaysScroll(page);
  }
});

test('a task table shows each title in full, with its details under it', async ({ page }) => {
  await openCheckout(page);
  const row = page.getByRole('row').filter({ hasText: 'Show delivery dates before checkout' });
  const title = row.getByRole('gridcell').filter({ hasText: 'Show delivery dates' });
  // Not cut short: the title's text fits its box.
  expect(
    await title.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
  ).toBe(true);
  // The ID and label sit on a second line, under the title.
  const titleBox = (await title.boundingBox())!;
  const idBox = (await row.getByText('ACME-3').boundingBox())!;
  expect(idBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
  await expect(row.getByText('design')).toBeVisible();
  // The table reaches the screen's edges, so its rows get the full width.
  const grid = (await page.getByRole('grid', { name: 'Tasks' }).boundingBox())!;
  expect(grid.x).toBe(0);
  // The page's width: a browser with a classic scrollbar keeps a gutter for it.
  expect(grid.width).toBe(await page.evaluate(() => document.body.clientWidth));
  await expectNoSidewaysScroll(page);
});

test('My Tasks shows each task with its project', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/my-tasks`);
  const row = page.getByRole('row').filter({ hasText: 'Pick the type scale' });
  await expect(row.getByText('Design system')).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('a decision’s task shows its title in full and that it is blocked', async ({
  page,
}, testInfo) => {
  await page.goto(`${PHONE_ORIGIN}/acme/decisions/ACME-D1`);
  await page.getByText('Read the details').click();
  const row = page.locator('main').getByRole('button', { name: /Save the cart between visits/ });
  await expect(row.getByText('Blocked', { exact: true })).toBeVisible();
  const title = row.getByText('Save the cart between visits');
  // Not cut short: the title has a line of its own, under the ID and status.
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const tagBox = (await row.getByText('Blocked', { exact: true }).boundingBox())!;
  expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(tagBox.y + tagBox.height - 1);
  await testInfo.attach('A decision’s blocked task', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });

  // The task's own page says so beside the status in Properties.
  await row.click();
  await expect(page).toHaveURL(/ACME-1$/);
  await expect(
    page.getByTestId('status-chip').locator('xpath=../..').getByText('Blocked', { exact: true }),
  ).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('a new task can be added and cancelled without a keyboard', async ({ page }) => {
  await openCheckout(page);
  await page.getByRole('button', { name: 'Add task to Todo' }).click();
  await expect(page.getByPlaceholder('Task title')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add task', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByPlaceholder('Task title')).toBeHidden();
});

test('delete asks first, so one tap deletes nothing', async ({ page }) => {
  await openCheckout(page);
  await page.getByRole('button', { name: 'Delete' }).click();
  // Nothing was sent: the recording has no delete, so one would fail the test.
  const question = page.getByRole('group', { name: 'Delete this project?' });
  await expect(question).toBeVisible();
  await expectNoSidewaysScroll(page);
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toBeHidden();
});

test('settings opened from their address show the workspace', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/settings/general`);
  await expect(page.locator('main input').first()).toHaveValue('Acme');
});

for (const target of ['PROJECT', 'TASK'] as const) {
  test(`drops an attachment on the ${target === 'PROJECT' ? 'project page' : 'task Graph tab'} and keeps its preview`, async ({
    page,
    context,
  }, testInfo) => {
    if (target === 'PROJECT') await openCheckout(page);
    else {
      await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1/graph`);
      await expect(page.getByTestId('task-graph')).toBeVisible();
    }
    const image = await page.screenshot();
    const staged = `${PHONE_BACKEND_ORIGIN}/test-upload`;
    const requests: string[] = [];
    let member = true;
    let authorization: string | null = null;
    let finishPut!: () => void;
    const pendingPut = new Promise<void>((resolve) => {
      finishPut = resolve;
    });
    let finishGet!: () => void;
    const pendingGet = new Promise<void>((resolve) => {
      finishGet = resolve;
    });
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'authorization, content-type',
      'Access-Control-Allow-Methods': 'POST, PUT, OPTIONS',
    };
    await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON();
      if (body.query?.includes('prepareAttachmentUpload')) {
        requests.push(body.variables.targetType);
        return route.fulfill({
          headers,
          json: {
            data: {
              prepareAttachmentUpload: {
                uploadId: 'test-upload',
                uploadUrl: staged,
                requiredHeaders: { contentType: 'image/png' },
              },
            },
          },
        });
      }
      if (body.query?.includes('finalizeAttachmentUpload')) {
        requests.push(body.variables.uploadId);
        return route.fulfill({
          headers,
          json: { data: { finalizeAttachmentUpload: { id: 'test-image' } } },
        });
      }
      return route.fallback();
    });
    await page.route(staged, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      await pendingPut;
      await route.fulfill({ status: 200, headers });
    });
    await page.route(`${PHONE_BACKEND_ORIGIN}/attachments/test-image`, async (route) => {
      await pendingGet;
      authorization = await route.request().headerValue('authorization');
      if (!member || !authorization?.startsWith('Bearer '))
        return route.fulfill({ status: 404, headers });
      await route.fulfill({
        headers: {
          ...headers,
          'Access-Control-Expose-Headers': 'Content-Disposition',
          'Content-Disposition': 'inline; filename="checkout-design.png"',
        },
        contentType: 'image/png',
        body: image,
      });
    });
    try {
      const transfer = await page.evaluateHandle((base64) => {
        const data = new DataTransfer();
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        data.items.add(new File([bytes], 'checkout-design.png', { type: 'image/png' }));
        return data;
      }, image.toString('base64'));
      const destination =
        target === 'PROJECT'
          ? page.getByRole('heading', { name: 'Checkout', exact: true })
          : page.getByTestId('task-graph');
      await destination.dispatchEvent('dragenter', { dataTransfer: transfer });
      await expect(page.getByText('Drop to attach 1 file')).toBeVisible();
      await destination.dispatchEvent('drop', { dataTransfer: transfer });
      const progress = page.getByRole('progressbar', { name: 'Uploading checkout-design.png' });
      await expect(progress).toBeVisible();
      await progress.scrollIntoViewIfNeeded();
      await expectNoSidewaysScroll(page);
      await testInfo.attach(`${target} attachment upload`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      const local = await page
        .getByRole('img', { name: 'checkout-design.png' })
        .getAttribute('src');
      expect(local).toMatch(/^blob:/);
      finishPut();
      const preview = page
        .getByTestId('attachment-test-image')
        .getByRole('img', { name: 'checkout-design.png' });
      await expect(preview).toHaveAttribute('src', local!);
      await expect(preview).toBeVisible();
      expect(requests).toEqual([target, 'test-upload']);
      finishGet();
      await expect(preview).not.toHaveAttribute('src', local!);

      if (target === 'TASK') {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.getByRole('button', { name: 'Open checkout-design.png' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Copy link' }).click();
        const readClipboard = () => page.evaluate(() => navigator.clipboard.readText());
        await expect.poll(readClipboard).toBe(`${PHONE_ORIGIN}/_attachments/test-image`);
        const url = await readClipboard();
        authorization = null;
        await page.goto(url);
        await expect(page.getByRole('img', { name: 'checkout-design.png' })).toBeVisible();
        expect(authorization).toMatch(/^Bearer /);
        await expect(page.getByRole('button', { name: 'Download' })).toBeEnabled();
        member = false;
        await page.reload();
        await expect(page.getByRole('alert')).toHaveText('Attachment unavailable.');
        await expect(page.getByRole('img')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Download' })).toHaveCount(0);
      }
    } finally {
      finishPut();
      finishGet();
    }
  });
}

test('keeps valid files in an answer when another dropped file is rejected', async ({ page }) => {
  await page.goto(`${PHONE_ORIGIN}/acme/decisions/ACME-D1`);
  const answer = page.getByRole('textbox', { name: 'Add a note (optional)' });
  await expect(answer).toBeVisible();
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['accepted'], 'notes.txt'));
    data.items.add(new File(['rejected'], 'notes.exe'));
    return data;
  });
  await answer.dispatchEvent('dragenter', { dataTransfer: transfer });
  await expect(page.getByText('To your answer')).toBeVisible();
  await answer.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'notes.exe' })).toBeVisible();
});
