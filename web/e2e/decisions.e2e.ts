import { expect, test } from './fixtures.js';
import { E2E_ORIGIN } from './origin.js';

const PAGE = `${E2E_ORIGIN}/e2e/decisions/`;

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

    const picker = detail.getByLabel('Attach images').first();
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
