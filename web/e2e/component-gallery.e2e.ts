import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const gallery = `${E2E_ORIGIN}/e2e/component-gallery/`;

test('SectionHeading titles are semibold and counts stay regular', async ({ page }) => {
  await page.goto(gallery);

  for (const theme of ['Dark', 'Light']) {
    const panel = page.getByRole('region', { name: theme });
    for (const [title, count] of [
      ['Attachments', '2'],
      ['Related tasks', '3'],
    ]) {
      const heading = panel.getByRole('heading', { name: `${title} ${count}`, exact: true });
      await expect(heading.getByText(title, { exact: true })).toHaveCSS('font-weight', '600');
      await expect(heading.getByText(count, { exact: true })).toHaveCSS('font-weight', '400');
    }
  }
});

for (const width of [1440, 375]) {
  test(`Fathom gallery at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    test.skip(process.platform !== 'linux', 'The screenshot baselines use Linux Chromium.');
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    // The app fonts come from CDNs. Use Chromium's local fallbacks so the
    // same baseline works offline and when the font service is slow.
    await page.route(/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/, (route) =>
      route.abort(),
    );
    try {
      await page.goto(gallery);
      await page.addStyleTag({
        content: ':root { --font-sans: "Liberation Sans"; --font-mono: "Liberation Mono"; }',
      });
      const dark = page.getByRole('region', { name: 'Dark' });
      const light = page.getByRole('region', { name: 'Light' });
      await expect(dark.getByRole('button', { name: 'Start loop' })).toBeVisible();
      await expect(light.getByRole('button', { name: 'Start loop' })).toBeVisible();
      await expect(light).not.toHaveCSS(
        'background-color',
        await dark.evaluate((panel) => getComputedStyle(panel).backgroundColor),
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const darkPrimary = dark.getByRole('button', { name: 'Start loop' });
      const lightPrimary = light.getByRole('button', { name: 'Start loop' });
      await expect(lightPrimary).not.toHaveCSS(
        'background-color',
        await darkPrimary.evaluate((button) => getComputedStyle(button).backgroundColor),
      );
      async function capture(name: string) {
        await expect(page).toHaveScreenshot(`${name}.png`, {
          fullPage: true,
          maxDiffPixelRatio: 0.002,
        });
        await testInfo.attach(name, {
          body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
          contentType: 'image/png',
        });
      }

      for (const [theme, panel] of [
        ['dark', dark],
        ['light', light],
      ] as const) {
        const prefix = `fathom-${width}-${theme}`;
        await page.mouse.move(0, 0);
        await panel.getByRole('button', { name: 'File actions' }).press('ArrowDown');
        await expect(panel.getByRole('menuitem', { name: 'Download' })).toBeFocused();
        await capture(prefix);
        await page.keyboard.press('Escape');

        const primary = panel.getByRole('button', { name: 'Start loop' });
        const secondary = panel.getByRole('button', { name: 'Attach files' });
        await primary.press('Tab');
        await expect(secondary).toBeFocused();
        await expect(secondary).toHaveCSS('outline-width', '2px');
        await primary.hover();
        await capture(`${prefix}-buttons`);

        const title = panel.getByRole('textbox', { name: 'Title' });
        await panel.getByRole('button', { name: 'File actions' }).press('Tab');
        await expect(title).toBeFocused();
        await expect(title).toHaveCSS('outline-width', '2px');
        await secondary.hover();
        await capture(`${prefix}-field-focus`);

        await title.hover();
        await panel.getByRole('button', { name: 'Assignee' }).press('ArrowDown');
        await expect(panel.getByRole('option', { name: 'Nobody' })).toBeFocused();
        await capture(`${prefix}-select`);
        await page.keyboard.press('Escape');

        await panel.getByRole('button', { name: 'Open dialog' }).press('Enter');
        await expect(panel.getByRole('dialog', { name: 'Attach files' })).toBeVisible();
        await capture(`${prefix}-dialog`);
        await page.keyboard.press('Escape');

        const pending = panel.getByRole('group', { name: 'Remove for everyone?' });
        const failure = panel.getByRole('group', { name: 'Remove the archived notes?' });
        await pending.getByRole('button', { name: 'Remove', exact: true }).press('Enter');
        await failure.getByRole('button', { name: 'Remove notes' }).press('Enter');
        await expect(pending.getByRole('button', { name: 'Removing…' })).toBeDisabled();
        await expect(failure.getByRole('alert')).toContainText('Try again');
        await capture(`${prefix}-confirmation`);
        await panel.getByRole('button', { name: 'Finish removal' }).press('Enter');
        await failure.getByRole('button', { name: 'Cancel' }).press('Enter');
      }
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}

test('buttons expose labels, focus, disabled and busy states without resizing', async ({
  page,
}) => {
  await page.goto(gallery);
  const dark = page.getByRole('region', { name: 'Dark' });
  const main = dark.getByRole('button', { name: 'Start loop' });
  await page.keyboard.press('Tab');
  await expect(main).toBeFocused();
  await expect(main).toHaveCSS('outline-width', '2px');
  const idleColor = await main.evaluate((button) => getComputedStyle(button).backgroundColor);
  await main.hover();
  await expect(main).not.toHaveCSS('background-color', idleColor);
  const download = dark.getByRole('button', { name: 'Download', exact: true });
  await expect(download).toHaveAttribute('title', 'Download');
  await download.press('Enter');
  await expect(dark.getByRole('status').filter({ hasText: 'Download' })).toBeVisible();
  await expect(dark.getByRole('button', { name: 'Disabled' })).toBeDisabled();
  const busy = dark.getByRole('button', { name: 'Saving…' });
  await expect(busy).toBeDisabled();
  await expect(busy).toHaveAttribute('aria-busy', 'true');
  const width = await busy.evaluate((button) => button.getBoundingClientRect().width);
  await busy.evaluate((button) => {
    const [idle, saving] = button.children;
    idle.classList.remove('invisible');
    idle.removeAttribute('aria-hidden');
    saving.classList.add('invisible');
    saving.setAttribute('aria-hidden', 'true');
  });
  await expect(dark.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(
    await busy
      .page()
      .getByRole('region', { name: 'Dark' })
      .getByRole('button', { name: 'Save' })
      .evaluate((button) => button.getBoundingClientRect().width),
  ).toBe(width);
});

test('action menu handles navigation, selection, dismissal and focus return', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(gallery);
  const light = page.getByRole('region', { name: 'Light' });
  const trigger = light.getByRole('button', { name: 'File actions' });
  const menu = light.getByRole('menu', { name: 'File actions' });
  const download = menu.getByRole('menuitem', { name: 'Download' });
  const copy = menu.getByRole('menuitem', { name: 'Copy link' });
  const remove = menu.getByRole('menuitem', { name: 'Remove' });
  await trigger.press('ArrowDown');
  await expect(download).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const menuBox = (await menu.boundingBox())!;
  const triggerBox = (await trigger.boundingBox())!;
  expect(menuBox.y - (triggerBox.y + triggerBox.height)).toBe(4);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(375);
  await page.keyboard.press('ArrowDown');
  await expect(copy).toBeFocused();
  await page.keyboard.press('End');
  await expect(remove).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(download).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(remove).toBeFocused();
  await page.keyboard.press('Home');
  await expect(download).toBeFocused();
  await page.keyboard.press('c');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(light.getByRole('status').filter({ hasText: 'Copy link' })).toBeVisible();
  await trigger.press('ArrowUp');
  await expect(remove).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(menu).toBeVisible();
  await light.getByRole('heading', { name: 'Menu', exact: true }).click();
  await expect(menu).toBeHidden();
  await trigger.press('Enter');
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await expect(light.getByRole('textbox', { name: 'Title' })).toBeFocused();
});

test('menus work without Array.toSorted and keep initial keyboard focus in view', async ({
  page,
}) => {
  await page.addInitScript(() => Reflect.deleteProperty(Array.prototype, 'toSorted'));
  await page.setViewportSize({ width: 375, height: 500 });
  await page.goto(gallery);
  const light = page.getByRole('region', { name: 'Light' });
  const trigger = light.getByRole('button', { name: 'File actions' });
  await trigger.evaluate((button) => {
    window.scrollBy(0, button.getBoundingClientRect().bottom - window.innerHeight + 5);
  });
  const triggerBox = (await trigger.boundingBox())!;
  expect(Math.abs(triggerBox.y + triggerBox.height - 495)).toBeLessThanOrEqual(1);
  await trigger.press('ArrowDown');

  const firstItem = light.getByRole('menuitem', { name: 'Download' });
  await expect(firstItem).toBeFocused();
  await expect(firstItem).toBeInViewport({ ratio: 1 });
});

test('Escape reveals the select trigger after scrolling through options', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 500 });
  await page.goto(`${gallery}?long-select`);
  const select = page
    .getByRole('region', { name: 'Dark' })
    .getByRole('button', { name: 'Assignee' });
  await select.press('ArrowDown');
  await page.keyboard.press('End');
  await expect(page.getByRole('option', { name: 'Person 38' })).toBeFocused();
  await expect(select).not.toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(select).toBeFocused();
  await expect(select).toBeInViewport({ ratio: 1 });
});

test('fields support editing, selection, disabled, saving and error feedback', async ({ page }) => {
  await page.goto(gallery);
  const dark = page.getByRole('region', { name: 'Dark' });
  const title = dark.getByRole('textbox', { name: 'Title' });
  await expect(title).toHaveAttribute('placeholder', 'Untitled task');
  await title.press('A');
  await expect(title).toHaveValue('A');
  const limit = dark.getByRole('spinbutton', { name: 'Review limit' });
  await limit.press('ArrowUp');
  await expect(limit).toHaveValue('4');
  const date = dark.getByLabel('Due date');
  await expect(date).toHaveValue('2026-12-31');
  await date.press('ArrowUp');
  await expect(date).not.toHaveValue('2026-12-31');
  await expect(date).not.toHaveValue('');
  const select = dark.getByRole('button', { name: 'Assignee' });
  await expect(select).toHaveText('Nobody');
  await expect(select).toHaveAccessibleDescription('Nobody');
  await select.press('Space');
  const list = dark.getByRole('listbox', { name: 'Assignee' });
  await expect(list.getByRole('option', { name: 'Nobody' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('r');
  await page.keyboard.press('Enter');
  await expect(select).toHaveText('Robin');
  await expect(select).toHaveAccessibleDescription('Robin');
  await select.press('ArrowDown');
  await expect(list.getByRole('option', { name: 'Robin' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(list.getByRole('option', { name: 'Robin' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(select).toBeFocused();
  await expect(dark.getByRole('textbox', { name: 'Status' })).toBeDisabled();
  await expect(dark.getByRole('textbox', { name: 'Project' })).toHaveAccessibleDescription(
    'Saving…',
  );
  const invalid = dark.getByRole('textbox', { name: 'Branch' });
  await expect(invalid).toHaveAttribute('aria-invalid', 'true');
  await expect(invalid).toHaveAccessibleDescription('Branch names cannot include spaces.');
});

test('property fields and section headings support keyboard editing and remembered disclosure', async ({
  page,
}) => {
  await page.goto(gallery);
  const dark = page.getByRole('region', { name: 'Dark' });
  const status = dark.getByRole('button', { name: 'Status' });
  await status.press('ArrowDown');
  await expect(dark.getByRole('option', { name: 'In review' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(status).toHaveText('Merged');
  await page.keyboard.press('Tab');
  await expect(dark.getByRole('textbox', { name: 'Priority' })).toBeFocused();

  const attachments = dark.getByRole('button', { name: 'Attachments 2' });
  const subtasks = dark.getByRole('button', { name: 'Sub-tasks 4' });
  await expect(attachments).toHaveAttribute('aria-expanded', 'true');
  await expect(subtasks).toHaveAttribute('aria-expanded', 'false');
  await attachments.press('Enter');
  await subtasks.press('Space');
  await page.reload();
  await expect(attachments).toHaveAttribute('aria-expanded', 'false');
  await expect(dark.getByText('Two files attached to this review.')).toBeHidden();
  await expect(subtasks).toHaveAttribute('aria-expanded', 'true');
  await expect(dark.getByText('Draft, review, revise and merge.')).toBeVisible();
  await expect(dark.getByRole('heading', { name: 'Related tasks 3', exact: true })).toBeVisible();
  await expect(dark.getByRole('button', { name: 'Related tasks' })).toHaveCount(0);
});

test('bands, stage bars and option cards expose actions, stages and radio state', async ({
  page,
}) => {
  await page.goto(gallery);
  const dark = page.getByRole('region', { name: 'Dark' });
  await expect(dark.getByText('Moving', { exact: true })).toBeVisible();
  await dark.getByRole('button', { name: 'Yes, allow' }).press('Enter');
  await expect(dark.getByText('Review limit increased')).toBeVisible();
  await dark.getByRole('button', { name: 'Keep limit' }).press('Space');
  await expect(dark.getByText('Review limit kept')).toBeVisible();
  const waiting = dark.getByRole('img', { name: 'Stage: In review (waiting on you)', exact: true });
  await expect(waiting.getByText('Waiting on you', { exact: true })).toBeVisible();
  const moving = dark.getByRole('img', { name: 'Stage: In review', exact: true });
  await expect(moving.getByText('Waiting on you', { exact: true })).toHaveCount(0);
  const darkBand = dark
    .getByText('Allow up to three more reviews?', { exact: true })
    .locator('../..');
  const lightBand = page
    .getByRole('region', { name: 'Light' })
    .getByText('Allow up to three more reviews?', { exact: true })
    .locator('../..');
  await expect(lightBand).not.toHaveCSS(
    'background-color',
    await darkBand.evaluate((band) => getComputedStyle(band).backgroundColor),
  );
  await expect(
    dark.getByRole('img', { name: 'Stage: In review', exact: true }),
  ).not.toHaveAttribute('tabindex');
  const start = dark.getByRole('radio', { name: 'Yes, start as drafted' });
  const change = dark.getByRole('radio', { name: 'No, change something first' });
  await expect(start).toBeChecked();
  await expect(dark.getByRole('radio', { name: 'Pause the review' })).toBeDisabled();
  await expect(start).toHaveAccessibleDescription('Recommended: Nothing else waits');
  await start.press('ArrowDown');
  await expect(change).toBeChecked();
  await expect(change).toBeFocused();
  await expect(start).not.toBeChecked();
});

test('long option text stays inside the card at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${gallery}?long-option`);
  await expect(page.getByRole('radio', { name: 'x'.repeat(300) }).first()).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('file previews, menus and upload recovery are keyboard accessible', async ({ page }) => {
  await page.goto(gallery);
  const dark = page.getByRole('region', { name: 'Dark' });
  const open = dark.getByRole('button', { name: 'Open review-board.png' });
  await open.press('Enter');
  await expect(dark.getByRole('dialog', { name: 'Review board' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  const tileActions = dark.getByRole('button', { name: 'Actions for review-board.png' });
  await open.press('Tab');
  await expect(tileActions).toBeFocused();
  await tileActions.press('ArrowDown');
  await expect(dark.getByRole('menuitem', { name: 'Download' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dark.getByText('Board downloaded')).toBeVisible();
  await expect(
    dark.getByRole('progressbar', { name: 'Uploading phone-queue.png' }),
  ).toHaveAttribute('aria-valuenow', '60');
  await expect(dark.getByText('Upload timed out.')).toBeVisible();
  // The upload progress and decorative drop slot don't interrupt tab order.
  await tileActions.press('Tab');
  await expect(dark.getByRole('button', { name: 'Retry' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dark.getByText('Retry requested')).toBeVisible();
  await dark.getByRole('button', { name: 'Dismiss' }).press('Space');
  await expect(dark.getByText('Failed upload dismissed')).toBeVisible();

  await dark.getByRole('button', { name: 'Download review-notes.md' }).press('Enter');
  await expect(dark.getByText('Notes downloaded')).toBeVisible();
  const rowActions = dark.getByRole('button', { name: 'Actions for review-notes.md' });
  await rowActions.press('ArrowDown');
  await expect(dark.getByRole('menuitem', { name: 'Download' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dark.getByRole('menuitem', { name: 'Copy link' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rowActions).toBeFocused();
  await expect(dark.getByText('Link copied')).toBeVisible();
});

test('inline confirmation offers a keyboard-safe exit', async ({ page }) => {
  await page.goto(gallery);
  const dark = page.getByRole('region', { name: 'Dark' });
  const trigger = dark.getByRole('button', { name: 'Delete draft' });
  await trigger.press('Enter');
  await expect(
    dark.getByRole('group', { name: 'Remove the draft?' }).getByRole('button', { name: 'Cancel' }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(dark.getByText('Draft deleted')).toBeHidden();
  await trigger.press('Space');
  await page.keyboard.press('Shift+Tab');
  await expect(dark.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(trigger).toBeFocused();
  await expect(dark.getByText('Draft deleted')).toBeVisible();
});

test('modal focus stays inside the dialog and returns to the opener', async ({ page }) => {
  await page.goto(gallery);
  const light = page.getByRole('region', { name: 'Light' });
  const opener = light.getByRole('button', { name: 'Open dialog' });
  await opener.press('Enter');
  const dialog = light.getByRole('dialog', { name: 'Attach files' });
  const close = dialog.getByRole('button', { name: 'Close dialog' });
  const done = dialog.getByRole('button', { name: 'Done' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(done).toBeFocused();
  await page.keyboard.press('Tab');
  // Chromium includes its own address bar in native dialog tab navigation.
  // Focus must stay inside the modal whenever it is in the document.
  expect(
    await dialog.evaluate((node) =>
      [document.body, node, ...node.querySelectorAll('*')].includes(document.activeElement!),
    ),
  ).toBe(true);
  await done.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('an open modal locks the document while leaving its own content scrollable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${gallery}?long-dialog`);
  const dark = page.getByRole('region', { name: 'Dark' });
  const opener = dark.getByRole('button', { name: 'Open dialog' });
  await opener.click();
  const dialog = dark.getByRole('dialog', { name: 'Attach files' });
  await expect(dialog).toBeVisible();
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(scrollY).toBeGreaterThan(0);

  await page.mouse.move(2, 2);
  await page.mouse.wheel(0, 600);
  await expect(page.locator('html')).toHaveCSS('overflow-y', 'hidden');
  await dialog.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => dialog.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await page.mouse.move(2, 2);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollY);
});
