// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Provider, type Client, CombinedError } from 'urql';
import { concat, fromValue, never } from 'wonka';
import { ProjectList } from './ProjectList.js';
import { NavigationProvider } from '../../navigation/context.js';
import { WorkspaceProvider } from '../../workspace/context.js';

beforeEach(() => {
  class TestDialog extends HTMLDialogElement {
    showModal() {
      this.setAttribute('open', '');
    }
    close() {
      this.removeAttribute('open');
    }
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: TestDialog.prototype.showModal },
    close: { configurable: true, value: TestDialog.prototype.close },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/personal/projects');
});

const PERSONAL = { id: 'ws1', name: 'Personal', slug: 'personal' };
const TEAM = { id: 'ws2', name: 'Team', slug: 'team' };
const PRIVATE = { id: 'ws3', name: 'Private', slug: 'private' };
const old = '2000-01-01T00:00:00Z';
const recent = new Date().toISOString();

function project(id: string, name: string, fields = {}) {
  return {
    id,
    name,
    doneWhen: [],
    blockingDecisions: [],
    updatedAt: old,
    completedAt: null,
    tasks: [],
    ...fields,
  };
}

const myDecision = { id: 'my-decision', status: 'OPEN', decider: { id: 'me' } };
const theirDecision = { id: 'their-decision', status: 'OPEN', decider: { id: 'other' } };
const answeredDecision = { ...myDecision, id: 'answered-decision', status: 'ANSWERED' };

function task(status: string, fields = {}) {
  return { status, updatedAt: old, pullRequestsChangedAt: null, blockingDecisions: [], ...fields };
}

const outcome = [{ met: false }];
const projects = [
  {
    ...PERSONAL,
    initiatives: [],
    projects: [
      project('moving', 'Moving project', {
        doneWhen: outcome,
        tasks: [task('IN_REVIEW', { pullRequestsChangedAt: recent })],
      }),
      project('quiet', 'Quiet project', {
        doneWhen: outcome,
        blockingDecisions: [theirDecision, answeredDecision],
        tasks: [task('IN_PROGRESS')],
      }),
      project('list', 'Tech Debt', {
        tasks: [task('TODO'), task('IN_REVIEW'), task('DONE'), task('CANCELLED')],
      }),
    ],
  },
  {
    ...TEAM,
    initiatives: [{ id: 'initiative-1', name: 'Core Experience' }],
    projects: [
      project('waiting', 'Waiting project', {
        doneWhen: outcome,
        blockingDecisions: [myDecision],
        tasks: [
          task('DONE'),
          task('IN_PROGRESS', { blockingDecisions: [myDecision] }),
          task('TODO'),
          task('CANCELLED', { blockingDecisions: [{ ...myDecision, id: 'cancelled-task' }] }),
        ],
      }),
      project('new', 'Planned project', {
        doneWhen: outcome,
        tasks: [task('TODO'), task('CANCELLED')],
      }),
      project('done', 'Finished project', { doneWhen: outcome, completedAt: recent }),
    ],
  },
  { ...PRIVATE, initiatives: [], projects: [project('secret', 'Private project')] },
];

const overview = { data: { me: { id: 'me' }, workspaces: projects } };

type OverviewResult = { data?: unknown; error?: CombinedError };

function setup(readOverview: () => OverviewResult = () => overview) {
  const executeMutation = vi
    .fn()
    .mockImplementationOnce(() =>
      fromValue({ error: new CombinedError({ graphQLErrors: ['Permission denied'] }) }),
    )
    .mockImplementationOnce(() => fromValue({ data: { createProject: { id: 'new-project' } } }));
  const executeQuery = vi.fn(({ query }) =>
    concat([
      fromValue(
        query.definitions[0].name?.value === 'Workspaces'
          ? { data: { workspaces: [PERSONAL, TEAM] } }
          : readOverview(),
      ),
      never,
    ]),
  );
  render(
    <Provider value={{ executeQuery, executeMutation } as unknown as Client}>
      <WorkspaceProvider>
        <NavigationProvider>
          <ProjectList />
        </NavigationProvider>
      </WorkspaceProvider>
    </Provider>,
  );
  return { executeQuery, executeMutation };
}

