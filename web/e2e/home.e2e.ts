import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { PHONE_BACKEND_ORIGIN, PHONE_ORIGIN } from './origin.js';
import { useFakeBackend } from './phone/fake-backend.js';
import type {
  AnswerDecisionInput,
  HomeOverviewQueryVariables,
  UndoDecisionInput,
} from '../src/renderer/graphql/__generated__/generated.js';

const FIXTURES = new URL('./phone/graphql-fixtures.json', import.meta.url);
const fixtures = JSON.parse(readFileSync(FIXTURES, 'utf8'));
const workspaces = fixtures['Workspaces {}'].data.workspaces;
const acme = workspaces[1];
const existing = fixtures['Decision {"id":"ACME-D1"}'].data.decision;
const now = '2026-12-27T09:00:00.000Z';
const answeredAt = '2026-12-27T10:00:00.000Z';
const reopenedAt = '2026-12-27T10:01:00.000Z';

type RequestVariables = Partial<HomeOverviewQueryVariables> & {
  id?: string;
  input?: AnswerDecisionInput;
  undo?: UndoDecisionInput;
  visitToken?: string;
  after?: string;
};

function decision(
  number: number,
  title: string,
  count: number,
  kind: 'CHOOSE' | 'DO' | 'CHECK' = 'CHOOSE',
) {
  const action = kind !== 'CHOOSE';
  return {
    __typename: 'HomeDecision',
    blockedTaskCount: count,
    decision: {
      ...existing,
      id: number === 1 ? existing.id : `decision-${number}`,
      displayId: `ACME-D${number}`,
      question: title,
      title,
      kind,
      updatedAt: now,
      createdAt: now,
      workspace: acme,
      options: kind === 'DO' ? [] : existing.options,
      recommendedOption: action || number === 3 ? null : 'B',
      recommendationReason: action || number === 3 ? null : 'Keep the release ready for testing.',
    },
  };
}

function section(name: string, items: unknown[], limit: number) {
  return { __typename: name, items: items.slice(0, limit), totalCount: items.length };
}

