import type { Page } from '@playwright/test';
import type { TaskQuery } from '../src/renderer/graphql/__generated__/generated.js';
import {
  CheckStatus,
  PullRequestStatus,
  ReviewStatus,
  TaskRelationshipDisplayType,
  TaskStatus,
} from '../src/renderer/graphql/__generated__/generated.js';
import { expect, test } from './fixtures.js';
import { PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';

type Task = NonNullable<TaskQuery['task']>;

const TASK_ADDRESS = `${PHONE_ORIGIN}/acme/tasks/ACME-1`;
const LONG_TITLE =
  'Keep the saved cart available to returning customers after the payment provider redirects their browser';
const START_DESCRIPTION = 'Customers drop off at this step.';
const END_DESCRIPTION = 'Guest checkout keeps the same delivery options.';

function description(wordCount: number) {
  const words =
    'The checkout flow preserves the customer address and contents of the shopping cart.'.split(
      ' ',
    );
  const text = Array.from({ length: wordCount - 13 }, (_, index) => words[index % words.length]);
  const paragraphs = Array.from({ length: Math.ceil(text.length / 60) }, (_, index) =>
    text.slice(index * 60, (index + 1) * 60).join(' '),
  );
  return [START_DESCRIPTION, ...paragraphs, END_DESCRIPTION].join('\n\n');
}

function populate(task: Task) {
  task.pullRequests = [
    {
      __typename: 'PullRequest',
      id: 'pr-42',
      number: 42,
      url: 'https://github.com/acme/repo/pull/42',
      title: 'Preserve the cart during checkout',
      repository: 'acme/repo',
      headBranch: 'fix/preserve-returning-customers-cart',
      status: PullRequestStatus.Open,
      draft: false,
      reviewStatus: ReviewStatus.ChangesRequested,
      checkStatus: CheckStatus.Success,
      author: 'Sam Rivera',
      createdAt: '2026-12-13T09:08:23.228Z',
    },
  ];
  const blockedBy = task.relationships.find(
    (link) => link.displayType === TaskRelationshipDisplayType.BlockedBy,
  )!;
  blockedBy.relatedTask = { ...blockedBy.relatedTask, status: TaskStatus.Done };
  task.relationships.push({
    ...blockedBy,
    id: 'blocking-outgoing',
    displayType: TaskRelationshipDisplayType.Blocks,
    relatedTask: {
      ...blockedBy.relatedTask,
      id: 'downstream-task',
      title: LONG_TITLE,
      displayId: 'ACME-12',
      status: TaskStatus.Todo,
    },
  });
}

async function open(
  page: Page,
  edit: (task: Task) => void,
  width = 1440,
  theme: 'light' | 'dark' = 'light',
) {
  await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
  await page.emulateMedia({ colorScheme: theme });
  const missing = await useFakeBackend(page, (operation, answer) => {
    if (operation === 'Task') {
      const task = (answer as { data: TaskQuery }).data.task;
      if (task?.displayId === 'ACME-1') edit(task);
    }
    return answer;
  });
  await page.goto(TASK_ADDRESS);
  await expect(page.getByRole('heading', { name: 'Save the cart between visits' })).toBeVisible();
  return missing;
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

for (const theme of ['light', 'dark'] as const) {
  test(`shows the task overview at 1440px and orders the sections at 375px in ${theme}`, async ({
    page,
  }, testInfo) => {
    const missing = await open(page, populate, 1440, theme);
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });
    const property = heading('Properties');
    const text = page.getByText(START_DESCRIPTION, { exact: true });
    const pr = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: 'Preserve the cart during checkout' }) });
    await expect(property).toBeInViewport({ ratio: 1 });
    await expect(text).toBeInViewport({ ratio: 1 });
    await expect(pr).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect((await text.boundingBox())!.x).toBeLessThan((await property.boundingBox())!.x);
    await expect(pr).toContainText('Open');
    await expect(pr).toContainText('#42');
    await expect(pr).toContainText('acme/repo');
    await expect(pr).toContainText('fix/preserve-returning-customers-cart');
    await expect(pr).toContainText('Review: Changes requested');
    await expect(pr).toContainText('CI: Passing');
    await expect(heading('Blocked by').locator('..')).toContainText('All done');
    await expect(heading('Relates to')).toBeVisible();

    const linked = page.getByRole('button', { name: new RegExp(LONG_TITLE) });
    await expect(linked).toContainText('ACME-12');
    await expect(linked).toContainText('Todo');
    expect(
      await linked
        .getByText(LONG_TITLE)
        .evaluate(
          (element) =>
            element.scrollWidth <= element.clientWidth &&
            element.scrollHeight <= element.clientHeight,
        ),
    ).toBe(true);

    await testInfo.attach(`task-1440-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.setViewportSize({ width: 375, height: 812 });

    const sections = [
      'Properties',
      'Pull Requests 1',
      'Description',
      'Relationships 3',
      'Decisions 1',
      'Sub-tasks 1',
      'Attachments',
      'Project Directory',
    ];
    const offsets = await Promise.all(
      sections.map(async (name) => (await heading(name).boundingBox())!.y),
    );
    expect(offsets).toEqual(offsets.slice().sort((a, b) => a - b));
    expect(new Set(offsets).size).toBe(sections.length);
    expect(
      await page.evaluate(() => {
        const html = document.documentElement;
        return html.scrollWidth - html.clientWidth;
      }),
    ).toBeLessThanOrEqual(0);

    await testInfo.attach(`task-375-${theme}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    await page.getByRole('tab', { name: 'Graph' }).click();
    await expect(page).toHaveURL(/ACME-1\/graph$/);
    await expect(page.getByRole('tab', { name: 'Graph' })).toHaveAttribute('aria-selected', 'true');
    expect(missing).toEqual([]);
  });
}

test('shows a description near 900 words in full', async ({ page }) => {
  const nearLimit = description(900);
  expect(nearLimit.match(/\S+/g)!.length).toBe(900);
  const missing = await open(page, (task) => {
    task.description = nearLimit;
  });
  await expect(page.getByText(END_DESCRIPTION)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  expect(missing).toEqual([]);
});

test('folds longer descriptions and sticks a short rail during document scroll', async ({
  page,
}) => {
  const missing = await open(page, (task) => {
    task.description = description(1800);
    task.blockingDecisions = [];
    task.relationships = [];
    task.subTasks = [];
  });
  const frame = page.getByTestId('collapsible-content');
  await expect(frame).toHaveAttribute('data-collapsed', 'true');
  expect((await frame.boundingBox())!.height).toBe(512);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(frame).toHaveAttribute('data-collapsed', 'false');
  await expect(page.getByText(END_DESCRIPTION)).toBeVisible();
  const rail = page.getByTestId('task-detail-rail');
  await page.evaluate(() => window.scrollTo(0, 400));
  const pinned = (await rail.boundingBox())!;
  await page.evaluate(() => window.scrollTo(0, 600));
  expect((await rail.boundingBox())!.y).toBeCloseTo(pinned.y, 0);
  expect(await rail.evaluate((el) => getComputedStyle(el).overflowY)).toBe('visible');
  await expect(rail.getByRole('heading', { name: 'Pull Requests' })).toBeInViewport();
  await expect(rail.getByRole('button', { name: 'Link PR' })).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Add link' })).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Add sub-task' })).toBeVisible();
  await expect(rail.getByRole('heading', { name: 'Attachments' })).toBeVisible();
  await expect(rail.getByLabel('Attach files')).toBeAttached();
  expect(missing).toEqual([]);
});
