import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const PAGE = `${E2E_ORIGIN}/e2e/decisions/`;

const SYNC = 'Which sync engine should the mail client use?';
const BETA = 'Ship the beta to TestFlight this week?';

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`decision queue reading and scrolling at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 530 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${PAGE}?longQueue#/orca/decisions`);
      const detail = page.getByTestId('decision-detail');
      const pane = page.getByRole('region', { name: 'Selected decision' });
      const queue = page.getByRole('complementary', { name: 'Decision queue' });
      const title = detail.getByRole('heading', { level: 1 });
      const rows = page.getByTestId('queue-decision').filter({ visible: true });
      await expect(title).toHaveText(SYNC);
      await expect(
        detail.getByText('The offline queue has to replay', { exact: false }),
      ).toHaveCount(1);
      const background = detail.getByRole('region', { name: 'Background' });
      await expect(background).toBeVisible();
      await expect(background.locator('strong')).toHaveText('every');
      const capture = info.outputPath(`queue-${width}-${theme}.png`);
      await page.screenshot({ path: capture });
      await info.attach(`Decision queue at ${width}px in ${theme}`, {
        path: capture,
        contentType: 'image/png',
      });

      if (width === 375) {
        await page.locator('summary').filter({ hasText: '27 decisions left' }).click();
      }
      await expect(rows).toHaveCount(27);
      await expect(rows.first()).toContainText(SYNC);
      await expect(rows.first()).toHaveAttribute('aria-current', 'true');
      await expect(rows.first()).toHaveAccessibleName(/Orca.*Asked by.*Raised.*6 tasks held up/);
      await expect(rows.last()).toHaveAccessibleName(/Pillar.*Raised.*No tasks held up/);
      await expect(rows.last()).not.toContainText('Asked by');
      const sort = page.getByLabel('Sort by');
      await sort.selectOption({ label: 'Newest first' });
      await expect(rows.first()).toContainText('What should we call the tracker?');
      await expect(rows.nth(2)).toHaveAttribute('aria-current', 'true');
      await expect(title).toHaveText(SYNC);
      await sort.selectOption({ label: 'Most blocked tasks' });
      await expect(rows.first()).toHaveAttribute('aria-current', 'true');

      const top = (element: HTMLElement) => element.scrollTop;
      if (width === 1440) {
        await rows.last().focus();
        await expect.poll(() => queue.evaluate(top)).toBeGreaterThan(0);
        expect(await pane.evaluate(top)).toBe(0);
        await rows.last().press('Enter');
        await expect(title).toHaveText(/A long decision/);
        await rows.first().focus();
        await rows.first().press('Enter');
        await expect(title).toHaveText(SYNC);
        await pane.focus();
        await page.keyboard.press('PageDown');
        await expect.poll(() => pane.evaluate(top)).toBeGreaterThan(0);
        expect(await queue.evaluate(top)).toBe(0);
        await rows.nth(1).click();
        await expect(title).toHaveText(BETA);
        await expect.poll(() => pane.evaluate(top)).toBe(0);
        await expect(title).toBeInViewport();
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
      } else {
        await rows.last().click();
        await expect(title).toHaveText(/A long decision/);
        await expect(rows).toHaveCount(0);
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        expect(await queue.evaluate(top)).toBe(0);
        expect(await pane.evaluate(top)).toBe(0);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
    });
  }
}

for (const [width, height] of [
  [1440, 300],
  [768, 420],
]) {
  test(`jumping to the answer shows the first choice at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${PAGE}?longQueue#/orca/decisions/ORCA-D1`);
    const shortcut = page.getByRole('button', { name: 'Go to your answer' });
    const controls = page.getByRole('region', { name: 'Answer controls' });
    await shortcut.focus();
    await shortcut.press('Enter');

    await expect(controls).toBeFocused();
    await expect(controls.getByRole('heading', { name: 'Your answer' })).toBeInViewport({
      ratio: 1,
    });
    await expect(controls.locator('label').filter({ hasText: 'Gmail history API' })).toBeInViewport(
      {
        ratio: 1,
      },
    );
    await page.keyboard.press('Tab');
    await expect(
      controls.getByRole('radio', { name: 'Local queue with IMAP fallback' }),
    ).toBeFocused();
  });
}