async function fakeHome(page: Page) {
  const approvals = [
    decision(1, 'Start the notifications project?', 5),
    decision(2, 'Keep the release candidate?', 4),
    decision(3, 'Choose the beta name', 3),
    decision(4, 'Change the release notes?', 2),
    decision(5, 'Schedule the review?', 1),
    decision(6, 'Send the update?', 0),
  ];
  const actions = [
    decision(7, 'Set up the production credential', 5, 'DO'),
    decision(8, 'Verify the test build', 4, 'CHECK'),
  ];
  const moving = workspaces.map(({ id, name }: { id: string; name: string }) => ({
    __typename: 'HomeMovingProject',
    projectId: `${id}-moving`,
    workspaceId: id,
    name: `${name} release`,
    doneCount: 12,
    taskCount: 21,
    latestTask: {
      __typename: 'HomeTaskActivity',
      displayId: 'ACME-12',
      title: 'Check the installer',
      status: 'IN_REVIEW',
    },
  }));
  const quiet = workspaces.map(({ id, name }: { id: string; name: string }) => ({
    __typename: 'HomeQuietItem',
    id: `${id}-quiet`,
    workspaceId: id,
    kind: 'PROJECT',
    title: `${name} quiet project`,
    quietForSeconds: 604800,
    displayId: null,
    status: null,
    doneCount: 1,
    taskCount: 3,
  }));
  const completions = workspaces.map(({ id, name }: { id: string; name: string }) => ({
    __typename: 'HomeCompletion',
    id: `${id}-finished`,
    workspaceId: id,
    kind: 'PROJECT',
    title: `${name} finished project`,
    completedAt: now,
    number: null,
    url: null,
  }));
  const state = {
    approvals,
    actions,
    moving,
    quiet,
    completions,
    visits: [] as string[],
    mutations: [] as { operationName: string; variables: RequestVariables }[],
    acknowledged: new Set<string>(),
    answerError: null as { message: string; extensions?: { code: string } } | null,
    homeError: false,
    changeVersionOnAnswer: false,
    answerGate: undefined as Promise<void> | undefined,
    completionPagingUnavailable: false,
  };

  const missing = await useFakeBackend(page);
  let pagedCompletions: typeof completions = [];
  await page.route(`${PHONE_BACKEND_ORIGIN}/graphql`, async (route) => {
    const body = route.request().postDataJSON() as {
      operationName: string;
      variables: RequestVariables;
    };
    const { operationName, variables } = body;
    const fail = (message: string, code?: string) =>
      route.fulfill({
        json: {
          errors: [{ message, extensions: { code } }],
        },
      });
    if (operationName === 'HomeNeedCount') {
      const total = [...state.approvals, ...state.actions].filter(
        ({ decision }) => decision.status === 'OPEN',
      ).length;
      return route.fulfill({
        json: {
          data: {
            home: {
              __typename: 'Home',
              needsYou: { __typename: 'HomeDecisionList', totalCount: total },
            },
          },
        },
      });
    }
    if (operationName === 'HomeOverview') {
      if (state.homeError) return fail('Could not read Home');
      const { workspaceId, limit = 5 } = variables;
      const inScope = (id: string) => !workspaceId || id === workspaceId;
      const open = (rows: typeof approvals) =>
        rows.filter(({ decision }) => inScope(decision.workspace.id) && decision.status === 'OPEN');
      const inDecisions = open(state.approvals);
      const inActions = open(state.actions);
      return route.fulfill({
        json: {
          data: {
            home: {
              __typename: 'Home',
              asOf: now,
              visitToken: workspaceId ? null : 'visit-proof',
              waitingTotal: inDecisions.length + inActions.length ? 17 : 0,
              needsYou: section('HomeDecisionList', [...inDecisions, ...inActions], 0),
              decisions: section('HomeDecisionList', inDecisions, limit),
              actions: section('HomeDecisionList', inActions, limit),
              moving: section(
                'HomeMovingList',
                moving.filter(({ workspaceId: id }) => inScope(id)),
                limit,
              ),
              goneQuiet: section(
                'HomeQuietList',
                quiet.filter(({ workspaceId: id }) => inScope(id)),
                limit,
              ),
              sinceLastVisit: section(
                'HomeCompletionList',
                completions.filter(({ workspaceId: id }) => !state.visits.length && inScope(id)),
                limit,
              ),
            },
          },
        },
      });
    }
    if (operationName === 'HomeCompletionPage') {
      if (state.completionPagingUnavailable)
        return fail('Cannot query field "homeCompletionPage" on type "Query".');
      if (!variables.after)
        pagedCompletions = completions.filter(
          ({ workspaceId }) => !variables.workspaceId || workspaceId === variables.workspaceId,
        );
      const items = variables.after ? pagedCompletions.slice(100) : pagedCompletions.slice(0, 100);
      const nextCursor = !variables.after && pagedCompletions.length > 100 ? 'cursor-100' : null;
      return route.fulfill({
        json: {
          data: {
            homeCompletionPage: {
              __typename: 'HomeCompletionPage',
              items,
              nextCursor,
              visitToken: !variables.workspaceId && !nextCursor ? 'paged-visit-proof' : null,
            },
          },
        },
      });
    }
    if (operationName === 'RecordHomeVisit') {
      if (!variables.visitToken) return fail('Missing visit proof');
      state.visits.push(variables.visitToken);
      return route.fulfill({ json: { data: { recordHomeVisit: true } } });
    }
    const rows = [...state.approvals, ...state.actions];
    if (operationName === 'Decision' && variables.id !== existing.displayId) {
      const row = rows.find(
        ({ decision }) => decision.id === variables.id || decision.displayId === variables.id,
      );
      return route.fulfill({ json: { data: { decision: row?.decision ?? null } } });
    }
    if (operationName === 'DecisionComments' && variables.id !== existing.id) {
      return route.fulfill({
        json: fixtures[`DecisionComments {"first":200,"id":"${existing.id}"}`],
      });
    }
    if (operationName === 'DecisionProjectLinks' && variables.id !== existing.id) {
      return route.fulfill({
        json: {
          data: { decision: { __typename: 'Decision', id: variables.id, blockedProjects: [] } },
        },
      });
    }
    if (operationName !== 'AnswerDecision' && operationName !== 'UndoDecision')
      return route.fallback();
    state.mutations.push({ operationName, variables });
    const row = rows.find(({ decision }) => decision.id === variables.id);
    if (!row) return fail('Decision not found', 'NOT_FOUND');
    if (operationName === 'AnswerDecision') {
      await state.answerGate;
      const input = variables.input;
      if (!input) return fail('Missing answer input');
      if (state.answerError) return route.fulfill({ json: { errors: [state.answerError] } });
      if (input.quickAnswer && row.blockedTaskCount >= 5)
        return fail('Open this decision first', 'DECISION_REVIEW_REQUIRED');
      if (state.changeVersionOnAnswer) {
        state.changeVersionOnAnswer = false;
        row.decision.updatedAt = reopenedAt;
      }
      if (input.ifUpdatedAt !== row.decision.updatedAt)
        return fail('The decision changed', 'CONFLICT');
      Object.assign(row.decision, { status: 'ANSWERED', answeredAt, updatedAt: answeredAt });
      return route.fulfill({ json: { data: { answerDecision: row.decision } } });
    }
    const undo = variables.undo;
    if (!undo) return fail('Missing Undo input');
    if (undo.answeredAt !== row.decision.answeredAt) return fail('The answer changed', 'CONFLICT');
    if (state.acknowledged.has(row.decision.id) && !undo.allowAcknowledged) {
      return fail('Already acknowledged', 'ANSWER_ACKNOWLEDGED');
    }
    Object.assign(row.decision, { status: 'OPEN', answeredAt: null, updatedAt: reopenedAt });
    return route.fulfill({ json: { data: { reopenDecision: row.decision } } });
  });
  return { state, missing };
}

