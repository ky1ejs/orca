vi.mock('../../graphql/uploads.js', () => ({
  createBatchUploader: () => async () => ['pending'],
  createAttachmentUploader: () => mockUpload,
}));
// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import {
  AttachmentKind,
  DecisionStatus,
  TaskStatus,
  TaskPriority,
} from '../../graphql/__generated__/generated.js';
import { SessionStatus } from '../../../shared/session-status.js';

const mockUpload = vi.fn().mockResolvedValue('uploaded-file');
const mockUpdateTask = vi.fn().mockResolvedValue({});
const mockArchiveTask = vi.fn().mockResolvedValue({});
const mockAddComment = vi.fn();
const mockRefreshSessions = vi.fn();
const mockGoToParent = vi.fn();
const mockNavigate = vi.fn();
const mockUpdateDirectory = vi.fn();
const mockAgentStop = vi.fn().mockResolvedValue(undefined);

let mockSessions: { id: string; status: SessionStatus }[] = [];
let mockTask: {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  isBlocked: boolean;
  priority: TaskPriority;
  projectId: string;
  displayId: string;
  project: { name: string };
  assignee: { id: string; name: string; email: string } | null;
  labels: { id: string; name: string; color: string }[];
  isExternal: boolean;
  attachments: {
    id: string;
    filename: string;
    mimeType: string;
    kind: AttachmentKind;
    byteSize: number;
  }[];
  parent?: {
    id: string;
    displayId: string;
    title: string;
    status: TaskStatus;
    isBlocked: boolean;
  } | null;
  subTasks?: {
    id: string;
    displayId: string;
    title: string;
    status: TaskStatus;
    isBlocked: boolean;
  }[];
  blockingDecisions?: {
    id: string;
    displayId: string;
    question: string;
    title?: string;
    status: DecisionStatus;
    decider: { id: string; name: string };
    activeBlockedTaskCount?: number | null;
    blockedTasks: { id: string }[];
  }[];
} | null = null;
let mockFetching = false;
let mockError: { message: string; graphQLErrors?: { path: (string | number)[] }[] } | null = null;

vi.mock('../../hooks/useGraphQL.js', () => ({
  useTask: () => ({
    data: mockTask ? { task: mockTask } : null,
    fetching: mockFetching,
    error: mockError,
    refetch: vi.fn(),
  }),
  useUpdateTask: () => ({ updateTask: mockUpdateTask }),
  useCreateTask: () => ({ createTask: vi.fn().mockResolvedValue({}) }),
  useArchiveTask: () => ({ archiveTask: mockArchiveTask }),
  useWorkspaceMembers: () => ({
    data: {
      workspace: {
        members: [
          { user: { id: 'u1', name: 'Alice', email: 'alice@test.com' }, role: 'OWNER' },
          { user: { id: 'u2', name: 'Bob', email: 'bob@test.com' }, role: 'MEMBER' },
        ],
      },
    },
    fetching: false,
  }),
  useMe: () => ({ data: { me: { id: 'u1' } } }),
  useAnswerDecision: () => ({ answerDecision: vi.fn().mockResolvedValue({}) }),
  useReopenDecision: () => ({ reopenDecision: vi.fn().mockResolvedValue({}) }),
  useLabels: () => ({
    data: { labels: [{ id: 'l1', name: 'Bug', color: '#FF0000', workspaceId: 'ws-1' }] },
    fetching: false,
  }),
  useLinkPullRequest: () => ({
    linkPullRequest: vi.fn(),
    fetching: false,
  }),
  useUnlinkPullRequest: () => ({
    unlinkPullRequest: vi.fn(),
    fetching: false,
  }),
  useCreateTaskRelationship: () => ({
    createTaskRelationship: vi.fn(),
    fetching: false,
  }),
  useRemoveTaskRelationship: () => ({
    removeTaskRelationship: vi.fn(),
    fetching: false,
  }),
  useTaskActivity: () => ({
    data: null,
    fetching: false,
    error: null,
    refetch: vi.fn(),
  }),
  COMMENTS_SHOWN: 200,
  useComments: () => ({ comments: [], fetching: false, error: undefined }),
  useAddComment: () => ({ addComment: mockAddComment }),
}));

