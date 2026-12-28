import { expect, test } from './fixtures.js';
import { PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';

/**
 * Done projects fold into the done section of project lists, in the real app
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
  test(`project lists ${state} two projects are done`, async ({ page }, testInfo) => {
    const missing = await useFakeBackend(page, edit);
    const attach = async (name: string) =>
      testInfo.attach(`${state}: ${name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${PHONE_ORIGIN}/acme/initiatives`);
    const sidebar = page.getByTestId('sidebar');
    const main = page.locator('main');
    await expect(sidebar.getByRole('button', { name: 'Relaunch the website' })).toBeVisible();
    await expect(sidebar.getByText('Checkout')).toBeHidden();
    for (const name of DONE) await expect(sidebar.getByText(name)).toBeHidden();

    const doneToggle = main.getByRole('button', { name: '1 done', exact: true });
    if (state === 'before') {
      await expect(main.getByText('Support inbox')).toBeVisible();
      await expect(doneToggle).toHaveCount(0);
    } else {
      await expect(main.getByText('3 projects, 1 done')).toBeVisible();
      await expect(main.getByText('Support inbox')).toBeHidden();
      await doneToggle.click();
      await expect(main.getByText('Support inbox')).toBeVisible();
      await expect(main.getByText(/Done Dec 20/)).toBeVisible();
    }
    await attach('project lists');
    expect(missing).toEqual([]);
  });
}
