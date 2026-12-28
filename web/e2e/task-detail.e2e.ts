import type { Page } from '@playwright/test';
import type {
  LabelsQuery,
  TaskActivityQuery,
  TaskQuery,
  UpdateTaskMutationVariables,
} from '../src/renderer/graphql/__generated__/generated.js';
import {
  CheckStatus,
  PullRequestStatus,
  ReviewStatus,
  TaskRelationshipDisplayType,
  TaskStatus,
} from '../src/renderer/graphql/__generated__/generated.js';
import { expect, test } from './fixtures.js';
import { PHONE_BACKEND_ORIGIN, PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';

type Task = NonNullable<TaskQuery['task']>;

const TASK_ADDRESS = `${PHONE_ORIGIN}/acme/tasks/ACME-1`;
const LONG_TITLE =
  'Keep the saved cart available to returning customers after the payment provider redirects their browser';
const START_DESCRIPTION = 'Customers drop off at this step.';
const END_DESCRIPTION = 'Guest checkout keeps the same delivery options.';
const LINKED_PULL_REQUEST = {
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
  updatedAt: '2026-12-28T10:00:00.000Z',
} as const;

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

function populatePullRequest(task: Task) {
  task.pullRequests = [LINKED_PULL_REQUEST];
}

function populate(task: Task) {
  populatePullRequest(task);
  task.status = TaskStatus.InReview;
  task.isBlocked = false;
  task.blockingDecisions = task.blockingDecisions.map((decision) => ({
    ...decision,
    decider: { ...decision.decider, id: 'other-reviewer' },
  }));
  const blockedBy = task.relationships.find(
    (link) => link.displayType === TaskRelationshipDisplayType.BlockedBy,
  )!;
  blockedBy.relatedTask = { ...blockedBy.relatedTask, status: TaskStatus.Done };
  task.relationships.push({
    ...blockedBy,
    id: 'blocking-outgoing',
    displayType: TaskRelationshipDisplayType.Blocks,
    relatedTask: {
      archivedAt: null,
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
  editResponse?: (operation: string, answer: unknown) => unknown,
) {
  await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
  await page.emulateMedia({ colorScheme: theme });
  const missing = await useFakeBackend(page, (operation, answer) => {
    if (operation === 'Task') {
      const task = (answer as { data: TaskQuery }).data.task;
      if (task?.displayId === 'ACME-1') edit(task);
    }
    return editResponse ? editResponse(operation, answer) : answer;
  });
  await page.goto(TASK_ADDRESS);
  await expect(page.getByRole('heading', { name: 'Save the cart between visits' })).toBeVisible();
  return missing;
}

function populateActivityPullRequest(operation: string, answer: unknown) {
  // Task and TaskActivity populate the same task in graphcache.
  if (operation === 'TaskActivity') {
    const task = (answer as { data: TaskActivityQuery }).data.task;
    if (task) task.pullRequests = [LINKED_PULL_REQUEST];
  }
  return answer;
}

function populateActivity(operation: string, answer: unknown) {
  if (operation === 'TaskComments') {
    const task = (answer as { data: { task: { comments: unknown[] } } }).data.task;
    task.comments = [
      {
        __typename: 'Comment',
        id: 'agent-comment',
        body: 'Build finished cleanly with the new unified activity list.',
        headline: 'Unified activity is ready',
        authorLabel: 'Build agent',
        author: { __typename: 'User', id: 'agent-user', name: 'Kyle' },
        createdAt: '2026-12-28T12:00:00.000Z',
        attachments: [],
      },
      {
        __typename: 'Comment',
        id: 'person-comment',
        body: 'The product review is complete and the activity order looks right.',
        headline: null,
        authorLabel: null,
        author: { __typename: 'User', id: 'person-user', name: 'Morgan' },
        createdAt: '2026-12-28T11:00:00.000Z',
        attachments: [],
      },
    ];
  }
  return populateActivityPullRequest(operation, answer);
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

for (const theme of ['light', 'dark'] as const) {
  test(`shows the task overview at 1440px and orders the sections at 375px in ${theme}`, async ({
    page,
  }, testInfo) => {
    const missing = await open(page, populate, 1440, theme, populateActivityPullRequest);
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });
    const property = heading('Properties');
    const text = page.getByText(START_DESCRIPTION, { exact: true });
    const pr = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: LINKED_PULL_REQUEST.title, exact: true }) });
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
    await expect(page.getByTestId('task-status-band')).toContainText(
      'Pull request changes requested',
    );
    await expect(page.getByTestId('task-status-band')).toContainText('CI passing');
    await expect(heading('Blocked by').locator('..')).toContainText('All closed');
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
      'Attachments 0',
      'Project Directory',
      'Activity',
    ];
    // The media-query change moves sections between React parents. Wait for
    // all headings to have boxes in the mobile layout before reading their order.
    await expect
      .poll(async () => {
        const boxes = await Promise.all(sections.map((name) => heading(name).boundingBox()));
        return boxes.every((box, index) => {
          const previous = boxes[index - 1];
          return box !== null && (index === 0 || (previous !== null && box.y > previous.y));
        });
      })
      .toBe(true);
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

  test(`task properties are editable fields on desktop and phone in ${theme}`, async ({ page }) => {
    const missing = await open(page, () => {}, 1440, theme);
    const fields = [
      page.getByRole('button', { name: 'Change status' }),
      page.getByRole('button', { name: 'Change priority' }),
      page.getByRole('button', { name: 'Change project' }),
      page.getByTestId('assignee-select'),
      page.getByRole('button', { name: 'Labels' }),
    ];
    for (const field of fields) {
      const box = await field.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(40);
      await expect(field).toHaveCSS('border-style', 'solid');
    }

    const status = fields[0]!;
    await status.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);

    const labels = fields[4]!;
    await expect(labels).toContainText('bug');
    await page.setViewportSize({ width: 375, height: 812 });
    for (const field of fields) {
      await expect(field).toBeVisible();
      expect((await field.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    expect(missing).toEqual([]);
  });
}

test('saves quick label selections together while the first request is delayed', async ({
  page,
}) => {
  let task: Task | null = null;
  let available: LabelsQuery['labels'] = [];
  let releaseFirstSave!: () => void;
  const firstSave = new Promise<void>((resolve) => {
    releaseFirstSave = resolve;
  });
  const requests: string[][] = [];
  const missing = await useFakeBackend(page, (operation, answer) => {
    if (operation === 'Task') task = (answer as { data: TaskQuery }).data.task;
    if (operation === 'Labels') available = (answer as { data: LabelsQuery }).data.labels;
    return answer;
  });
  await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const { operationName, variables } = route.request().postDataJSON() as {
      operationName: string;
      variables: UpdateTaskMutationVariables;
    };
    if (operationName !== 'UpdateTask') return route.fallback();
    const ids = (variables.input.labelIds ?? []).map(String);
    requests.push(ids);
    if (requests.length === 1) await firstSave;
    await route.fulfill({
      json: {
        data: { updateTask: { ...task, labels: available.filter(({ id }) => ids.includes(id)) } },
      },
    });
  });

  await page.goto(TASK_ADDRESS);
  const field = page.getByRole('button', { name: 'Labels' });
  await field.waitFor();
  await expect(field).toHaveAccessibleDescription('bug');
  await field.click();
  const customer = page.getByRole('menuitemcheckbox', { name: 'customer' });
  const design = page.getByRole('menuitemcheckbox', { name: 'design' });
  await customer.click();
  await expect.poll(() => requests.length).toBe(1);
  await design.click();
  await expect(customer).toHaveAttribute('aria-checked', 'true');
  await expect(design).toHaveAttribute('aria-checked', 'true');
  const ids = (names: string[]) =>
    names.map((name) => available.find((label) => label.name === name)!.id);
  expect(requests).toEqual([ids(['bug', 'customer'])]);
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.request().postDataJSON().variables?.input?.labelIds?.length === 3,
  );
  releaseFirstSave();
  await saved;
  expect(requests[1]).toEqual(ids(['bug', 'customer', 'design']));
  await page.keyboard.press('Escape');
  await expect(field).toHaveAccessibleDescription('bug, customer, design');
  expect(missing).toEqual([]);
});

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

