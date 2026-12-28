// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { CombinedError, Provider, type Client } from 'urql';
import { fromValue, merge, never } from 'wonka';
import { NavigationProvider } from '../../navigation/context.js';
import { WorkspaceProvider } from '../../workspace/context.js';
import { WorkspaceDataProvider } from '../../workspace/workspace-data-context.js';
import { ProjectDetail } from './ProjectDetail.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderProject(
  completedAt: string | null,
  error?: CombinedError,
  options: {
    checks?: { text: string; met: boolean }[];
    goalError?: CombinedError;
    viewer?: string;
    impact?: number | null;
  } = {},
) {
  const project = {
    id: 'p1',
    name: 'Checkout',
    completedAt,
    description: 'Buy something',
    updatedAt: '2026-12-27T12:00:00Z',
    doneWhen: options.checks ?? [],
    attachments: [],
    tasks: ['TODO', 'DONE', 'CANCELLED', 'IN_REVIEW'].map((status, i) => ({
      id: `t${i}`,
      displayId: `ORCA-${i}`,
      title: `Task ${i}`,
      status,
      isBlocked: i === 0 || i === 3,
      priority: 'NONE',
      labels: [],
    })),
  };
  const base = {
    title: null,
    background: null,
    recommendationReason: null,
    recommendedOption: 'A',
    options: [{ key: 'A', title: 'Yes, proceed' }],
    status: 'OPEN',
    updatedAt: project.updatedAt,
    activeBlockedTaskCount: options.impact === undefined ? 4 : options.impact,
  };
  const direct = {
    ...base,
    id: 'direct',
    displayId: 'ORCA-D1',
    question: 'Approve the project?',
    decider: { id: 'me' },
  };
  const taskDecision = {
    ...base,
    id: 'task',
    displayId: 'ORCA-D2',
    question: 'Approve the task?',
    decider: { id: 'someone-else' },
  };
  const goal = {
    id: 'p1',
    blockingDecisions: [direct],
    tasks: project.tasks.map(({ id }, index) => ({
      id,
      metadata: [],
      pullRequests: [],
      relationships: [],
      blockingDecisions: index === 0 ? [direct, taskDecision] : index === 3 ? [taskDecision] : [],
    })),
  };
  const executeMutation = vi.fn((_request: { variables: object }) =>
    fromValue({ data: error ? undefined : { updateProject: project }, error }),
  );
  const client = {
    executeQuery: vi.fn(({ query }) => {
      const body = query?.loc?.source?.body ?? '';
      if (body.includes('query Project(')) return fromValue({ data: { project } });
      if (body.includes('query ProjectGoal(')) {
        return merge([
          fromValue(options.goalError ? { error: options.goalError } : { data: { project: goal } }),
          never,
        ]);
      }
      if (body.includes('query Me'))
        return fromValue({ data: { me: { id: options.viewer ?? 'me' } } });
      return never;
    }),
    executeMutation,
    executeSubscription: vi.fn(() => never),
  } as unknown as Client;
  render(
    <Provider value={client}>
      <WorkspaceProvider>
        <WorkspaceDataProvider>
          <NavigationProvider>
            <ProjectDetail projectId="p1" />
          </NavigationProvider>
        </WorkspaceDataProvider>
      </WorkspaceProvider>
    </Provider>,
  );
  return executeMutation;
}

