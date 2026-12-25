import { expect, test } from './fixtures.js';
import { PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';

/**
 * Done projects fold out of the sidebar and the project lists, in the real app
 * against the phone checks' recorded workspace, with two projects marked done.
 */

const DONE = ['Design system', 'Support inbox'];

interface RecordedProject {
  name: string;
  completedAt: string | null;
}

/** Marks the DONE projects done wherever the workspace's answer lists them. */
function markDone(operationName: string, answer: unknown): unknown {
  if (operationName !== 'Workspace') return answer;
  const { workspace } = (
    answer as {
      data: {
        workspace: { projects: RecordedProject[]; initiatives: { projects: RecordedProject[] }[] };
      };
    }
  ).data;
  const lists = [workspace.projects, ...workspace.initiatives.map((i) => i.projects)];
  for (const project of lists.flat()) {
    if (DONE.includes(project.name)) project.completedAt = '2026-12-20T12:00:00.000Z';
  }
  return answer;
}

// A browser attached over CDP keeps one page for every test.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

for (const [state, edit] of [
  ['before', undefined],
  ['after', markDone],
] as const) {
  test(`the sidebar ${state} two projects are done`, async ({ page }, testInfo) => {
    const missing = await useFakeBackend(page, edit);
    const attach = async (name: string) =>
      testInfo.attach(`${state}: ${name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${PHONE_ORIGIN}/acme`);
    const sidebar = page.getByTestId('sidebar');
    await sidebar.getByRole('button', { name: 'Expand', exact: true }).first().click();
    await expect(sidebar.getByText('Checkout')).toBeVisible();

    const toggles = sidebar.getByRole('button', { name: '1 done' });
    if (state === 'before') {
      for (const name of DONE) await expect(sidebar.getByText(name)).toBeVisible();
      await expect(toggles).toHaveCount(0);
      await attach('sidebar');
      return;
    }

    for (const name of DONE) await expect(sidebar.getByText(name)).toBeHidden();
    await expect(toggles).toHaveCount(2);
    await attach('sidebar');

    // One row opens the initiative's done project, the other the standalone one.
    await toggles.first().click();
    await expect(sidebar.getByText('Design system')).toBeVisible();
    await expect(sidebar.getByText('Support inbox')).toBeHidden();
    await toggles.last().click();
    await expect(sidebar.getByText('Support inbox')).toBeVisible();
    // The home page folds its own list.
    const main = page.locator('main');
    await expect(main.getByText('3 projects, 1 done')).toBeVisible();
    await main.getByRole('button', { name: '1 done', exact: true }).click();
    await expect(main.getByText(/Done Dec 20/)).toBeVisible();
    await attach('done projects opened');

    // Nested rows fit the sidebar, so it doesn't scroll sideways.
    const nav = sidebar.getByRole('navigation');
    expect(await nav.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect(missing).toEqual([]);
  });
}