test('phone keyboard order follows the shown sections without CSS reading-flow', async ({
  page,
}) => {
  const missing = await open(page, () => {}, 375);
  await page.addStyleTag({ content: '* { reading-flow: normal !important }' });
  await page.getByRole('tab', { name: 'Details' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Change status' })).toBeFocused();

  const linkPR = page.getByRole('button', { name: 'Link PR', exact: true });
  const addLink = page.getByRole('button', { name: 'Add link', exact: true });
  const descriptionEditor = page.getByTestId('task-description').getByRole('button');
  const focusOrder: string[] = [];
  for (let index = 0; index < 20; index++) {
    await page.keyboard.press('Tab');
    if (await linkPR.evaluate((el) => el === document.activeElement)) focusOrder.push('pr');
    if (await descriptionEditor.evaluate((el) => el === document.activeElement)) {
      focusOrder.push('description');
    }
    if (await addLink.evaluate((el) => el === document.activeElement)) {
      focusOrder.push('relationships');
      break;
    }
  }
  expect(focusOrder).toEqual(['pr', 'description', 'relationships']);
  expect(missing).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`shows the unified task activity on desktop and phone in ${theme}`, async ({
    page,
  }, testInfo) => {
    const missing = await open(page, populatePullRequest, 1440, theme, populateActivity);
    const activityHeading = page.getByRole('heading', { name: 'Activity', exact: true });
    await activityHeading.scrollIntoViewIfNeeded();
    const commentBox = page.getByLabel('New comment');
    const headline = page.getByRole('button', {
      name: 'Build agent: Unified activity is ready',
    });
    const personComment = page.getByText(
      'The product review is complete and the activity order looks right.',
    );
    await expect(commentBox).toBeVisible();
    await expect(headline).toBeVisible();
    await expect(personComment).toBeVisible();
    await expect(commentBox).toHaveJSProperty('value', '');
    expect(
      await headline.evaluate((next) => {
        const box = document.querySelector('[aria-label="New comment"]');
        return Boolean(box?.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING);
      }),
    ).toBe(true);
    await testInfo.attach(`task-activity-1440-${theme}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    await headline.focus();
    await headline.press('Enter');
    await expect(headline).toBeFocused();
    await expect(headline).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.getByText('Build finished cleanly with the new unified activity list.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /Pull request #42/ })).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await activityHeading.scrollIntoViewIfNeeded();
    await expect(commentBox).toBeInViewport();
    await testInfo.attach(`task-activity-375-${theme}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(missing).toEqual([]);
  });
}

test('keeps unsaved task edits and keyboard focus across the layout breakpoint', async ({
  page,
}) => {
  const missing = await open(page, () => {}, 1100);
  const rail = page.getByTestId('task-detail-rail');
  const descriptionHeading = rail.getByRole('heading', { name: 'Description', exact: true });
  const comment = page.getByRole('textbox', { name: 'New comment' });
  await comment.fill('Unsaved comment about checkout');
  await comment.press('Home');

  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(descriptionHeading).toBeVisible();
  await expect(comment).toHaveValue('Unsaved comment about checkout');
  await expect(comment).toBeFocused();
  expect(await comment.evaluate((input: HTMLTextAreaElement) => input.selectionStart)).toBe(0);

  await page.getByText(START_DESCRIPTION, { exact: true }).click();
  const editor = page.getByPlaceholder('Add a description (Markdown supported)');
  await editor.fill('Unsaved description about checkout');
  await editor.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(8, 19));

  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(descriptionHeading).toHaveCount(0);
  await expect(editor).toHaveValue('Unsaved description about checkout');
  await expect(editor).toBeFocused();
  expect(
    await editor.evaluate((input: HTMLTextAreaElement) => [
      input.selectionStart,
      input.selectionEnd,
    ]),
  ).toEqual([8, 19]);
  await expect(comment).toHaveValue('Unsaved comment about checkout');
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(descriptionHeading).toBeVisible();
  await expect(editor).toHaveValue('Unsaved description about checkout');
  await expect(editor).toBeFocused();
  await expect(comment).toHaveValue('Unsaved comment about checkout');
  expect(missing).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`keeps a focused task comment visible when resizing in ${theme}`, async ({
    page,
  }, testInfo) => {
    const missing = await open(page, populatePullRequest, 1440, theme, populateActivity);
    const comment = page.getByRole('textbox', { name: 'New comment' });
    await comment.fill('Unsaved comment about checkout');
    await comment.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(3, 9));

    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      const tabs = page.getByRole('navigation', { name: 'Phone navigation' });
      await expect(tabs).toHaveCount(width === 375 ? 1 : 0);
      await expect(comment).toBeFocused();
      await expect(comment).toHaveValue('Unsaved comment about checkout');
      await expect
        .poll(async () => {
          const { top, bottom, headerBottom, visibleBottom } = await comment.evaluate((el) => {
            const { top, bottom } = el.getBoundingClientRect();
            const tabs = document.querySelector('.phone-tabs');
            return {
              top,
              bottom,
              headerBottom: Number.parseFloat(
                getComputedStyle(document.documentElement).scrollPaddingTop,
              ),
              visibleBottom: tabs?.getBoundingClientRect().top ?? innerHeight,
            };
          });
          return top >= headerBottom - 1 && bottom <= visibleBottom + 1;
        })
        .toBe(true);
      expect(
        await comment.evaluate((input: HTMLTextAreaElement) => [
          input.selectionStart,
          input.selectionEnd,
        ]),
      ).toEqual([3, 9]);
      await testInfo.attach(`task-comment-${width}-${theme}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    }
    expect(missing).toEqual([]);
  });
}

test('preserves a focused description draft and scroll position when the editor stays visible', async ({
  page,
}) => {
  const missing = await open(
    page,
    (task) => {
      task.blockingDecisions = [];
      task.relationships = [];
      task.subTasks = [];
    },
    1000,
  );
  const rail = page.getByTestId('task-detail-rail');
  const descriptionHeading = rail.getByRole('heading', { name: 'Description', exact: true });
  await expect(descriptionHeading).toBeVisible();
  await page.getByText(START_DESCRIPTION, { exact: true }).click();
  const editor = page.getByPlaceholder('Add a description (Markdown supported)');
  await editor.fill('Unsaved description about checkout');
  await editor.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(8, 19));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(descriptionHeading).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Unsaved description about checkout');
  await expect(editor).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(
    await editor.evaluate((input: HTMLTextAreaElement) => [
      input.selectionStart,
      input.selectionEnd,
    ]),
  ).toEqual([8, 19]);
  expect(missing).toEqual([]);
});

for (const hasSegmenter of [true, false]) {
  test(`folds a long Chinese description ${hasSegmenter ? 'with segmentation' : 'with the fallback'}`, async ({
    page,
  }) => {
    if (!hasSegmenter) {
      await page.addInitScript(() =>
        Object.defineProperty(Intl, 'Segmenter', { value: undefined }),
      );
    }
    const missing = await open(
      page,
      (task) => {
        task.description = '客户返回结账时应保留购物车和配送地址。'.repeat(280);
      },
      375,
    );
    const frame = page.getByTestId('collapsible-content');
    await expect(frame).toHaveAttribute('data-collapsed', 'true');
    expect((await frame.boundingBox())!.height).toBe(384);
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(frame).toHaveAttribute('data-collapsed', 'false');
    expect(missing).toEqual([]);
  });
}

for (const active of [true, false]) {
  test(`shows clearance only when every blocker is closed (active blocker: ${active})`, async ({
    page,
  }) => {
    const missing = await open(page, (task) => {
      const blocker = task.relationships.find(
        (rel) => rel.displayType === TaskRelationshipDisplayType.BlockedBy,
      )!;
      blocker.relatedTask = { ...blocker.relatedTask, status: TaskStatus.Cancelled };
      if (!active) return;
      task.relationships.push({
        ...blocker,
        id: 'active-blocker',
        relatedTask: {
          archivedAt: null,
          ...blocker.relatedTask,
          id: 'other-blocker',
          displayId: 'ACME-99',
          title: 'Active blocker',
          status: TaskStatus.Todo,
        },
      });
    });
    const group = page.getByRole('heading', { name: 'Blocked by' }).locator('../..');
    await expect(group.getByText('Cancelled', { exact: true })).toBeVisible();
    await expect(group.getByText('Active blocker', { exact: true })).toHaveCount(active ? 1 : 0);
    await expect(group.getByText('All closed')).toHaveCount(active ? 0 : 1);
    expect(missing).toEqual([]);
  });
}