describe('ProjectDetail', () => {
  it('marks an active project done', async () => {
    const executeMutation = renderProject(null);
    expect(screen.queryByText(/still open/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(executeMutation.mock.calls[0][0].variables).toEqual({ id: 'p1', input: { done: true } });
  });

  it('shows when it was done and the tasks still open, and reopens it', async () => {
    const executeMutation = renderProject('2025-06-15T12:00:00.000Z');
    expect(screen.getByText(/Done Jun 15, 2025 · 2 tasks still open/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(executeMutation.mock.calls[0][0].variables).toEqual({
      id: 'p1',
      input: { done: false },
    });
  });

  it('says why marking it done failed', async () => {
    renderProject(null, new CombinedError({ graphQLErrors: ['Project not found'] }));
    await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Project not found')).toBeInTheDocument();
  });
});

describe('ProjectDetail goal', () => {
  const checks = [{ text: 'The buyer checks out', met: false }];

  it('keeps the original task grid until a project has checks and lets you add one', async () => {
    const mutate = renderProject(null);
    expect(screen.getByText('Buy something')).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'Tasks' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Task progress' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add Done when checks' }));
    await userEvent.type(screen.getByLabelText('Check 1'), 'The buyer checks out');
    await userEvent.click(screen.getByRole('button', { name: 'Save checks' }));
    expect(mutate.mock.calls[0][0].variables).toEqual({
      id: 'p1',
      input: { doneWhen: checks, ifUpdatedAt: '2026-12-27T12:00:00Z' },
    });
  });

  it('shows each open decision once for its decider and submits the exact recommendation', async () => {
    const mutate = renderProject(null, undefined, { checks });
    const decisions = screen.getByRole('list', { name: 'Decisions waiting on you' });
    expect(within(decisions).getAllByRole('listitem')).toHaveLength(1);
    expect(decisions).toHaveTextContent('Approve the project?');
    expect(screen.getByText(/Waiting for ORCA-D1, ORCA-D2/)).toBeInTheDocument();
    await userEvent.click(within(decisions).getByRole('button', { name: 'Yes, proceed' }));
    expect(mutate.mock.calls[0][0].variables).toEqual({
      id: 'direct',
      input: { chosenOption: 'A', quickAnswer: true, ifUpdatedAt: '2026-12-27T12:00:00Z' },
    });
  });

  it.each([5, 100, null])('opens the decision before answering for impact %s', async (impact) => {
    const mutate = renderProject(null, undefined, { checks, impact });
    const decisions = within(screen.getByRole('list', { name: 'Decisions waiting on you' }));
    await userEvent.click(decisions.getByRole('button', { name: 'Yes, proceed' }));
    expect(decisions.getByRole('button', { name: 'Review before answering' })).toBeVisible();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('offers task blockers to their own decider and hides another member’s decision action', () => {
    renderProject(null, undefined, { checks, viewer: 'someone-else' });
    expect(screen.getByRole('list', { name: 'Decisions waiting on you' })).toHaveTextContent(
      'Approve the task?',
    );
    expect(screen.queryByText('Approve the project?')).not.toBeInTheDocument();
  });

  it('marks an in-flight task blocked even when another member decides', () => {
    renderProject(null, undefined, { checks });
    const flight = within(screen.getByRole('region', { name: 'In flight' }));
    expect(flight.getByRole('button', { name: 'Task 3 Blocked' })).toBeInTheDocument();
    expect(flight.getByRole('img', { name: 'Stage: In review', exact: true })).toBeInTheDocument();
  });

  it('keeps the check editor and draft open when saving fails', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const mutate = renderProject(null, new CombinedError({ graphQLErrors: ['Project changed'] }), {
      checks,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Edit checks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Status of check 1' }));
    await userEvent.click(screen.getByRole('option', { name: 'Met', exact: true }));
    await userEvent.click(screen.getByRole('button', { name: 'Save checks' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Project changed');
    expect(screen.getByRole('button', { name: 'Status of check 1' })).toHaveTextContent('Met');
    expect(mutate.mock.calls[0][0].variables).toMatchObject({
      input: { doneWhen: [{ text: 'The buyer checks out', met: true }] },
    });
  });

  it('shows a failed decision answer and preserves the option for retry', async () => {
    renderProject(null, new CombinedError({ graphQLErrors: ['Only the decider can answer'] }), {
      checks,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Yes, proceed' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only the decider can answer');
    expect(screen.getByRole('button', { name: 'Yes, proceed' })).toBeEnabled();
  });

  it('keeps checks and the original task grid available if goal details fail', async () => {
    renderProject(null, undefined, {
      checks,
      goalError: new CombinedError({ graphQLErrors: ['Unavailable'] }),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load project progress');
    expect(screen.getByRole('button', { name: 'Edit checks' })).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'Tasks' })).toBeInTheDocument();
  });
});