describe('ProjectList', () => {
  it('groups projects across workspaces and keeps initiatives separate', () => {
    setup();
    const working = within(screen.getByRole('region', { name: 'Working towards an outcome' }));
    const rows = working.getAllByRole('button');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Waiting project');
    expect(rows[0]).toHaveTextContent('Team');
    expect(rows[0]).toHaveTextContent('1 thing needs you');
    expect(rows[0]).toHaveTextContent('1 of 3 done');
    expect(within(rows[0]).getByRole('progressbar')).toHaveAttribute('value', '1');
    expect(rows[1]).toHaveTextContent('Moving');
    expect(rows[2]).toHaveTextContent(/No change for \d+ days/);
    expect(
      within(screen.getByRole('region', { name: 'Lists' })).getByRole('button'),
    ).toHaveTextContent('Tech DebtPersonal2 open');
    expect(
      within(screen.getByRole('region', { name: 'Not started' })).getByRole('button'),
    ).toHaveTextContent('Planned projectTeam1 task');
    expect(
      within(screen.getByRole('region', { name: 'Initiatives' })).getByRole('button'),
    ).toHaveTextContent('Core Experience');
    expect(screen.queryByText('Private project')).not.toBeInTheDocument();
  });

  it('treats a recently cancelled task as activity without including it in progress', () => {
    const outcomeProject = project('recent-cancellation', 'Recent cancellation', {
      doneWhen: outcome,
      tasks: [task('IN_PROGRESS'), task('CANCELLED', { updatedAt: recent })],
    });
    setup(() => ({
      data: {
        me: { id: 'me' },
        workspaces: [{ ...PERSONAL, initiatives: [], projects: [outcomeProject] }],
      },
    }));
    const row = screen.getByRole('button', { name: /Recent cancellation/ });
    expect(row).toHaveTextContent('0 of 1 done');
    expect(row).toHaveTextContent('Moving');
  });

  it('filters all groups to one workspace and folds done projects away', () => {
    setup();
    expect(screen.queryByText('Finished project')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Workspace filter' }));
    fireEvent.click(screen.getByRole('option', { name: 'Team' }));
    expect(screen.queryByText('Quiet project')).not.toBeInTheDocument();
    expect(screen.getByText('Waiting project')).toBeVisible();
    const toggle = screen.getByRole('button', { name: '1 done' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Finished project')).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.queryByText('Finished project')).not.toBeInTheDocument();
  });

  it('refreshes another workspace when its filter is selected and while the overview stays visible', () => {
    vi.useFakeTimers();
    let version = 'before';
    setup(() => ({
      data: {
        me: { id: 'me' },
        workspaces: [
          projects[0],
          { ...TEAM, initiatives: [], projects: [project('list', `Studio ${version}`)] },
        ],
      },
    }));
    expect(screen.getByText('Studio before')).toBeVisible();

    version = 'after selecting';
    fireEvent.click(screen.getByRole('button', { name: 'Workspace filter' }));
    fireEvent.click(screen.getByRole('option', { name: 'Team' }));
    expect(screen.getByText('Studio after selecting')).toBeVisible();

    version = 'after polling';
    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.getByText('Studio after polling')).toBeVisible();
  });

  it('creates in the filtered workspace, preserves the draft on failure, and refreshes on success', async () => {
    const { executeMutation, executeQuery } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Workspace filter' }));
    fireEvent.click(screen.getByRole('option', { name: 'Team' }));
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    fireEvent.change(screen.getByLabelText('Project name'), {
      target: { value: '  New project  ' },
    });
    fireEvent.change(screen.getByLabelText('Description (optional)'), {
      target: { value: '  Description  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Permission denied');
    expect(screen.getByLabelText('Project name')).toHaveValue('  New project  ');
    expect(executeMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: {
          input: { name: 'New project', description: 'Description', workspaceId: TEAM.id },
        },
      }),
      expect.anything(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(executeQuery).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ kind: 'Document' }) }),
      expect.objectContaining({ requestPolicy: 'network-only' }),
    );
  });

  it('offers to retry a failed overview load', async () => {
    const { executeQuery } = setup(() => ({
      error: new CombinedError({ networkError: new Error('Offline') }),
    }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load projects');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(executeQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ requestPolicy: 'network-only' }),
    );
  });

  it('shows an empty state when the member has no projects', () => {
    setup(() => ({ data: { me: { id: 'me' }, workspaces: [] } }));
    expect(screen.getByText('No projects yet')).toBeVisible();
  });
});