test('changing sort keeps a linked decision and draft, advances in that order and supports Undo', async ({
  page,
}) => {
  await page.goto(`${PAGE}#/orca/decisions/ORCA-D1`);
  const detail = page.getByTestId('decision-detail');
  const note = detail.getByRole('textbox', { name: 'Add a note (optional)' });
  await detail.getByRole('button', { name: 'Go to your answer' }).click();
  await expect(detail.getByRole('radiogroup')).toBeInViewport();
  await note.fill('Keep the offline queue.');
  await detail
    .getByRole('region', { name: 'Answer controls' })
    .locator('input[type=file]')
    .setInputFiles({
      name: 'sort-draft.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Draft attachment'),
    });
  const sort = page.getByLabel('Sort by');
  await sort.selectOption({ label: 'Newest first' });
  await expect(note).toHaveValue('Keep the offline queue.');
  await expect(detail.getByText('sort-draft.txt')).toBeVisible();
  await expect(page).toHaveURL(/ORCA-D1$/);
  // Remove the draft file because the composited fake server has no upload endpoint.
  await detail.getByRole('button', { name: 'Remove sort-draft.txt' }).click();
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(
    'What should we call the tracker?',
  );
  await expect(sort).toHaveValue('newest');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
  await expect(sort).toHaveValue('newest');
});

