// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { Provider, type Client } from 'urql';
import { fromValue, never } from 'wonka';
import { NavigationProvider } from '../../navigation/context.js';
import { WorkspaceProvider } from '../../workspace/context.js';
import { WorkspaceDataProvider } from '../../workspace/workspace-data-context.js';
import { Sidebar } from './Sidebar.js';

const { sessions } = vi.hoisted(() => ({ sessions: [] as object[] }));
vi.mock('../../hooks/useBackendStatus.js', () => ({
  useBackendStatus: () => ({ connected: true, error: null }),
}));
vi.mock('../../hooks/useTerminalSessions.js', () => ({
  useTerminalSessions: () => ({ sessions, refresh: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessions.length = 0;
});

const WORKSPACE = { id: 'ws1', name: 'Orca', slug: 'orca', createdAt: '', updatedAt: '' };
const DONE_AT = '2026-12-20T00:00:00.000Z';

function project(id: string, name: string, completedAt: string | null, initiativeId?: string) {
  const task = {
    id: `${id}-t`,
    displayId: `ORCA-${id}`,
    title: `${name} task`,
    status: 'TODO',
    isBlocked: false,
  };
  return { id, name, completedAt, initiativeId: initiativeId ?? null, tasks: [task] };
}

function renderSidebar(projects: ReturnType<typeof project>[]) {
  const initiative = {
    id: 'i1',
    name: 'Launch',
    projects: projects.filter((p) => p.initiativeId === 'i1'),
  };
  const workspace = { ...WORKSPACE, projects, initiatives: [initiative], tasks: [] };
  const client = {
    executeQuery: vi.fn(({ query }) => {
      const text: string = query?.loc?.source?.body ?? '';
      if (text.includes('query Workspaces')) {
        return fromValue({ data: { workspaces: [WORKSPACE] } });
      }
      return text.includes('query Workspace(') ? fromValue({ data: { workspace } }) : never;
    }),
    executeMutation: vi.fn(() => never),
    executeSubscription: vi.fn(() => never),
  } as unknown as Client;
  render(
    <Provider value={client}>
      <WorkspaceProvider>
        <WorkspaceDataProvider>
          <NavigationProvider>
            <Sidebar collapsed={false} onToggleCollapse={vi.fn()} onLogout={vi.fn()} />
          </NavigationProvider>
        </WorkspaceDataProvider>
      </WorkspaceProvider>
    </Provider>,
  );
}

describe('Sidebar projects', () => {
  it('renders fixture data without making a live request', () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'));
    renderSidebar([project('1', 'Active', null)]);
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('tucks done projects behind a count that opens them', async () => {
    renderSidebar([project('1', 'Active', null), project('2', 'Shipped', DONE_AT)]);
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.queryByText('Shipped')).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: '1 done' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Shipped')).toBeInTheDocument();
    await userEvent.click(toggle);
    expect(screen.queryByText('Shipped')).not.toBeInTheDocument();
  });

  it('shows no count when nothing is done', () => {
    renderSidebar([project('1', 'Active', null)]);
    expect(screen.queryByTestId('done-projects-toggle')).not.toBeInTheDocument();
  });

  it("does the same for an initiative's projects, apart from the standalone ones", async () => {
    renderSidebar([
      project('1', 'Standalone', DONE_AT),
      project('2', 'In launch', null, 'i1'),
      project('3', 'Launched', DONE_AT, 'i1'),
    ]);
    const initiative = screen.getByRole('button', { name: /Launch/ }).closest('li')!;
    await userEvent.click(within(initiative).getByRole('button', { name: 'Expand' }));
    expect(within(initiative).getByText('In launch')).toBeInTheDocument();
    expect(within(initiative).queryByText('Launched')).not.toBeInTheDocument();

    await userEvent.click(within(initiative).getByRole('button', { name: '1 done' }));
    expect(within(initiative).getByText('Launched')).toBeInTheDocument();
    expect(screen.queryByText('Standalone')).not.toBeInTheDocument();
  });

  it('marks a blocked task with an icon', async () => {
    const shipping = project('1', 'Shipping', null);
    shipping.tasks.push({ ...shipping.tasks[0], id: 'b', title: 'Held up', isBlocked: true });
    renderSidebar([shipping]);
    const shippingItem = screen.getByText('Shipping').closest('li')!;
    await userEvent.click(within(shippingItem).getByRole('button', { name: 'Expand' }));

    const row = (title: string) => screen.getByText(title).closest('button')!;
    expect(within(row('Held up')).getByRole('img', { name: 'Blocked' })).toBeInTheDocument();
    expect(within(row('Shipping task')).queryByRole('img', { name: 'Blocked' })).toBeNull();
  });

  it("keeps a done project's running terminal in the active list", () => {
    sessions.push({ id: 's1', task_id: '2-t', status: 'RUNNING' });
    renderSidebar([project('2', 'Shipped', DONE_AT)]);
    expect(screen.getByText('Shipped task')).toBeInTheDocument();
  });
});
