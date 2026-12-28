import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { PHONE_BACKEND_ORIGIN, PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';

const projectId = 'cmxlmfqs7000e7dx127f2nx62';
const fixtureDate = '2026-12-20T12:00:00.000Z';

async function fakeGoal(page: Page, previousBackend = false) {
  let viewerId = '';
  const tasks = [
    ['Preparing the rollout', 'IN_PROGRESS'],
    ['Build in review', 'IN_REVIEW'],
    ['Merged build', 'IN_REVIEW'],
    ['Notify the pilot team', 'TODO'],
    ['Goal task from the earlier run', 'TODO'],
    ...Array.from({ length: 7 }, (_, index) => [`Finished step ${index + 1}`, 'DONE']),
  ].map(([title, status], index) => ({
    __typename: 'Task',
    id: `goal-task-${index}`,
    displayId: `ACME-${index + 100}`,
    title,
    status,
    priority: 'NONE',
    assignee: null,
    isBlocked: index === 1 || index === 3,
    pullRequestCount: index === 1 || index === 2 ? 1 : 0,
    labels: [],
    createdAt: fixtureDate,
    // Edits made after completion must not determine the Done order.
    updatedAt: index === 5 ? '2026-12-27T12:00:00.000Z' : fixtureDate,
  }));
  const goalProject = {
    name: 'Launch a smoother checkout',
    description: 'Customers can see shipping costs before they pay.',
    tasks,
    attachments: [
      {
        __typename: 'ProjectAttachment',
        id: 'goal-brief',
        filename: 'rollout.txt',
        mimeType: 'text/plain',
        kind: 'TEXT',
        byteSize: 25,
        reference: 'http://127.0.0.1:5177/attachments/goal-brief',
      },
    ],
    doneWhen: [
      { __typename: 'ProjectCheck', text: 'Shipping costs appear before payment', met: true },
      { __typename: 'ProjectCheck', text: 'Pilot team confirms the purchase flow', met: false },
    ],
  };

  // The sidebar and detail queries share normalized Project fields. Every
  // recorded response must agree on this project's data regardless of order.
  function applyGoalFixture(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    if (
      '__typename' in value &&
      value.__typename === 'Project' &&
      'id' in value &&
      value.id === projectId
    ) {
      Object.assign(value, goalProject);
      return;
    }
    for (const child of Object.values(value)) applyGoalFixture(child);
  }

  const missing = await useFakeBackend(page, (operation, result) => {
    if (operation === 'Me') {
      viewerId = (result as { data: { me: { id: string } } }).data.me.id;
    }
    if (previousBackend && operation === 'Task') {
      const { task } = (
        result as {
          data: { task: { blockingDecisions: { activeBlockedTaskCount: number | string }[] } };
        }
      ).data;
      for (const decision of task.blockingDecisions) decision.activeBlockedTaskCount = 'Decision';
    }
    applyGoalFixture(result);
    return result;
  });
  await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, (route) => {
    const request = route.request().postDataJSON();
    if (request?.operationName !== 'ProjectGoal') return route.fallback();
    expect(request.query).toContain('activeBlockedTaskCount');
    expect(request.query).not.toMatch(/\bblocked(?:Tasks|Projects)\b/);
    const blocker = {
      __typename: 'Decision',
      id: 'goal-decision',
      displayId: 'ACME-D99',
      question: 'Approve this rollout?',
      title: 'Approve the pilot rollout?',
      background: null,
      recommendationReason: 'The pilot team is ready to test the purchase flow.',
      recommendedOption: 'A',
      status: 'OPEN',
      options: [{ __typename: 'DecisionOption', key: 'A', title: 'Yes, start the pilot' }],
      decider: { __typename: 'User', id: viewerId },
      updatedAt: fixtureDate,
      activeBlockedTaskCount: previousBackend ? 'Decision' : 5,
    };
    return route.fulfill({
      json: {
        data: {
          project: {
            __typename: 'Project',
            id: projectId,
            blockingDecisions: [blocker],
            tasks: tasks.map((task, index) => ({
              id: task.id,
              __typename: 'Task',
              metadata: [],
              finishedAt: index >= 5 ? `2026-12-${index + 10}T12:00:00.000Z` : null,
              blockingDecisions: index === 1 ? [blocker] : [],
              relationships:
                index === 3
                  ? [
                      {
                        id: 'wait-link',
                        __typename: 'TaskRelationship',
                        displayType: 'BLOCKED_BY',
                        relatedTask: { ...tasks[1], archivedAt: null },
                      },
                    ]
                  : [],
              pullRequests: task.pullRequestCount
                ? [
                    {
                      id: `fake-pr-${index}`,
                      __typename: 'PullRequest',
                      number: 90 + index,
                      url: `https://github.com/example/checkout/pull/${90 + index}`,
                      status: index === 1 ? 'OPEN' : 'MERGED',
                      draft: false,
                    },
                  ]
                : [],
            })),
          },
        },
      },
    });
  });
  return missing;
}