// The open page, kept outside React so the mock can update it like the real provider does.
const navStore = vi.hoisted(() => {
  const first = { view: 'task', id: 'task-1' } as Record<string, unknown>;
  let current = first;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(next: Record<string, unknown>) {
      current = next;
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset() {
      current = first;
    },
  };
});

vi.mock('../../navigation/context.js', async () => {
  const { useEffect, useSyncExternalStore } = await import('react');
  return {
    useNameCurrentPage: (names: Record<string, unknown> | null) => {
      useEffect(() => {
        if (names) navStore.set({ ...navStore.get(), ...names });
      }, [names]);
    },
    useNavigation: () => ({
      current: useSyncExternalStore(navStore.subscribe, navStore.get),
      goToParent: mockGoToParent,
      navigate: (state: Record<string, unknown>) => {
        mockNavigate(state);
        navStore.set(state);
      },
      replace: navStore.set,
    }),
  };
});

vi.mock('../../workspace/context.js', () => ({
  useWorkspace: () => ({ currentWorkspace: { id: 'ws-1', slug: 'test-ws' } }),
}));

vi.mock('../../workspace/workspace-data-context.js', () => ({
  useWorkspaceData: () => ({
    workspace: undefined,
    error: undefined,
    projects: [
      { id: 'proj-1', name: 'Test Project' },
      { id: 'proj-2', name: 'Other Project' },
    ],
    initiatives: [],
    inboxTasks: [],
    fetching: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('../../hooks/useProjectDirectory.js', () => ({
  useProjectDirectory: () => ({
    directory: '/tmp/project',
    loading: false,
    updateDirectory: mockUpdateDirectory,
  }),
}));

let mockWorktreeData: {
  task_id: string;
  worktree_path: string;
  branch_name: string;
  base_branch: string;
  repo_path: string;
  created_at: string;
  updated_at: string;
} | null = null;
const mockRemoveWorktree = vi.fn().mockResolvedValue(undefined);

vi.mock('../../hooks/useWorktree.js', () => ({
  useWorktree: () => ({
    worktree: mockWorktreeData,
    safety: null,
    loading: false,
    removeWorktree: mockRemoveWorktree,
    refetch: vi.fn(),
  }),
}));

// No longer mock useTerminalSessions — sessions are now passed as props

vi.mock('../../hooks/useSessionActivity.js', () => ({
  useSessionActivity: () => new Set<string>(),
}));

vi.mock('../terminal/AgentStatus.js', () => ({
  AgentStatus: ({ status }: { status: string }) => <span data-testid="agent-status">{status}</span>,
}));

vi.mock('../markdown/MarkdownRenderer.js', () => ({
  MarkdownRenderer: ({ content }: { content: string }) => <div>{content}</div>,
}));

vi.mock('../layout/Skeleton.js', () => ({
  TaskDetailSkeleton: () => <div data-testid="skeleton">Loading...</div>,
}));

vi.mock('../labels/LabelBadge.js', () => ({
  LabelBadge: () => null,
}));

vi.mock('../labels/LabelPicker.js', () => ({
  LabelPicker: () => null,
}));

vi.mock('./TaskRelationshipList.js', () => ({
  TaskRelationshipList: () => null,
}));

vi.mock('./graph/TaskGraphView.js', () => ({
  TaskGraphView: ({ taskId }: { taskId: string }) => (
    <div data-testid="task-graph-stub">graph of {taskId}</div>
  ),
}));

vi.mock('./TaskSubTaskList.js', () => ({
  TaskSubTaskList: () => <div data-testid="sub-task-list" />,
}));

// Mock window.orca
(window as unknown as Record<string, unknown>).orca = {
  agent: {
    launch: vi.fn().mockResolvedValue({ success: true }),
    stop: mockAgentStop,
    restart: vi.fn().mockResolvedValue({ success: true }),
    status: vi.fn(),
  },
  settings: {
    getAll: vi.fn().mockResolvedValue({}),
    set: vi.fn().mockResolvedValue(undefined),
  },
  worktree: {
    get: vi.fn().mockResolvedValue(null),
    remove: vi.fn().mockResolvedValue({ ok: true }),
    safety: vi.fn().mockResolvedValue(null),
    list: vi.fn().mockResolvedValue([]),
  },
  shell: {
    openPath: vi.fn().mockResolvedValue(undefined),
    hasVscode: vi.fn().mockResolvedValue(false),
    openInVscode: vi.fn().mockResolvedValue(undefined),
  },
};

beforeEach(() => {
  navStore.reset();
  mockTask = {
    id: 'task-1',
    title: 'Test Task',
    description: 'A test description',
    status: TaskStatus.InProgress,
    isBlocked: false,
    priority: TaskPriority.Medium,
    projectId: 'proj-1',
    displayId: 'TST-1',
    project: { name: 'Test Project' },
    assignee: null,
    labels: [],
    isExternal: false,
    attachments: [],
    parent: null,
    subTasks: [],
    blockingDecisions: [],
  };
  mockSessions = [];
  mockFetching = false;
  mockError = null;
  mockWorktreeData = null;
});

afterEach(cleanup);

// Dynamic import to pick up the mocks
async function importAndRender(taskId = 'task-1') {
  const { TaskDetail } = await import('./TaskDetail.js');
  const { PreferencesProvider } = await import('../../preferences/context.js');
  const { TaskHeaderProvider } = await import('./TaskHeaderContext.js');
  const taskView = (id: string) => (
    <PreferencesProvider>
      <TaskHeaderProvider>
        <TaskDetail taskId={id} sessions={mockSessions} refreshSessions={mockRefreshSessions} />
      </TaskHeaderProvider>
    </PreferencesProvider>
  );
  const rendered = render(taskView(taskId));
  return { ...rendered, rerenderTask: (id: string) => rendered.rerender(taskView(id)) };
}

describe('TaskDetail', () => {
  describe('rendering', () => {
    it('renders task content immediately when data is available', async () => {
      await importAndRender();

      expect(screen.getByText('Test Task')).toBeInTheDocument();
      expect(screen.getByText('TST-1')).toBeInTheDocument();
      expect(screen.getByText('A test description')).toBeInTheDocument();
      expect(screen.queryByTestId('skeleton')).not.toBeInTheDocument();
    });

    it('shows the blocked tag beside the only status control', async () => {
      mockTask!.isBlocked = true;
      await importAndRender();

      const tag = screen.getByText('Blocked', { exact: true });
      expect(tag.previousElementSibling).toContainElement(screen.getByTestId('status-chip'));
      expect(screen.getAllByRole('button', { name: 'Change status' })).toHaveLength(1);
    });

    it('says nothing about blocking on a task that can go ahead', async () => {
      await importAndRender();
      expect(screen.queryByText('Blocked')).not.toBeInTheDocument();
    });

    it.each(['screen.png', 'report.pdf', 'notes.md', 'app.log'])(
      'uploads %s to the displayed task',
      async (name) => {
        await importAndRender();
        const attachmentSection = screen.getByRole('region', { name: /Attachments/ });
        fireEvent.change(within(attachmentSection).getByLabelText('Attach files'), {
          target: { files: [new File(['abc'], name)] },
        });
        expect(mockUpload).toHaveBeenCalledWith(
          'TASK',
          'task-1',
          expect.objectContaining({ name }),
        );
        expect(await screen.findByTestId('attachment-uploaded-file')).toHaveTextContent(name);
      },
    );

    it('shows the parent task above the title of a sub-task', async () => {
      mockTask!.parent = {
        id: 'parent-1',
        displayId: 'TST-0',
        title: 'Parent work',
        status: TaskStatus.Todo,
        isBlocked: false,
      };

      await importAndRender();

      expect(screen.getByTestId('parent-task-link')).toHaveTextContent(
        'Sub-task ofTST-0Parent work',
      );
      fireEvent.click(screen.getByText('Parent work'));
      expect(mockNavigate).toHaveBeenCalledWith({ view: 'task', id: 'parent-1' });
    });

    it('says when the parent task is blocked', async () => {
      mockTask!.parent = {
        id: 'parent-1',
        displayId: 'TST-0',
        title: 'Parent work',
        status: TaskStatus.Todo,
        isBlocked: true,
      };

      await importAndRender();

      expect(screen.getByRole('button', { name: /Parent work/ })).toHaveTextContent('Blocked');
    });

    it('detaches a sub-task from its parent', async () => {
      mockTask!.parent = {
        id: 'parent-1',
        displayId: 'TST-0',
        title: 'Parent work',
        status: TaskStatus.Todo,
        isBlocked: false,
      };

      await importAndRender();

      fireEvent.click(screen.getByLabelText('Remove from TST-0'));
      expect(mockUpdateTask).toHaveBeenCalledWith('task-1', { parentId: null });
    });

    it('shows no parent line for a top-level task', async () => {
      await importAndRender();

      expect(screen.queryByTestId('parent-task-link')).not.toBeInTheDocument();
      expect(screen.getByTestId('sub-task-list')).toBeInTheDocument();
    });

    it('shows skeleton when fetching with no prior data', async () => {
      mockTask = null;
      mockFetching = true;

      await importAndRender();

      expect(screen.getByTestId('skeleton')).toBeInTheDocument();
      expect(screen.queryByText('Test Task')).not.toBeInTheDocument();
    });

    it('keeps showing task while refetching (no loading flash)', async () => {
      mockFetching = true;

      await importAndRender();

      expect(screen.getByText('Test Task')).toBeInTheDocument();
      expect(screen.getByText('TST-1')).toBeInTheDocument();
      expect(screen.queryByTestId('skeleton')).not.toBeInTheDocument();
    });

    it('renders error state', async () => {
      mockTask = null;
      mockError = { message: 'Network failure' };

      await importAndRender();

      expect(screen.getByText(/Network failure/)).toBeInTheDocument();
      expect(screen.queryByTestId('skeleton')).not.toBeInTheDocument();
    });

    it('renders "Task not found" when data is absent and not fetching', async () => {
      mockTask = null;

      await importAndRender();

      expect(screen.getByText('Task not found.')).toBeInTheDocument();
    });
  });

  describe('task fields', () => {
    it('renders project chip and lists workspace projects in popover', async () => {
      await importAndRender();

      const projectChip = screen.getAllByTestId('project-chip')[0]!;
      expect(projectChip).toBeInTheDocument();
      // Current project shown in chip trigger
      expect(document.body).toContainAnyByText('Test Project');

      const user = userEvent.setup();
      await user.click(projectChip);
      expect(await screen.findByText('Other Project')).toBeInTheDocument();
      expect(screen.getByText('Inbox (no project)')).toBeInTheDocument();
    });

    it('renders assignee chip and lists workspace members in popover', async () => {
      await importAndRender();

      const assigneeChip = screen.getByTestId('assignee-select');
      expect(assigneeChip).toBeInTheDocument();

      const user = userEvent.setup();
      await user.click(assigneeChip);
      expect(await screen.findByText('Alice')).toBeInTheDocument();
      expect(screen.getByText('Bob')).toBeInTheDocument();
      expect(document.body).toContainAnyByText('Unassigned');
    });

    it('renders description with MarkdownRenderer', async () => {
      await importAndRender();

      expect(screen.getByText('A test description')).toBeInTheDocument();
    });

    it('marks an external task and shows no images from its description', async () => {
      mockTask!.isExternal = true;
      mockTask!.description = 'Look ![x](https://example.com/x.png)';

      await importAndRender();

      expect(screen.getByTestId('external-task-badge')).toHaveTextContent('External');
      expect(screen.queryByRole('img', { name: 'x' })).not.toBeInTheDocument();
    });

    it('shows no External badge for a task created by a person', async () => {
      await importAndRender();
      expect(screen.queryByTestId('external-task-badge')).not.toBeInTheDocument();
    });

    it('shows placeholder when description is absent', async () => {
      mockTask!.description = null;

      await importAndRender();

      expect(screen.getByText('Add a description...')).toBeInTheDocument();
    });
  });

  describe('inline editing', () => {
    it('saves title on Enter', async () => {
      await importAndRender();

      fireEvent.click(screen.getByText('Test Task'));
      const input = screen.getByDisplayValue('Test Task');
      fireEvent.change(input, { target: { value: 'Updated Title' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      await vi.waitFor(() => {
        expect(mockUpdateTask).toHaveBeenCalledWith('task-1', { title: 'Updated Title' });
      });
    });

    it('leaves focus in a description draft when a pending title save completes', async () => {
      let completeSave!: () => void;
      mockUpdateTask.mockReturnValueOnce(
        new Promise((resolve) => {
          completeSave = () => resolve({});
        }),
      );
      await importAndRender();

      await userEvent.click(screen.getByRole('button', { name: 'Test Task' }));
      const title = screen.getByRole('textbox', { name: 'Task title' });
      await userEvent.click(title);
      fireEvent.change(title, { target: { value: 'Updated Title' } });
      fireEvent.keyDown(title, { key: 'Enter' });
      await userEvent.click(screen.getByText('A test description'));
      const description = screen.getByDisplayValue('A test description');
      await userEvent.type(description, ' unfinished');

      completeSave();
      await screen.findByRole('heading', { name: 'Test Task' });

      expect(description).toHaveFocus();
      expect(description).toHaveValue('A test description unfinished');
      expect(mockUpdateTask.mock.calls).toEqual([['task-1', { title: 'Updated Title' }]]);
    });

    it('cancels title edit on Escape without saving', async () => {
      await importAndRender();

      fireEvent.click(screen.getByText('Test Task'));
      const input = screen.getByDisplayValue('Test Task');
      fireEvent.change(input, { target: { value: 'Changed' } });
      fireEvent.keyDown(input, { key: 'Escape' });

      expect(screen.getByText('Test Task')).toBeInTheDocument();
      expect(mockUpdateTask).not.toHaveBeenCalled();
    });

    it('keeps the new title available to retry after a permission failure', async () => {
      mockUpdateTask.mockResolvedValueOnce({
        error: { graphQLErrors: [{ message: 'Forbidden' }], message: '[GraphQL] Forbidden' },
      });
      await importAndRender();

      await userEvent.click(screen.getByRole('button', { name: 'Test Task' }));
      const input = screen.getByRole('textbox', { name: 'Task title' });
      await userEvent.click(input);
      fireEvent.change(input, { target: { value: 'Try again' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden');
      expect(input).toHaveValue('Try again');
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(await screen.findByRole('heading', { name: 'Test Task' })).toBeInTheDocument();
      expect(mockUpdateTask).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('button', { name: 'Test Task' })).toHaveFocus();
    });

    it('enters description edit mode on click', async () => {
      await importAndRender();

      fireEvent.click(screen.getByText('A test description'));

      expect(screen.getByDisplayValue('A test description')).toBeInTheDocument();
    });
  });

  describe('worktree info', () => {
    it('does not show worktree section when no worktree exists', async () => {
      mockWorktreeData = null;
      await importAndRender();

      expect(screen.queryByText('Worktree')).not.toBeInTheDocument();
    });

    it('shows worktree branch and path when worktree exists', async () => {
      mockWorktreeData = {
        task_id: 'task-1',
        worktree_path: '/Users/test/.orca/worktrees/app/feat/TST-1-test',
        branch_name: 'feat/TST-1-test',
        base_branch: 'main',
        repo_path: '/Users/test/projects/app',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      await importAndRender();

      expect(screen.getByText('Worktree')).toBeInTheDocument();
      expect(screen.getByText('feat/TST-1-test')).toBeInTheDocument();
      expect(
        screen.getByText('/Users/test/.orca/worktrees/app/feat/TST-1-test'),
      ).toBeInTheDocument();
    });

    it('shows remove worktree button when worktree exists', async () => {
      mockWorktreeData = {
        task_id: 'task-1',
        worktree_path: '/tmp/wt',
        branch_name: 'feat/TST-1-test',
        base_branch: 'main',
        repo_path: '/tmp/repo',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      await importAndRender();

      expect(screen.getByText('Remove worktree')).toBeInTheDocument();
    });

    it('opens confirmation dialog when remove is clicked', async () => {
      mockWorktreeData = {
        task_id: 'task-1',
        worktree_path: '/tmp/wt',
        branch_name: 'feat/TST-1-test',
        base_branch: 'main',
        repo_path: '/tmp/repo',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      await importAndRender();

      fireEvent.click(screen.getByText('Remove worktree'));

      expect(screen.getByText(/This will permanently remove/)).toBeInTheDocument();
      expect(screen.getByText('Cancel')).toBeInTheDocument();
      expect(screen.getByText('Confirm')).toBeInTheDocument();
    });

    it('calls removeWorktree on confirm', async () => {
      mockWorktreeData = {
        task_id: 'task-1',
        worktree_path: '/tmp/wt',
        branch_name: 'feat/TST-1-test',
        base_branch: 'main',
        repo_path: '/tmp/repo',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      await importAndRender();

      fireEvent.click(screen.getByText('Remove worktree'));
      fireEvent.click(screen.getByText('Confirm'));

      await vi.waitFor(() => {
        expect(mockRemoveWorktree).toHaveBeenCalledWith(false);
      });
    });
  });

  describe('decisions', () => {
    const decision = (id: string, status: DecisionStatus, blockedTaskIds: string[]) => ({
      id,
      displayId: `TST-D${id}`,
      question: `Question ${id}`,
      status,
      decider: { id: 'user-2', name: 'Kai' },
      blockedTasks: blockedTaskIds.map((taskId) => ({ id: taskId })),
    });

    it('keeps the task and opens the decision when the impact read fails', async () => {
      mockTask.isBlocked = true;
      mockTask.blockingDecisions = [
        {
          ...decision('1', DecisionStatus.Open, ['task-1']),
          decider: { id: 'u1', name: 'Alice' },
          activeBlockedTaskCount: null,
        },
      ];
      mockError = {
        message: 'Unavailable',
        graphQLErrors: [{ path: ['task', 'blockingDecisions', 0, 'activeBlockedTaskCount'] }],
      };
      await importAndRender();

      expect(screen.queryByText(/Error loading task/)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Open decision', exact: true }));
      expect(mockNavigate).toHaveBeenCalledWith({ view: 'decision', id: '1', displayId: 'TST-D1' });
    });

    it('lists the decisions the task waits on and opens one on click', async () => {
      mockTask.blockingDecisions = [
        { ...decision('1', DecisionStatus.Open, ['task-1']), title: 'Release approval' },
        decision('2', DecisionStatus.Answered, ['task-1']),
      ];
      await importAndRender();

      const section = screen.getByTestId('task-decisions');
      expect(section).toHaveTextContent('Release approval');
      expect(section).toHaveTextContent('Kai decides');
      expect(section).toHaveTextContent('Question 2');
      expect(section).toHaveTextContent('Answered');

      await userEvent.click(screen.getByText('Release approval'));
      expect(mockNavigate).toHaveBeenCalledWith({
        view: 'decision',
        id: '1',
        displayId: 'TST-D1',
      });
    });

    it('hides a decision that no longer blocks the task and keeps the heading', async () => {
      mockTask.blockingDecisions = [decision('1', DecisionStatus.Open, ['task-9'])];
      await importAndRender();

      expect(screen.getByRole('heading', { name: 'Decisions' })).toBeInTheDocument();
      expect(screen.getByTestId('task-decisions')).toHaveTextContent('No decisions.');
      expect(screen.queryByText('Question 1')).not.toBeInTheDocument();
    });
  });

  describe('address', () => {
    it('names the page by display ID and the task title once the task loads', async () => {
      await importAndRender();

      expect(navStore.get()).toMatchObject({
        view: 'task',
        id: 'task-1',
        displayId: mockTask.displayId,
        taskName: mockTask.title,
      });
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  describe('tabs', () => {
    it('opens on details and switches to the graph', async () => {
      await importAndRender();

      expect(screen.getByTestId('task-detail-tab-details')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(screen.getByText('A test description')).toBeInTheDocument();
      expect(screen.queryByTestId('task-graph-stub')).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('task-detail-tab-graph'));

      expect(screen.getByTestId('task-graph-stub')).toHaveTextContent('graph of task-1');
      expect(screen.queryByText('A test description')).not.toBeInTheDocument();
      expect(screen.getByRole('tabpanel')).toHaveAttribute(
        'aria-labelledby',
        'task-detail-tab-graph',
      );
    });

    it('moves between tabs with the arrow keys', async () => {
      await importAndRender();

      screen.getByTestId('task-detail-tab-details').focus();
      await userEvent.keyboard('{ArrowRight}');

      expect(screen.getByTestId('task-detail-tab-graph')).toHaveFocus();
      expect(screen.getByTestId('task-graph-stub')).toBeInTheDocument();

      await userEvent.keyboard('{ArrowRight}');
      expect(screen.getByTestId('task-detail-tab-details')).toHaveFocus();
      expect(screen.queryByTestId('task-graph-stub')).not.toBeInTheDocument();
    });

    it('puts the tab in the address', async () => {
      await importAndRender();
      await userEvent.click(screen.getByTestId('task-detail-tab-graph'));

      expect(mockNavigate).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'task', id: 'task-1', tab: 'graph' }),
      );
    });

    it('opens on the graph when the address names it', async () => {
      navStore.set({ view: 'task', id: 'task-1', tab: 'graph' });
      await importAndRender();

      expect(screen.getByTestId('task-graph-stub')).toHaveTextContent('graph of task-1');
    });

    it('stays on the graph when another task opens', async () => {
      const { rerenderTask } = await importAndRender();
      await userEvent.click(screen.getByTestId('task-detail-tab-graph'));
      navStore.set({ view: 'task', id: 'task-2', tab: 'graph' });

      rerenderTask('task-2');

      expect(screen.getByTestId('task-graph-stub')).toHaveTextContent('graph of task-2');
    });
  });

  describe('back navigation', () => {
    it('no inline back button (breadcrumbs handle navigation)', async () => {
      await importAndRender();

      expect(screen.queryByText(/Back to Test Project/)).not.toBeInTheDocument();
    });

    it('asks before deleting, then calls goToParent', async () => {
      await importAndRender();

      fireEvent.click(screen.getByText('Delete Task'));
      expect(mockArchiveTask).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      await vi.waitFor(() => {
        expect(mockArchiveTask).toHaveBeenCalledWith('task-1');
        expect(mockGoToParent).toHaveBeenCalled();
      });
    });
  });

  it('clears comment drafts, attachments and errors when a different task opens', async () => {
    mockAddComment.mockResolvedValueOnce({
      error: { graphQLErrors: [{ message: 'Could not post' }], message: 'Could not post' },
    });
    const { rerenderTask } = await importAndRender();
    const activity = within(screen.getByRole('region', { name: 'Activity' }));
    fireEvent.change(activity.getByLabelText('New comment'), {
      target: { value: 'Task one draft' },
    });
    fireEvent.change(activity.getByLabelText('Attach files'), {
      target: { files: [new File(['notes'], 'draft.txt', { type: 'text/plain' })] },
    });
    fireEvent.click(activity.getByRole('button', { name: 'Comment' }));
    expect(await activity.findByRole('alert')).toHaveTextContent('Could not post');
    expect(activity.getByRole('button', { name: 'Remove draft.txt' })).toBeInTheDocument();

    mockTask = { ...mockTask!, id: 'task-2', displayId: 'TST-2', title: 'Second task' };
    rerenderTask('task-2');
    expect(screen.getByRole('textbox', { name: 'New comment' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Remove draft.txt' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Comment' })).toBeDisabled();
  });
});
