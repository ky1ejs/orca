import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const PAGE = `${E2E_ORIGIN}/e2e/collapsible-description/`;
const REM = 16;

const height = (locator: Locator) => locator.evaluate((el) => el.getBoundingClientRect().height);

async function open(page: Page, width: number, theme: 'light' | 'dark' = 'light') {
  await page.emulateMedia({ colorScheme: theme });
  // A browser attached over CDP keeps one page across tests, so set the size each time.
  await page.setViewportSize({ width, height: 900 });
  await page.goto(PAGE);
  await expect(page.getByTestId('long').getByTestId('markdown-renderer')).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
  test(`a long description shows its first lines and opens with Show more, in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    await open(page, 1100, theme);
    const section = page.getByTestId('long');
    const frame = section.getByTestId('collapsible-content');
    const content = section.getByTestId('markdown-renderer');

    // Collapsed to 18rem, so the rest of the page sits right under it.
    await expect(frame).toHaveAttribute('data-collapsed', 'true');
    expect(await height(frame)).toBeCloseTo(18 * REM, 0);
    const fullHeight = await height(content);
    expect(fullHeight).toBeGreaterThan(24 * REM);
    const after = section.getByTestId('after-long');
    const gap = await after.evaluate(
      (el, frameEl) => el.getBoundingClientRect().top - frameEl!.getBoundingClientRect().bottom,
      await frame.elementHandle(),
    );
    expect(gap).toBeLessThan(4 * REM);
    await testInfo.attach(`collapsed-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await section.getByRole('button', { name: 'Show more' }).click();
    await expect(frame).toHaveAttribute('data-collapsed', 'false');
    expect(await height(frame)).toBeCloseTo(fullHeight, 0);
    await testInfo.attach(`expanded-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await section.getByRole('button', { name: 'Show less' }).click();
    await expect(frame).toHaveAttribute('data-collapsed', 'true');
    expect(await height(frame)).toBeCloseTo(18 * REM, 0);
  });
}

test('a short description shows in full, with no button', async ({ page }) => {
  await open(page, 1100);
  const section = page.getByTestId('short');
  await expect(section.getByTestId('collapsible-content')).toHaveAttribute(
    'data-collapsed',
    'false',
  );
  await expect(section.getByRole('button')).toHaveCount(0);
});

test('a phone shows fewer lines', async ({ page }) => {
  await open(page, 375);
  const frame = page.getByTestId('long').getByTestId('collapsible-content');
  await expect(frame).toHaveAttribute('data-collapsed', 'true');
  expect(await height(frame)).toBeCloseTo(12 * REM, 0);
});

test('a link reached below the cut opens the description', async ({ page }) => {
  await open(page, 1100);
  const section = page.getByTestId('long');
  await section.getByRole('link', { name: 'design doc' }).focus();
  await expect(section.getByTestId('collapsible-content')).toHaveAttribute(
    'data-collapsed',
    'false',
  );
  await expect(section.getByRole('link', { name: 'design doc' })).toBeInViewport();
});

test('Show less brings a description scrolled out of view back', async ({ page }) => {
  await open(page, 1100);
  const section = page.getByTestId('long');
  const frame = section.getByTestId('collapsible-content');
  await section.getByRole('button', { name: 'Show more' }).click();
  const less = section.getByRole('button', { name: 'Show less' });
  await less.scrollIntoViewIfNeeded();
  expect(await frame.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(0);
  await less.click();
  const top = await frame.evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(0);
});

test("a task's Show more opens the text, not the editor, and stays open after an edit", async ({
  page,
}) => {
  await open(page, 1100);
  const section = page.getByTestId('task');
  const frame = section.getByTestId('collapsible-content');
  await expect(frame).toHaveAttribute('data-collapsed', 'true');

  await section.getByRole('button', { name: 'Show more' }).click();
  await expect(frame).toHaveAttribute('data-collapsed', 'false');
  await expect(section.getByRole('textbox')).toHaveCount(0);

  // Clicking the text still opens the editor, and closing it keeps the text open.
  await section.getByText('Cut the steps between the cart').click();
  const editor = section.getByRole('textbox');
  await expect(editor).toBeVisible();
  await editor.press('Escape');
  await expect(section.getByTestId('collapsible-content')).toHaveAttribute(
    'data-collapsed',
    'false',
  );
});

test("a task's border lights up when its text has focus, not its Show more", async ({ page }) => {
  await open(page, 1100);
  // Without transitions the computed colour is the end state at once.
  await page.addStyleTag({ content: '* { transition: none !important; }' });
  const card = page.getByTestId('task').getByTestId('task-description');
  const border = () => card.evaluate((el) => getComputedStyle(el).borderTopColor);
  // Keep the pointer off the card, whose hover lights the border too.
  await page.mouse.move(0, 0);
  const resting = await border();

  await page.getByTestId('task').getByRole('button', { name: 'Show more' }).focus();
  expect(await border()).toBe(resting);

  await card.locator('[role="button"]').first().focus();
  expect(await border()).not.toBe(resting);
});
