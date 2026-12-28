import { expect, test } from './fixtures.js';
import { PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';

const recent = new Date().toISOString();
const old = '2000-01-01T00:00:00Z';

function withProjects(operation: string, answer: unknown, studioProjectName: string): unknown {
  if (operation === 'Workspace') {
    const { workspace } = (
      answer as {
        data: { workspace: { projects: { name: string; updatedAt: string }[] } };
      }
    ).data;
    const checkout = workspace.projects.find(({ name }) => name === 'Checkout');
    if (checkout) checkout.updatedAt = recent;
  }

  if (operation === 'Workspaces') {
    const data = (answer as { data: { workspaces: object[] } }).data;
    data.workspaces.push({
      __typename: 'Workspace',
      id: 'projects-secondary',
      name: 'Studio',
      slug: 'studio',
      role: 'MEMBER',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    });
  }

  if (operation !== 'ProjectsOverview') return answer;
  const { data } = answer as {
    data: {
      me: { id: string };
      workspaces: {
        __typename: string;
        id: string;
        name: string;
        slug: string;
        initiatives: object[];
        projects: { name: string; updatedAt: string; doneWhen: object[] }[];
      }[];
    };
  };
  const decision = {
    __typename: 'Decision',
    id: 'approval',
    status: 'OPEN',
    decider: { __typename: 'User', id: data.me.id },
  };
  function outcome(id: string, name: string, status: string, overrides?: object) {
    return {
      __typename: 'Project',
      id,
      name,
      updatedAt: old,
      completedAt: null,
      doneWhen: [{ __typename: 'ProjectCheck', met: false }],
      blockingDecisions: [],
      tasks: [
        {
          __typename: 'Task',
          id: `${id}-task`,
          status,
          updatedAt: old,
          pullRequestsChangedAt: null,
          blockingDecisions: [],
        },
      ],
      ...overrides,
    };
  }
  for (const project of data.workspaces.find(({ slug }) => slug === 'acme')?.projects ?? []) {
    if (project.name !== 'Design system') {
      project.doneWhen = [{ __typename: 'ProjectCheck', met: false }];
    }
    if (project.name === 'Checkout') project.updatedAt = recent;
  }
  data.workspaces.push({
    __typename: 'Workspace',
    id: 'projects-secondary',
    name: 'Studio',
    slug: 'studio',
    initiatives: [{ __typename: 'Initiative', id: 'initiative-studio', name: 'Reliability' }],
    projects: [
      outcome('review', studioProjectName, 'IN_PROGRESS', {
        blockingDecisions: [decision],
      }),
      outcome('history', 'Move the release tooling', 'DONE', { completedAt: old }),
    ],
  });
  return answer;
}

test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`Projects at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme });
      let studioProjectName = 'Review the Studio release';
      const missing = await useFakeBackend(page, (operation, answer) =>
        withProjects(operation, answer, studioProjectName),
      );
      await page.goto(`${PHONE_ORIGIN}/acme/projects`);
      const main = page.locator('main');
      const working = main.getByRole('region', { name: 'Working towards an outcome' });
      await expect(working.getByRole('button').first()).toContainText('Review the Studio release');
      await expect(working.getByText('1 thing needs you')).toBeVisible();
      await expect(working.getByText('Moving', { exact: true })).toBeVisible();
      await expect(working.getByText(/No change for \d+ days/)).toBeVisible();
      await expect(working.getByRole('progressbar')).toHaveCount(3);
      await expect(
        main.getByRole('region', { name: 'Lists' }).getByText('Design system'),
      ).toBeVisible();
      await expect(
        main.getByRole('region', { name: 'Not started' }).getByText('Support inbox'),
      ).toBeVisible();
      await expect(
        main.getByRole('region', { name: 'Initiatives' }).getByText('Reliability'),
      ).toBeVisible();
      expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      const screenshot = testInfo.outputPath(`projects-${width}-${theme}.png`);
      await page.screenshot({ path: screenshot, fullPage: true });
      await testInfo.attach(`Projects at ${width}px in ${theme}`, {
        path: screenshot,
        contentType: 'image/png',
      });

      studioProjectName = 'Review the updated Studio release';
      await main.getByRole('button', { name: 'Workspace filter' }).click();
      await page.getByRole('option', { name: 'Studio' }).click();
      await expect(main.getByText('Checkout', { exact: true })).toBeHidden();
      await expect(main.getByText('Review the updated Studio release')).toBeVisible();
      await expect(main.getByText('Move the release tooling')).toBeHidden();
      await main
        .getByRole('region', { name: 'Done projects' })
        .getByRole('button', { name: '1 done' })
        .click();
      await expect(main.getByText('Move the release tooling')).toBeVisible();

      await main.getByRole('button', { name: 'New project' }).click();
      const dialog = page.getByRole('dialog', { name: 'New project' });
      await expect(dialog.getByRole('button', { name: 'Workspace', exact: true })).toContainText(
        'Studio',
      );
      await expect(dialog.getByRole('button', { name: 'Create project' })).toBeDisabled();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      expect(missing).toEqual([]);
    });
  }
}
