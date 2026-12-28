import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const PAGE = `${E2E_ORIGIN}/e2e/decisions/`;

const SYNC = 'Which sync engine should the mail client use?';
const BETA = 'Ship the beta to TestFlight this week?';

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`the ranked queue scrolls with the page at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 620 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${PAGE}#/orca/decisions`);
      if (width === 375) {
        await expect(
          page.getByTestId('decision-detail').getByRole('heading', { level: 1 }),
        ).toHaveText(SYNC);
        await info.attach(`queue-phone-${theme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
        await page.locator('summary').filter({ hasText: '3 decisions left' }).click();
      }
      const rows = page.locator('[data-testid="queue-decision"]:visible');
      await expect(rows).toHaveCount(3);
      await expect(rows.first()).toContainText(SYNC);
      await expect(rows.first()).toHaveAttribute('aria-current', 'true');
      await expect(rows.first()).toHaveAccessibleName(/6 tasks held up/);
      const detail = page.getByTestId('decision-detail');
      await expect(detail.getByRole('heading', { level: 1 })).toHaveText(SYNC);
      await expect(
        detail.getByRole('radio', { name: 'Local queue with IMAP fallback' }),
      ).toBeChecked();
      await expect(detail.getByText(/Recommended: You asked/)).toBeVisible();
      await expect(
        detail.getByText('The offline queue has to replay', { exact: false }),
      ).toBeHidden();
      const capture = info.outputPath(`queue-${width}-${theme}.png`);
      await page.screenshot({ path: capture, fullPage: true });
      await info.attach(`queue-${width}-${theme}`, {
        path: capture,
        contentType: 'image/png',
      });
      await detail.getByText('Read the details').click();
      await expect(
        detail.getByText('The offline queue has to replay', { exact: false }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => {
          const root = document.documentElement;
          return (
            root.scrollWidth <= root.clientWidth && (document.scrollingElement?.scrollTop ?? 0) > 0
          );
        }),
      ).toBe(true);
      const priorTop = (await rows.first().boundingBox())!.y;
      await page.evaluate(() => window.scrollBy(0, -100));
      expect((await rows.first().boundingBox())!.y).toBeGreaterThan(priorTop);
    });
  }
}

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

test('Undo warns about acknowledgement before reopening and shows the earlier answer and edits', async ({
  page,
}) => {
  await page.goto(`${PAGE}?acknowledged&changed#/orca/decisions/ORCA-D1`);
  const detail = page.getByTestId('decision-detail');
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/The asker has already acknowledged/)).toBeVisible();
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText(BETA);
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
  await detail.getByText('Read the details').click();
  await expect(detail.getByText('Build the offline queue')).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Project Mail client' })).toHaveCount(0);
  await detail.getByRole('button', { name: 'Answer and open next' }).click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
});
