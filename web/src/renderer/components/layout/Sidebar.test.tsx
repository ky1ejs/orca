// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { CombinedError, Provider, type Client } from 'urql';
import { fromValue, never } from 'wonka';
import { NavigationProvider } from '../../navigation/context.js';
import { WorkspaceProvider } from '../../workspace/context.js';
import { WorkspaceDataProvider } from '../../workspace/workspace-data-context.js';
import { Sidebar } from './Sidebar.js';
import { useState } from 'react';

const { sessions, desktop } = vi.hoisted(() => ({
  sessions: [] as object[],
  desktop: { enabled: false },
}));
vi.mock('../../platform/usePlatform.js', () => ({
  usePlatform: () => (desktop.enabled ? { kind: 'electron', orca: {} } : { kind: 'browser' }),
  getPlatform: () => ({ kind: 'browser' }),
}));
vi.mock('../../hooks/useDaemonStatus.js', () => ({
  useDaemonStatus: () => ({ connected: true, status: { mcpServerPort: 1 } }),
}));
vi.mock('../../hooks/useSessionActivity.js', () => ({ useSessionActivity: () => new Set() }));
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
  desktop.enabled = false;
  window.history.replaceState(null, '', '/');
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

function renderSidebar(
  projects: ReturnType<typeof project>[],
  { collapsed = false, countError = false }: { collapsed?: boolean; countError?: boolean } = {},
) {
  const onSearch = vi.fn();
  const onLogout = vi.fn();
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
      if (text.includes('query HomeNeedCount')) {
        return fromValue(
          countError
            ? { error: new CombinedError({ graphQLErrors: [{ message: 'Unavailable' }] }) }
            : { data: { home: { needsYou: { totalCount: 17 } } } },
        );
      }
      return text.includes('query Workspace(') ? fromValue({ data: { workspace } }) : never;
    }),
    executeMutation: vi.fn(() => never),
    executeSubscription: vi.fn(() => never),
  } as unknown as Client;
  function CollapsibleSidebar() {
    const [isCollapsed, setCollapsed] = useState(collapsed);
    return (
      <Sidebar
        collapsed={isCollapsed}
        onToggleCollapse={() => setCollapsed((current) => !current)}
        onLogout={onLogout}
        onSearch={onSearch}
      />
    );
  }
  render(
    <Provider value={client}>
      <WorkspaceProvider>
        <WorkspaceDataProvider>
          <NavigationProvider>
            <CollapsibleSidebar />
          </NavigationProvider>
        </WorkspaceDataProvider>
      </WorkspaceProvider>
    </Provider>,
  );
  return { onSearch, onLogout, client };
}

describe('Sidebar', () => {
  it('keeps Initiatives in its own section and leaves projects and tasks out of navigation', async () => {
    renderSidebar([project('1', 'Active project', null, 'i1'), project('2', 'Shipped', DONE_AT)]);
    const initiatives = screen.getByRole('region', { name: 'Initiatives' });
    await userEvent.click(within(initiatives).getByRole('button', { name: 'Launch' }));
    expect(within(initiatives).getByRole('button', { name: 'Launch' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.queryByText('Active project')).not.toBeInTheDocument();
    expect(screen.queryByText('Shipped')).not.toBeInTheDocument();
  });

  it.each([false, true])(
    'keeps essential navigation accessible when collapsed is %s',
    async (collapsed) => {
      const { onSearch, onLogout } = renderSidebar([], { collapsed });
      await userEvent.click(screen.getByRole('button', { name: 'Home' }));
      expect(screen.getByRole('button', { name: 'Home' })).toHaveAccessibleDescription(
        '17 need you across all workspaces',
      );
      expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
      await userEvent.click(screen.getByRole('button', { name: 'Projects' }));
      expect(screen.getByRole('button', { name: 'Projects' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Search' }));
      expect(onSearch).toHaveBeenCalledOnce();
      await userEvent.click(screen.getByRole('button', { name: 'Notifications' }));
      expect(screen.getByText('Invitations')).toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('button', { name: 'Notifications' })).toHaveFocus();
      expect(screen.queryByText('Invitations')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(screen.getByRole('status', { name: 'API: Connected' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(onLogout).toHaveBeenCalledOnce();
      expect(screen.queryByRole('button', { name: 'Worktrees' })).not.toBeInTheDocument();
    },
  );

  it('leaves Home reachable when the count request fails', () => {
    renderSidebar([], { countError: true });
    expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-description');
  });

  it('opens desktop worktrees and focuses the active terminal from the collapsed rail', async () => {
    desktop.enabled = true;
    sessions.push({ id: 's1', task_id: '2-t', status: 'RUNNING' });
    renderSidebar([project('2', 'Shipped', DONE_AT)], { collapsed: true });
    await userEvent.click(screen.getByRole('button', { name: 'Worktrees' }));
    expect(screen.getByRole('button', { name: 'Worktrees' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('status', { name: 'Daemon: Connected' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'MCP: Connected' })).toBeInTheDocument();
    screen.getByRole('button', { name: 'Active Terminals' }).focus();
    await userEvent.keyboard('{Enter}');
    const terminal = screen.getByRole('button', { name: /Shipped task/ });
    expect(terminal).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(window.history.state.orcaNav.entry.id).toBe('2-t');
  });
});