test('answers open the next decision, undo reopens a selected answer, and skips return on request', async ({
  page,
}) => {
  await page.goto(`${PAGE}#/orca/decisions`);
  const detail = page.getByTestId('decision-detail');
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(BETA);
  await expect(detail.getByText('Install the beta.')).toBeVisible();
  await expect(detail.getByRole('radio')).toHaveCount(0);
  await detail.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(
    'What should we call the tracker?',
  );
  expect(await detail.locator('input[type=radio]:checked').count()).toBe(0);
  await detail.getByRole('button', { name: 'Come back to this' }).click();
  await expect(page.getByRole('heading', { name: 'Decisions saved for later' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume skipped decisions' }).click();
  await detail.getByText('None of these', { exact: true }).click();
  const record = detail.getByRole('button', { name: 'Answer and open next' });
  await expect(record).toBeDisabled();
  await detail.getByLabel('Add a note (required)').fill('Give it another week.');
  await record.click();
  await expect(page.getByRole('heading', { name: 'You’re all caught up' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(3);
  const firstReceipt = page
    .getByRole('list', { name: 'Answers recorded' })
    .getByRole('listitem')
    .filter({ hasText: SYNC });
  await firstReceipt.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
  await expect(detail.getByTestId('decision-earlier-answers')).toContainText('Kyle chose B');
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await page.getByRole('button', { name: 'See your to-dos' }).click();
  await expect(page.getByRole('heading', { name: 'My Tasks' })).toBeVisible();
});

test('an acknowledged Undo stays visible across selection and shows the earlier answer and edits', async ({
  page,
}) => {
  await page.goto(`${PAGE}?acknowledged&changed#/orca/decisions/ORCA-D1`);
  const detail = page.getByTestId('decision-detail');
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/The asker has already acknowledged/)).toBeVisible();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(BETA);
  await page
    .getByTestId('decisions-waiting-on-you')
    .getByRole('button', { name: /What should we call the tracker/ })
    .click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(
    'What should we call the tracker?',
  );
  await expect(page.getByText(/The asker has already acknowledged/)).toBeVisible();
  await page.getByRole('button', { name: 'Reopen anyway' }).click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
  await expect(detail.getByTestId('decision-earlier-answers')).toContainText('Kyle chose B');
  await expect(detail.getByText(/changed the background and options/)).toBeVisible();
});

test('a reopened decision summarizes blocker-only edits by kind', async ({ page }) => {
  await page.goto(`${PAGE}?changedBlockers#/orca/decisions/ORCA-D1`);
  const detail = page.getByTestId('decision-detail');
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(detail.getByTestId('decision-earlier-answers')).toBeVisible();
  await expect(
    detail.getByText(/changed the blocked tasks and blocked projects since/),
  ).toBeVisible();
});

test('finishing an answer keeps a different decision that the decider opened in the meantime', async ({
  page,
}) => {
  await page.goto(`${PAGE}?slowAnswer#/orca/decisions`);
  await page.getByRole('button', { name: 'Answer and open next' }).click();
  await page.getByRole('button', { name: /What should we call the tracker/ }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('finish-test-answer')));
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  await expect(page.getByTestId('decision-detail').getByRole('heading', { level: 1 })).toHaveText(
    'What should we call the tracker?',
  );
});

test('finishing a delayed answer advances past a decision skipped in the meantime', async ({
  page,
}) => {
  await page.goto(`${PAGE}?slowAnswer#/orca/decisions`);
  const detail = page.getByTestId('decision-detail');
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await page.getByRole('button', { name: /Ship the beta to TestFlight/ }).click();
  await detail.getByRole('button', { name: 'Come back to this' }).click();
  await page.getByRole('button', { name: /Which sync engine/ }).click();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
  await page.evaluate(() => window.dispatchEvent(new Event('finish-test-answer')));
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(
    'What should we call the tracker?',
  );
});

test('a live rank change keeps the active decision and its draft', async ({ page }) => {
  await page.goto(`${PAGE}#/orca/decisions`);
  const detail = page.getByTestId('decision-detail');
  await detail.getByRole('textbox', { name: 'Add a note (optional)' }).fill('Keep this draft.');
  await detail
    .locator('[data-file-composer] input[type=file]')
    .first()
    .setInputFiles({
      name: 'draft.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Draft attachment'),
    });
  await page.evaluate(() => window.dispatchEvent(new Event('rank-test-queue')));
  const rows = page.getByTestId('decisions-waiting-on-you').getByTestId('queue-decision');
  await expect(rows.first()).toContainText('Newly ranked decision');
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
  await expect(detail.getByRole('textbox', { name: 'Add a note (optional)' })).toHaveValue(
    'Keep this draft.',
  );
  await expect(detail.getByText('draft.txt')).toBeVisible();
});

test('clicking the active ranked decision preserves its draft and selection', async ({ page }) => {
  await page.goto(`${PAGE}#/orca/decisions`);
  const detail = page.getByTestId('decision-detail');
  const option = detail.getByRole('radio', { name: 'None of these' });
  await detail.getByText('None of these', { exact: true }).click();
  const note = detail.getByRole('textbox', { name: 'Add a note (required)' });
  await note.fill('Keep this draft.');
  await detail
    .locator('[data-file-composer] input[type=file]')
    .first()
    .setInputFiles({
      name: 'draft.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Draft attachment'),
    });

  await page.getByTestId('decisions-waiting-on-you').locator('[aria-current="true"]').click();

  await expect(option).toBeChecked();
  await expect(note).toHaveValue('Keep this draft.');
  await expect(detail.getByText('draft.txt')).toBeVisible();
});

test('an older backend keeps the Decisions index usable through the supported open list', async ({
  page,
}) => {
  await page.goto(`${PAGE}?legacyBackend#/orca/decisions`);
  const detail = page.getByTestId('decision-detail');
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
  await expect(
    page.getByTestId('decisions-waiting-on-you').getByTestId('queue-decision'),
  ).toHaveCount(3);
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await expect(detail.getByRole('heading', { level: 1 })).not.toHaveText(SYNC);
});

test('a failed answer keeps the current decision and draft note', async ({ page }) => {
  await page.goto(`${PAGE}?failAnswer#/orca/decisions`);
  const detail = page.getByTestId('decision-detail');
  await detail.getByLabel('Add a note (optional)').fill('Prefer the local queue.');
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await expect(detail.getByRole('alert')).toContainText('The decision changed');
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
  await expect(detail.getByLabel('Add a note (optional)')).toHaveValue('Prefer the local queue.');
});

test('a decision from another workspace opens in that workspace', async ({ page }) => {
  await page.goto(`${PAGE}#/orca/decisions`);
  await page
    .getByRole('button', { name: /Ship the beta to TestFlight/ })
    .last()
    .click();

  await expect(page.getByTestId('decision-detail').getByRole('heading', { level: 1 })).toHaveText(
    'Ship the beta to TestFlight this week?',
  );
  await expect(page).toHaveURL(/#\/pillar\/decisions\/PILLAR-D4$/);
});

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 375]) {
    test(`project and decision link both ways at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(() =>
        Object.defineProperty(Array.prototype, 'toSorted', { value: undefined }),
      );
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${PAGE}#/orca/decisions/ORCA-D1`);
      const project = page.getByRole('button', { name: 'Project Mail client' });
      await expect(project).toBeVisible();
      await info.attach('decision', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      await project.click();
      const decisions = page.getByTestId('project-decisions');
      const decision = decisions.getByRole('button', { name: /Which sync engine/ });
      await expect(decision).toBeVisible();
      expect(await decision.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(
        true,
      );
      expect(
        await decision
          .getByText('Which sync engine should the mail client use?')
          .evaluate((question) => question.scrollWidth <= question.clientWidth),
      ).toBe(true);
      await info.attach('project', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      expect(
        await page.evaluate(() => {
          const root = document.documentElement;
          return root.scrollWidth <= root.clientWidth;
        }),
      ).toBe(true);
      await decision.click();
      await expect(project).toBeVisible();
    });
  }
}

test('project and decision pages work before the backend supports links', async ({ page }) => {
  await page.goto(`${PAGE}?legacyBackend#/orca/projects/p1`);
  await expect(page.getByRole('heading', { name: 'Mail client' })).toBeVisible();
  await expect(page.getByTestId('project-decisions')).toHaveCount(0);

  await page.goto(`${PAGE}?legacyBackend#/orca/decisions/ORCA-D1`);
  const detail = page.getByTestId('decision-detail');
  await expect(detail.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(detail.getByText('Build the offline queue')).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Project Mail client' })).toHaveCount(0);
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
});
