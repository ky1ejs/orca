import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const PAGE = `${E2E_ORIGIN}/e2e/decisions/`;

// These are the only changed tokens used by the Decisions list at main commit
// 34013d1. The list's components and fake data are the same in both captures.
const baselineTokens = {
  light: '--warning-text: #a16207',
  dark: '--fg-muted: #8d8d8b; --edge: #252525; --edge-subtle: #363635',
};

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`ORCA-257 Decisions comparison at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${PAGE}#/orca/decisions`);
      await expect(page.getByTestId('decision-row')).toHaveCount(4);

      const baseline = await page.addStyleTag({ content: `:root { ${baselineTokens[theme]} }` });
      await testInfo.attach(`before-${width}-${theme}`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
      await baseline.evaluate((style) => style.remove());
      await testInfo.attach(`after-${width}-${theme}`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`the decisions page lists what waits on you and on others in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${PAGE}#/orca/decisions`);

    const yours = page.getByTestId('decisions-waiting-on-you');
    await expect(yours.getByTestId('decision-row')).toHaveCount(2);
    await expect(yours).toContainText('Which sync engine should the mail client use?');
    await expect(yours).toContainText('Pillar');
    await expect(yours).toContainText('bot');
    const others = page.getByTestId('decisions-waiting-on-others');
    await expect(others.getByTestId('decision-row')).toHaveCount(1);
    await expect(others).toContainText('Tracker name');
    await expect(others).toContainText('Sam Okafor decides');
    await expect(page.getByTestId('decisions-answered')).toContainText(
      'Keep task numbers per workspace?',
    );

    // Each row keeps to the page's width, with its question on one line.
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    for (const row of await page.getByTestId('decision-row').all()) {
      const box = (await row.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThan(30);
      expect(box.height).toBeLessThan(90);
    }

    await testInfo.attach(`decisions-${theme}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test(`the decider picks an option and sees the answer in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${PAGE}#/orca/decisions`);
    await page.getByText('Which sync engine should the mail client use?').click();

    const detail = page.getByTestId('decision-detail');
    await expect(detail.getByRole('heading', { level: 1 })).toHaveText(
      'Which sync engine should the mail client use?',
    );
    await expect(detail.getByText('Recommended')).toBeVisible();
    await expect(detail.getByText('Build the offline queue')).toBeVisible();
    const options = detail.getByRole('radio');
    // The two options and "None of these".
    await expect(options).toHaveCount(3);
    for (const option of await options.all()) await expect(option).toBeVisible();
    const record = detail.getByRole('button', { name: 'Record answer' });
    await expect(record).toBeDisabled();

    const picker = detail.getByLabel('Attach files').first();
    await picker.setInputFiles({
      name: 'queue.png',
      mimeType: 'image/png',
      buffer: await page.screenshot(),
    });
    const remove = detail.getByRole('button', { name: 'Remove queue.png' });
    await expect(remove).toBeVisible();

    await testInfo.attach(`decision-open-${theme}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await remove.click();
    await expect(remove).toHaveCount(0);

    // Words alone don't record: the page asks which option they mean.
    await detail.getByLabel('Your answer').fill('Queue every action and replay it in order.');
    await expect(detail.getByText(/Which option does your answer mean/)).toBeVisible();
    await expect(record).toBeDisabled();
    await detail.getByText('Local queue with IMAP fallback').click();
    await detail.getByRole('button', { name: 'Choose B' }).click();

    const outcome = page.getByTestId('decision-outcome');
    await expect(outcome).toContainText('Kyle chose B: Local queue with IMAP fallback');
    await expect(outcome).toContainText('Queue every action and replay it in order.');
    await expect(detail.getByText('Chosen')).toBeVisible();
    await expect(detail.getByRole('radio')).toHaveCount(0);
    await expect(outcome).toContainText('Not yet acknowledged by Pillar loop');

    await testInfo.attach(`decision-answered-${theme}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });
}

test('a decision from another workspace opens in that workspace', async ({ page }) => {
  await page.goto(`${PAGE}#/orca/decisions`);
  await page.getByText('Ship the beta to TestFlight this week?').click();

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
  await detail.getByText('Local queue with IMAP fallback').click();
  await detail.getByRole('button', { name: 'Choose B' }).click();
  await expect(page.getByTestId('decision-outcome')).toBeVisible();
});
