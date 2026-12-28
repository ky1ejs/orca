// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TaskStatus } from '../../graphql/__generated__/generated.js';
import { TaskSubTaskList } from './TaskSubTaskList.js';

const mockCreateTask = vi.fn();
const mockUpdateTask = vi.fn();
const mockNavigate = vi.fn();
const mockQuery = vi.fn();

vi.mock('../../hooks/useGraphQL.js', () => ({
  useCreateTask: () => ({ createTask: mockCreateTask }),
  useUpdateTask: () => ({ updateTask: mockUpdateTask }),
}));

vi.mock('../../navigation/context.js', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

vi.mock('urql', () => ({
  useClient: () => ({ query: mockQuery }),
}));

const subTasks = [
  {
    __typename: 'Task' as const,
    id: 's1',
    displayId: 'TST-2',
    title: 'Write the schema',
    status: TaskStatus.Done,
    isBlocked: false,
    parentId: 'p1',
  },
  {
    __typename: 'Task' as const,
    id: 's2',
    displayId: 'TST-3',
    title: 'Build the UI',
    status: TaskStatus.Todo,
    isBlocked: true,
    parentId: 'p1',
  },
];

function renderList(list = subTasks, onMutate = vi.fn()) {
  render(
    <TaskSubTaskList
      subTasks={list}
      taskId="p1"
      workspaceId="ws-1"
      projectId="proj-1"
      onMutate={onMutate}
    />,
  );
  return onMutate;
}

function lookupReturns(task: { id: string; parentId: string | null } | null) {
  mockQuery.mockReturnValue({
    toPromise: () => Promise.resolve({ data: { taskByDisplayId: task } }),
  });
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  mockCreateTask.mockResolvedValue({});
  mockUpdateTask.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TaskSubTaskList', () => {
  it('lists sub-tasks with how many are closed', () => {
    renderList();

    expect(screen.getByText('Write the schema')).toBeInTheDocument();
    expect(screen.getByText('Build the UI')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 closed')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  });

  it('marks the sub-tasks that are blocked', () => {
    renderList();

    const row = (title: string) => screen.getByText(title).closest('[role=button]');
    expect(row('Build the UI')).toHaveTextContent('Blocked');
    expect(row('Write the schema')).not.toHaveTextContent('Blocked');
  });

  it('opens a sub-task when its row is clicked', () => {
    renderList();

    fireEvent.click(screen.getByText('Build the UI'));
    expect(mockNavigate).toHaveBeenCalledWith({ view: 'task', id: 's2' });
  });

  it('creates a new sub-task in the parent project', async () => {
    const onMutate = renderList([]);

    fireEvent.click(screen.getByText('Add sub-task'));
    fireEvent.change(screen.getByLabelText('Sub-task title'), {
      target: { value: 'Write tests' },
    });
    fireEvent.click(screen.getByText('Add'));

    await waitFor(() => expect(onMutate).toHaveBeenCalled());
    expect(mockCreateTask).toHaveBeenCalledWith({
      title: 'Write tests',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      parentId: 'p1',
    });
    // The form stays open for the next title.
    expect(screen.getByLabelText('Sub-task title')).toHaveValue('');
  });

  it('moves an existing task under this one by its ID', async () => {
    lookupReturns({ id: 'other', parentId: null });
    const onMutate = renderList([]);

    fireEvent.click(screen.getByText('Add sub-task'));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-task source' }));
    fireEvent.click(screen.getByRole('option', { name: 'Existing task' }));
    fireEvent.change(screen.getByLabelText('Existing task ID'), {
      target: { value: 'tst-9' },
    });
    fireEvent.click(screen.getByText('Add'));

    await waitFor(() => expect(onMutate).toHaveBeenCalled());
    expect(mockQuery).toHaveBeenCalledWith(expect.anything(), {
      displayId: 'TST-9',
      workspaceId: 'ws-1',
    });
    expect(mockUpdateTask).toHaveBeenCalledWith('other', { parentId: 'p1' });
  });

  it('says so when the existing task is not found', async () => {
    lookupReturns(null);
    renderList([]);

    fireEvent.click(screen.getByText('Add sub-task'));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-task source' }));
    fireEvent.click(screen.getByRole('option', { name: 'Existing task' }));
    fireEvent.change(screen.getByLabelText('Existing task ID'), {
      target: { value: 'TST-404' },
    });
    fireEvent.click(screen.getByText('Add'));

    expect(
      await screen.findByText('Task "TST-404" not found in this workspace'),
    ).toBeInTheDocument();
    expect(mockUpdateTask).not.toHaveBeenCalled();
  });

  it('shows the server error when a move is refused', async () => {
    lookupReturns({ id: 'other', parentId: null });
    mockUpdateTask.mockResolvedValue({
      error: {
        message: '[GraphQL] refused',
        graphQLErrors: [{ message: 'A task cannot be moved under one of its own sub-tasks' }],
      },
    });
    renderList([]);

    fireEvent.click(screen.getByText('Add sub-task'));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-task source' }));
    fireEvent.click(screen.getByRole('option', { name: 'Existing task' }));
    fireEvent.change(screen.getByLabelText('Existing task ID'), {
      target: { value: 'TST-1' },
    });
    fireEvent.click(screen.getByText('Add'));

    expect(
      await screen.findByText('A task cannot be moved under one of its own sub-tasks'),
    ).toBeInTheDocument();
  });

  it('removes a sub-task from the parent without deleting it', async () => {
    const onMutate = renderList();

    fireEvent.click(screen.getByLabelText('Remove TST-3 from sub-tasks'));

    await waitFor(() => expect(onMutate).toHaveBeenCalled());
    expect(mockUpdateTask).toHaveBeenCalledWith('s2', { parentId: null });
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