test('keeps project goals and tasks usable during a backend rollout', async ({ page }) => {
  test.setTimeout(45_000);
  const expectDuringRollout = expect.configure({ timeout: 15_000 });
  const missing = await fakeGoal(page, true);
  const rejected = new Set<string>();
  const retried = new Set<string>();
  await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, (route) => {
    const { operationName, query } = route.request().postDataJSON();
    if (operationName !== 'Task' && operationName !== 'ProjectGoal') return route.fallback();
    if (/activeBlockedTaskCount:\s*__typename/.test(query)) {
      retried.add(operationName);
      return route.fallback();
    }
    rejected.add(operationName);
    return route.fulfill({
      json: {
        errors: [{ message: 'Cannot query field "activeBlockedTaskCount" on type "Decision".' }],
      },
    });
  });

  const main = page.locator('main');
  await page.goto(`${PHONE_ORIGIN}/acme/projects/${projectId}`);
  await expectDuringRollout(main.getByRole('region', { name: 'Task progress' })).toBeVisible();
  await expectDuringRollout(main.getByText('Review before answering')).toBeVisible();

  await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1`);
  await expectDuringRollout(main.getByText('Customers drop off at this step.')).toBeVisible();
  await expectDuringRollout(
    main.getByRole('button', { name: 'Open decision', exact: true }),
  ).toBeVisible();
  await expectDuringRollout(main.getByRole('button', { name: 'Keep until cleared' })).toHaveCount(
    0,
  );
  expect(rejected).toEqual(new Set(['ProjectGoal', 'Task']));
  expect(retried).toEqual(rejected);
  expect(missing).toEqual([]);
});

test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`shows a goal at ${width}px in ${theme} mode`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 1000 });
      await page.emulateMedia({ colorScheme: theme });
      const missing = await fakeGoal(page);
      await page.goto(`${PHONE_ORIGIN}/acme/projects/${projectId}`);
      const main = page.locator('main');
      await expect(main.getByRole('heading', { name: 'Launch a smoother checkout' })).toBeVisible();
      await expect(
        main.getByText('Customers can see shipping costs before they pay.'),
      ).toBeVisible();
      await expect(main.getByRole('region', { name: 'Task progress' })).toHaveText(
        /7 done2 moving1 waiting on you2 to come/,
      );
      await expect(main.getByRole('button', { name: 'Yes, start the pilot' })).toBeVisible();
      await expect(main.getByText('Review before answering')).toBeVisible();
      await expect(main.getByText('Not met', { exact: true })).toBeVisible();
      await expect(main.getByRole('img', { name: 'Stage: Writing' })).toBeVisible();
      await expect(
        main.getByRole('img', { name: 'Stage: In review (waiting on you)' }),
      ).toBeVisible();
      await expect(main.getByRole('img', { name: 'Stage: Merged' })).toBeVisible();
      await expect(main.getByRole('link', { name: '#91' })).toHaveAttribute(
        'href',
        'https://github.com/example/checkout/pull/91',
      );
      await expect(main.getByText('ACME-103 · Waiting for ACME-101')).toBeVisible();
      await expect(
        main.getByRole('button', { name: 'Goal task from the earlier run' }),
      ).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Attachments' })).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Comments' })).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Activity' })).toBeVisible();
      const done = main.getByRole('region', { name: 'Done', exact: true });
      await expect(done.getByRole('listitem')).toHaveCount(5);
      await expect(done.getByRole('listitem').first()).toContainText('Finished step 7');
      expect(
        await main.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(0);
      const screenshot = await page.screenshot({ animations: 'disabled' });
      await testInfo.attach(`goal-${width}-${theme}.png`, {
        body: screenshot,
        contentType: 'image/png',
      });
      if (process.env.ORCA_GOAL_CAPTURES) {
        await page.screenshot({
          path: `${process.env.ORCA_GOAL_CAPTURES}/goal-${width}-${theme}.png`,
        });
      }
      await done.getByRole('button', { name: 'Show 2 more' }).click();
      await expect(done.getByRole('listitem')).toHaveCount(7);
      await main.getByRole('button', { name: 'Add task', exact: true }).click();
      await expect(main.getByPlaceholder('Task title')).toBeVisible();
      expect(missing).toEqual([]);
    });

    test(`opens the task's high-impact decision at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 1000 });
      await page.emulateMedia({ colorScheme: theme });
      const missing = await useFakeBackend(page, (operation, result) => {
        if (operation === 'Task') {
          const { task } = (
            result as {
              data: { task: { blockingDecisions: { activeBlockedTaskCount: number }[] } };
            }
          ).data;
          for (const decision of task.blockingDecisions) decision.activeBlockedTaskCount = 5;
        }
        return result;
      });
      await page.goto(`${PHONE_ORIGIN}/acme/tasks/ACME-1`);
      const open = page.locator('main').getByRole('button', { name: 'Open decision', exact: true });
      await expect(open).toBeVisible();
      await expect(page.getByRole('button', { name: 'Keep until cleared' })).toHaveCount(0);
      const screenshot = await page.screenshot({ animations: 'disabled' });
      await testInfo.attach(`task-${width}-${theme}.png`, {
        body: screenshot,
        contentType: 'image/png',
      });
      if (process.env.ORCA_GOAL_CAPTURES) {
        await page.screenshot({
          path: `${process.env.ORCA_GOAL_CAPTURES}/task-${width}-${theme}.png`,
        });
      }
      await open.click();
      await expect(page).toHaveURL(/\/acme\/decisions\/ACME-D1$/);
      await expect(page.locator('main').getByText('Keep until cleared').first()).toBeVisible();
      expect(missing).toEqual([]);
    });
  }
}
