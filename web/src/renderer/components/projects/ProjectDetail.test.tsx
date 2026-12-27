// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { CombinedError, Provider, type Client } from 'urql';
import { fromValue, never } from 'wonka';
import { NavigationProvider } from '../../navigation/context.js';
import { WorkspaceProvider } from '../../workspace/context.js';
import { WorkspaceDataProvider } from '../../workspace/workspace-data-context.js';
import { ProjectDetail } from './ProjectDetail.js';

afterEach(cleanup);

function renderProject(completedAt: string | null, error?: CombinedError) {
  const project = {
    id: 'p1',
    name: 'Checkout',
    completedAt,
    attachments: [],
    blockingDecisions: [],
    tasks: ['TODO', 'DONE', 'CANCELLED', 'IN_REVIEW'].map((status, i) => ({
      id: `t${i}`,
      displayId: `ORCA-${i}`,
      title: `Task ${i}`,
      status,
      priority: 'NONE',
      labels: [],
    })),
  };
  const executeMutation = vi.fn((_request: { variables: object }) =>
    fromValue({ data: error ? undefined : { updateProject: project }, error }),
  );
  const client = {
    executeQuery: vi.fn(({ query }) =>
      query?.loc?.source?.body.includes('query Project(')
        ? fromValue({ data: { project } })
        : never,
    ),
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