function region(page: Page, name: string) {
  return page.getByRole('region', { name, exact: true });
}

test('Home keeps the existing landing page and filters every section', async ({ page }) => {
  const { state, missing } = await fakeHome(page);
  await page.goto(`${PHONE_ORIGIN}/acme`);
  await expect(page.getByText('Relaunch the website').first()).toBeVisible();
  const home = page.getByRole('button', { name: 'Home', exact: true });
  await expect(home).toHaveAccessibleDescription('8 need you across all workspaces');
  await home.click();
  await expect(page).toHaveURL(/\/acme\/home$/);
  await expect(page.getByRole('heading', { name: '8 things need you' })).toBeVisible();
  await expect(page.getByText('17 tasks are waiting on your answers.')).toBeVisible();
  await expect(region(page, 'Decisions').getByRole('listitem')).toHaveCount(5);
  await expect(page.getByText('Keep the release ready for testing.').first()).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'View decision for Choose the beta name' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /for Choose the beta name/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show 1 more' }).click();
  await expect(region(page, 'Decisions').getByRole('listitem')).toHaveCount(6);
  await expect.poll(() => state.visits).toEqual(['visit-proof']);

  await page.getByRole('button', { name: 'Show work from' }).click();
  await page.getByRole('option', { name: 'Personal' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing needs you right now' })).toBeVisible();
  await expect(page.getByText('No tasks are waiting on your answers.')).toBeVisible();
  await expect(home).toHaveAccessibleDescription('8 need you across all workspaces');
  await expect(region(page, 'Decisions')).toHaveCount(0);
  await expect(region(page, 'Only you can do these')).toHaveCount(0);
  for (const [name, label] of [
    ['Moving', 'release'],
    ['Gone quiet', 'quiet project'],
    ['Since you last looked', 'finished project'],
  ]) {
    await expect(region(page, name).getByText(`Personal ${label}`)).toBeVisible();
    await expect(region(page, name).getByText(`Acme ${label}`)).toHaveCount(0);
  }
  expect(state.visits).toEqual(['visit-proof']);
  expect(missing).toEqual([]);
});

test('keeps completions outside the first global page available when filtering', async ({
  page,
}) => {
  const { state } = await fakeHome(page);
  const acmeCompletion = state.completions.find(({ workspaceId }) => workspaceId === acme.id)!;
  state.completions.unshift(
    ...Array.from({ length: 4 }, (_, index) => ({
      ...acmeCompletion,
      id: `recent-completion-${index}`,
      title: `Acme recent project ${index}`,
    })),
  );
  // The server orders the five Acme completions ahead of Personal.
  state.completions.sort(
    (left, right) => Number(right.workspaceId === acme.id) - Number(left.workspaceId === acme.id),
  );
  await page.goto(`${PHONE_ORIGIN}/acme/home`);
  const news = region(page, 'Since you last looked');
  await expect(news.getByRole('listitem')).toHaveCount(5);
  await expect(news.getByText('Personal finished project')).toHaveCount(0);

  const filter = page.getByRole('button', { name: 'Show work from' });
  await filter.click();
  await page.getByRole('option', { name: 'Personal' }).click();
  await expect(news.getByText('Personal finished project')).toBeVisible();
  expect(state.visits).toEqual([]);

  await filter.click();
  await page.getByRole('option', { name: 'Everywhere' }).click();
  await news.getByRole('button', { name: 'Show more completions' }).click();
  await expect(news.getByRole('listitem')).toHaveCount(6);
  await expect.poll(() => state.visits).toEqual(['visit-proof']);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(news.getByText('Personal finished project')).toBeVisible();
});

for (const olderBackend of [false, true]) {
  test(`completion backlog beyond 100 with ${olderBackend ? 'a legacy' : 'a paginated'} backend`, async ({
    page,
  }) => {
    const { state } = await fakeHome(page);
    const source = state.completions.find(({ workspaceId }) => workspaceId === acme.id)!;
    state.completions.splice(
      0,
      state.completions.length,
      ...Array.from({ length: 101 }, (_, index) => ({
        ...source,
        id: `backlog-${index}`,
        title: `Backlog project ${index + 1}`,
      })),
    );
    state.completionPagingUnavailable = olderBackend;
    await page.goto(`${PHONE_ORIGIN}/acme/home`);
    const news = region(page, 'Since you last looked');
    const more = news.getByRole('button', { name: 'Show more completions' });
    await expect(news.getByRole('listitem')).toHaveCount(5);
    await more.click();
    await expect(news.getByRole('listitem')).toHaveCount(100);
    expect(state.visits).toEqual([]);
    if (olderBackend) {
      await expect(news.getByRole('alert')).toContainText('Couldn’t load more completions');
      return;
    }
    state.completions.unshift({
      ...source,
      id: 'arrived-during-paging',
      title: 'Completed during paging',
      completedAt: answeredAt,
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(news.getByText('Completed during paging', { exact: true })).toBeVisible();
    await expect(news.getByText('Backlog project 101', { exact: true })).toHaveCount(0);
    expect(state.visits).toEqual([]);

    await more.click();
    await expect(news.getByText('Backlog project 101', { exact: true })).toBeVisible();
    await expect(news.getByRole('listitem')).toHaveCount(102);
    await expect.poll(() => state.visits).toEqual(['paged-visit-proof']);
  });
}

test('a late quick-answer refusal leaves the user on their new page', async ({ page }) => {
  const { state } = await fakeHome(page);
  const gate = Promise.withResolvers<void>();
  state.answerGate = gate.promise;
  await page.goto(`${PHONE_ORIGIN}/acme/home`);
  await page
    .getByRole('button', { name: 'Keep until cleared for Keep the release candidate?' })
    .click();
  await expect.poll(() => state.mutations.length).toBe(1);
  await page.getByRole('button', { name: 'Orca', exact: true }).click();
  await expect(page).toHaveURL(/\/acme\/initiatives$/);
  state.approvals[1].blockedTaskCount = 5;
  const response = page.waitForResponse(
    (result) => result.request().postDataJSON()?.operationName === 'AnswerDecision',
  );
  gate.resolve();
  expect((await (await response).json()).errors[0].extensions.code).toBe(
    'DECISION_REVIEW_REQUIRED',
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await expect(page.getByText('Relaunch the website').first()).toBeVisible();
  await expect(page).toHaveURL(/\/acme\/initiatives$/);
});

test('four blockers allow guarded answers and five require opening', async ({ page }) => {
  const { state } = await fakeHome(page);
  await page.goto(`${PHONE_ORIGIN}/acme/home`);
  const large = page.getByRole('link', {
    name: 'Open decision for Start the notifications project?',
  });
  await expect(large).toBeVisible();
  await expect(
    page.getByRole('button', { name: /for Start the notifications project/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Open decision for Set up the production credential' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /Done for Set up/ })).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Keep until cleared for Keep the release candidate?' })
    .click();
  await page.getByRole('button', { name: 'Done for Verify the test build' }).click();
  const receipts = page.getByRole('list', { name: 'Answers recorded' });
  await expect(receipts.getByRole('listitem')).toHaveCount(2);
  expect(state.mutations.map(({ variables }) => variables.input)).toEqual([
    { quickAnswer: true, ifUpdatedAt: now, chosenOption: 'B' },
    { quickAnswer: true, ifUpdatedAt: now, answer: 'Done' },
  ]);

  await page
    .getByRole('link', { name: 'Open decision for Set up the production credential' })
    .click();
  await expect(page).toHaveURL(/\/acme\/decisions\/ACME-D7$/);
  await expect(
    region(page, 'Selected decision').getByRole('button', { name: 'Done', exact: true }),
  ).toBeVisible();
  expect(state.mutations).toHaveLength(2);
  await page.getByRole('button', { name: '← Home' }).click();
  await expect(page).toHaveURL(/\/acme\/home$/);
  await expect(receipts.getByRole('listitem')).toHaveCount(2);

  state.acknowledged.add('decision-8');
  await receipts.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(receipts.getByText(/already acknowledged/)).toBeVisible();
  await receipts.getByRole('button', { name: 'Reopen anyway' }).click();
  await expect(receipts.getByRole('listitem')).toHaveCount(1);
  await receipts.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(receipts).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Done for Verify the test build' })).toBeVisible();
  expect(state.mutations.slice(2).map(({ variables }) => variables.undo)).toEqual([
    { answeredAt, allowAcknowledged: false },
    { answeredAt, allowAcknowledged: true },
    { answeredAt, allowAcknowledged: false },
  ]);

  await large.click();
  await expect(page).toHaveURL(/\/acme\/decisions\/ACME-D1$/);
  await expect(
    region(page, 'Selected decision').getByRole('button', { name: 'Answer and open next' }),
  ).toBeVisible();
  expect(state.mutations).toHaveLength(5);
});

test('live status and the mutation guard handle a decision gaining a fifth blocker', async ({
  page,
}) => {
  const { state } = await fakeHome(page);
  await page.clock.install();
  await page.goto(`${PHONE_ORIGIN}/acme/home`);
  const quick = page.getByRole('button', {
    name: 'Keep until cleared for Keep the release candidate?',
  });
  await expect(quick).toBeVisible();
  state.approvals[1].blockedTaskCount = 5;
  state.actions[1].blockedTaskCount = 5;
  await page.clock.fastForward(16_000);
  await expect(
    page.getByRole('link', { name: 'Open decision for Verify the test build' }),
  ).toBeVisible();
  await expect(quick).toHaveCount(0);
  state.approvals[1].blockedTaskCount = 4;
  await page.clock.fastForward(16_000);
  await expect(quick).toBeVisible();
  state.approvals[1].blockedTaskCount = 5;
  await quick.click();
  await expect(page).toHaveURL(/\/acme\/decisions\/ACME-D2$/);
  expect(state.approvals[1].decision.status).toBe('OPEN');
});

test('handles read failures, permissions, stale versions and a backend predating quick answers', async ({
  page,
}) => {
  const { state } = await fakeHome(page);
  state.homeError = true;
  await page.goto(`${PHONE_ORIGIN}/acme/home`);
  await expect(page.getByRole('alert')).toContainText('Couldn’t load Home');
  state.homeError = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  const quick = page.getByRole('button', {
    name: 'Keep until cleared for Keep the release candidate?',
  });
  await expect(quick).toBeVisible();
  state.answerError = { message: 'Only the decider can answer', extensions: { code: 'FORBIDDEN' } };
  await quick.click();
  await expect(page.getByRole('alert')).toContainText('Only the decider can answer');
  state.answerError = null;
  state.changeVersionOnAnswer = true;
  await quick.click();
  await expect(page.getByRole('alert')).toContainText('The decision changed');

  state.answerError = {
    message:
      'Variable "$input" has invalid value: Expected value of type "AnswerDecisionInput" not to include unknown field "quickAnswer".',
  };
  await quick.click();
  await expect(page).toHaveURL(/\/acme\/decisions\/ACME-D2$/);
  expect(state.mutations).toHaveLength(3);
  expect(state.approvals[1].decision.status).toBe('OPEN');
});

for (const width of [1440, 375]) {
  test(`Home layout at ${width}px in both themes`, async ({ page }, testInfo) => {
    await fakeHome(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${PHONE_ORIGIN}/acme/home`);
    const decisions = region(page, 'Decisions');
    const actions = region(page, 'Only you can do these');
    const moving = region(page, 'Moving');
    await expect(moving).toBeVisible();
    const [left, second, right] = await Promise.all([
      decisions.boundingBox(),
      actions.boundingBox(),
      moving.boundingBox(),
    ]);
    expect(left).not.toBeNull();
    expect(second).not.toBeNull();
    expect(right).not.toBeNull();
    if (width === 1440) {
      expect(right!.x).toBeGreaterThan(left!.x + left!.width);
      expect(right!.y).toBeCloseTo(left!.y);
    } else {
      expect(right!.x).toBeCloseTo(left!.x);
      expect(left!.y).toBeLessThan(second!.y);
      expect(second!.y).toBeLessThan(right!.y);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme);
      const name = `home-${width}-${colorScheme}`;
      const path = testInfo.outputPath(`${name}.png`);
      await page.screenshot({ path, fullPage: true, animations: 'disabled' });
      await testInfo.attach(name, { path, contentType: 'image/png' });
    }
  });
}

for (const width of [1440, 375]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`workspace navigation at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      const { state, missing } = await fakeHome(page);
      const personalApproval = decision(9, 'Choose a personal milestone', 1);
      state.approvals.push({
        ...personalApproval,
        decision: {
          ...personalApproval.decision,
          workspace: workspaces[0],
          displayId: 'SAM-RIVERA-D9',
        },
      });
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${PHONE_ORIGIN}/acme/home`);
      await expect(page.getByRole('heading', { name: '9 things need you' })).toBeVisible();
      if (width === 1440) {
        const sidebar = page.getByTestId('sidebar');
        await expect(sidebar.getByRole('button', { name: 'Home' })).toHaveAccessibleDescription(
          '9 need you across all workspaces',
        );
        await expect(sidebar.getByRole('region', { name: 'Initiatives' })).toBeVisible();
        await expect(sidebar.getByRole('button', { name: 'Expand', exact: true })).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath('sidebar.png'), animations: 'disabled' });
        await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click();
        const rail = page.getByTestId('sidebar-collapsed');
        await expect(rail.getByRole('status', { name: 'API: Connected' })).toBeVisible();
        await rail.getByRole('button', { name: 'Notifications' }).click();
        await expect(rail.getByText('Invitations', { exact: true })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(rail.getByText('Invitations', { exact: true })).toBeHidden();
        await page.screenshot({
          path: testInfo.outputPath('collapsed.png'),
          animations: 'disabled',
        });
        await rail.getByRole('button', { name: 'Search' }).click();
      } else {
        await expect(page.getByTestId('sidebar')).toHaveCount(0);
        const tabs = page.getByRole('navigation', { name: 'Phone navigation' });
        await expect(tabs.getByRole('button', { name: 'Home' })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await page.screenshot({
          path: testInfo.outputPath('phone-tabs.png'),
          animations: 'disabled',
        });
        await tabs.getByRole('button', { name: 'Search' }).click();
      }

      await expect(page.getByPlaceholder('Search tasks, projects, actions...')).toBeFocused();
      await page.keyboard.press('Escape');
      await page.keyboard.press('?');
      const help = page.getByTestId('shortcut-help-modal');
      await expect(help.getByText('Open command palette')).toBeVisible();
      await expect(help.getByText('New standalone terminal')).toHaveCount(0);
      await expect(help.getByText('New task in current project')).toHaveCount(0);
      expect(missing).toEqual([]);
    });
  }
}
