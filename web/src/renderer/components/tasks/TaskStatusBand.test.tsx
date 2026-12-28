// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  CheckStatus,
  DecisionStatus,
  ReviewStatus,
  TaskStatus,
  type TaskQuery,
} from '../../graphql/__generated__/generated.js';

const answerDecision = vi.fn();
const undoDecision = vi.fn();
const useDecision = vi.fn();
const useTaskHeaderControls = vi.fn();
const useTaskLaunching = vi.fn();
const useTaskStartAction = vi.fn();
const navigate = vi.fn();
let platformKind: 'electron' | 'browser' = 'electron';

vi.mock('../../hooks/useGraphQL.js', () => ({
  useDecision,
  useAnswerDecision: () => ({ answerDecision }),
  useUndoDecision: () => ({ undoDecision }),
}));
vi.mock('../../navigation/context.js', () => ({ useNavigation: () => ({ navigate }) }));
vi.mock('../../platform/usePlatform.js', () => ({ usePlatform: () => ({ kind: platformKind }) }));

vi.mock('./TaskHeaderContext.js', () => ({
  useTaskHeaderControls,
  useTaskLaunching,
  useTaskStartAction,
}));

type Task = NonNullable<TaskQuery['task']>;
const baseTask = (): Task =>
  ({
    id: 'task-1',
    displayId: 'ORCA-1',
    title: 'Write a feature',
    description: null,
    isExternal: false,
    status: TaskStatus.Todo,
    isBlocked: false,
    priority: 'MEDIUM',
    projectId: 'project-1',
    project: { id: 'project-1', name: 'Project', defaultDirectory: null, __typename: 'Project' },
    assignee: null,
    labels: [],
    pullRequests: [],
    relationships: [],
    parentId: null,
    parent: null,
    subTasks: [],
    blockingDecisions: [],
    archivedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    pullRequestsChangedAt: null,
    attachments: [],
    __typename: 'Task',
  }) as Task;

function decision(deciderId: string): Task['blockingDecisions'][number] {
  return {
    id: 'decision-1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    displayId: 'ORCA-D1',
    question: 'Ship the change?',
    title: 'Ship the change?',
    kind: null,
    status: DecisionStatus.Open,
    options: [
      { key: 'A', title: 'Yes, ship it', __typename: 'DecisionOption' },
      { key: 'B', title: 'Wait', __typename: 'DecisionOption' },
    ],
    recommendedOption: 'A',
    recommendationReason: null,
    decider: { id: deciderId, name: 'Kyle', __typename: 'User' },
    activeBlockedTaskCount: 4,
    blockedTasks: [{ id: 'task-1', __typename: 'Task' }],
    __typename: 'Decision',
  };
}

async function renderBand(
  task = baseTask(),
  directory: string | null = '/repo',
  directoryLoading = false,
) {
  const { TaskStatusBand } = await import('./TaskStatusBand.js');
  const onMutate = vi.fn();
  const band = (value: Task) => (
    <TaskStatusBand
      task={value}
      meId="me"
      projectDirectory={directory}
      directoryLoading={directoryLoading}
      onMutate={onMutate}
    />
  );
  const rendered = render(band(task));
  return { ...rendered, onMutate, update: (next: Task) => rendered.rerender(band(next)) };
}

afterEach(cleanup);

beforeEach(() => {
  answerDecision.mockReset().mockResolvedValue({});
  undoDecision.mockReset().mockResolvedValue({ data: { reopenDecision: { id: 'decision-1' } } });
  navigate.mockReset();
  useDecision.mockReset();
  useTaskHeaderControls.mockReset().mockReturnValue({ taskId: 'task-1' });
  useTaskLaunching.mockReset().mockReturnValue({ launching: false });
  useTaskStartAction.mockReset();
  platformKind = 'electron';
});

describe('TaskStatusBand', () => {
  it('offers the recommended answer for a decision I decide and lets me undo it', async () => {
    const task = baseTask();
    task.isBlocked = true;
    task.blockingDecisions = [decision('me')];
    const answeredAt = '2026-01-02T00:00:00Z';
    answerDecision.mockResolvedValue({ data: { answerDecision: { answeredAt } } });
    useDecision.mockReturnValue({
      data: { decision: { status: DecisionStatus.Answered, answeredAt } },
    });
    const { update, onMutate } = await renderBand(task);

    expect(screen.getByText('Waiting on you')).toBeInTheDocument();
    answerDecision.mockResolvedValueOnce({ error: { message: 'The decision changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Review the options');
    expect(onMutate).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    await waitFor(() =>
      expect(answerDecision).toHaveBeenCalledWith('decision-1', {
        chosenOption: 'A',
        quickAnswer: true,
        ifUpdatedAt: task.blockingDecisions[0].updatedAt,
      }),
    );
    await screen.findByRole('button', { name: 'Undo' });
    const refreshed = {
      ...task,
      blockingDecisions: [{ ...decision('me'), id: 'decision-2', title: 'Second blocker' }],
    };
    update(refreshed);
    expect(screen.getByText('Second blocker')).toBeInTheDocument();
    useDecision.mockReturnValue({
      data: { decision: { status: DecisionStatus.Answered, answeredAt: '2026-01-03' } },
    });
    update(refreshed);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    useDecision.mockReturnValue({
      data: { decision: { status: DecisionStatus.Answered, answeredAt } },
    });
    update(refreshed);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(undoDecision).toHaveBeenCalledWith('decision-1', {
        answeredAt,
        allowAcknowledged: false,
      }),
    );
  });

  it('keeps independent receipts when two blockers are answered and undone in reverse order', async () => {
    const first = { ...decision('me'), title: 'First blocker' };
    const second = { ...first, id: 'decision-2', displayId: 'ORCA-D2', title: 'Second blocker' };
    const task = { ...baseTask(), isBlocked: true, blockingDecisions: [first, second] };
    const versions: Record<string, string> = {
      [first.id]: '2026-01-02T00:00:00Z',
      [second.id]: '2026-01-03T00:00:00Z',
    };
    answerDecision.mockImplementation(async (id: string) => ({
      data: { answerDecision: { answeredAt: versions[id] } },
    }));
    useDecision.mockImplementation((id: string) => ({
      data: { decision: { status: DecisionStatus.Answered, answeredAt: versions[id] } },
      refetch: vi.fn(),
    }));
    const { update } = await renderBand(task);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    const receiptFor = (title: string) =>
      screen.getByText(`Answer recorded for ${title}.`).closest('li')!;
    await screen.findByText('Answer recorded for First blocker.');
    update({ ...task, blockingDecisions: [second] });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    await screen.findByText('Answer recorded for Second blocker.');
    update({ ...task, blockingDecisions: [], isBlocked: false });

    undoDecision.mockResolvedValueOnce({
      error: { graphQLErrors: [], message: 'Could not reopen second blocker' },
    });
    fireEvent.click(within(receiptFor(second.title)).getByRole('button', { name: 'Undo' }));
    expect(await within(receiptFor(second.title)).findByRole('alert')).toHaveTextContent(
      'Could not reopen second blocker',
    );
    fireEvent.click(within(receiptFor(second.title)).getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(screen.queryByText('Answer recorded for Second blocker.')).toBeNull(),
    );
    expect(undoDecision).toHaveBeenLastCalledWith(second.id, {
      answeredAt: versions[second.id],
      allowAcknowledged: false,
    });

    fireEvent.click(within(receiptFor(first.title)).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
    expect(undoDecision).toHaveBeenLastCalledWith(first.id, {
      answeredAt: versions[first.id],
      allowAcknowledged: false,
    });
  });

  it('refreshes the decision after a stale Undo and hides the old receipt', async () => {
    const task = { ...baseTask(), isBlocked: true, blockingDecisions: [decision('me')] };
    const answeredAt = '2026-01-02T00:00:00Z';
    const refetch = vi.fn();
    answerDecision.mockResolvedValue({ data: { answerDecision: { answeredAt } } });
    undoDecision.mockResolvedValue({
      error: { graphQLErrors: [], message: 'This answer has already changed' },
    });
    useDecision.mockReturnValue({
      data: { decision: { status: DecisionStatus.Answered, answeredAt } },
      refetch,
    });
    const { update } = await renderBand(task);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(refetch).toHaveBeenCalledWith({ requestPolicy: 'network-only' }));
    useDecision.mockReturnValue({ data: { decision: { status: DecisionStatus.Open } }, refetch });
    update(task);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it.each([5, 100, null])('opens the decision before answering for impact %s', async (impact) => {
    const task = baseTask();
    task.isBlocked = true;
    task.blockingDecisions = [{ ...decision('me'), activeBlockedTaskCount: impact }];
    await renderBand(task);

    expect(screen.queryByRole('button', { name: 'Yes, ship it' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open decision' }));
    expect(navigate).toHaveBeenCalledWith({
      view: 'decision',
      id: 'decision-1',
      displayId: 'ORCA-D1',
    });
    expect(answerDecision).not.toHaveBeenCalled();
  });

  it('opens the decision if the server rejects a recommendation whose impact grew', async () => {
    const task = baseTask();
    task.isBlocked = true;
    task.blockingDecisions = [decision('me')];
    answerDecision.mockResolvedValue({
      error: { graphQLErrors: [{ extensions: { code: 'DECISION_REVIEW_REQUIRED' } }] },
    });
    await renderBand(task);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        view: 'decision',
        id: 'decision-1',
        displayId: 'ORCA-D1',
      }),
    );
  });

  it('links to someone else’s decision when it blocks the task', async () => {
    const task = baseTask();
    task.isBlocked = true;
    task.blockingDecisions = [decision('someone-else')];
    task.relationships = [
      {
        __typename: 'TaskRelationship',
        id: 'link',
        type: 'BLOCKS',
        displayType: 'BLOCKED_BY',
        createdAt: task.createdAt,
        relatedTask: {
          __typename: 'Task',
          id: 'archived',
          displayId: 'ORCA-2',
          title: 'Archived',
          status: TaskStatus.Todo,
          isBlocked: false,
          archivedAt: task.createdAt,
        },
      },
    ];
    await renderBand(task);

    expect(screen.getByText('Blocked by')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ORCA-D1' }));
    expect(navigate).toHaveBeenCalledWith({
      view: 'decision',
      id: 'decision-1',
      displayId: 'ORCA-D1',
    });
  });

  it('shows pull request review and CI state, then how long it has been quiet', async () => {
    const task = baseTask();
    task.status = TaskStatus.InReview;
    task.pullRequests = [
      {
        id: 'pr-1',
        number: 10,
        title: 'Pull request',
        url: 'https://example.test/pr/10',
        status: 'OPEN',
        reviewStatus: ReviewStatus.None,
        checkStatus: CheckStatus.InProgress,
        repository: 'example/repo',
        headBranch: 'change',
        author: 'Kyle',
        draft: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        __typename: 'PullRequest',
      },
    ];
    const { update } = await renderBand(task);

    expect(screen.getByText(/Pull request review pending · CI running/)).toBeInTheDocument();
    expect(screen.getByText(/Quiet for/)).toBeInTheDocument();
    update({
      ...task,
      pullRequests: task.pullRequests.map((pr) => ({ ...pr, updatedAt: new Date().toISOString() })),
    });
    expect(screen.queryByText(/Quiet for/)).not.toBeInTheDocument();
    update({ ...task, pullRequests: task.pullRequests.map((pr) => ({ ...pr, status: 'MERGED' })) });
    expect(screen.getByText(/Pull request merged/)).toBeInTheDocument();
    update({ ...task, pullRequests: task.pullRequests.map((pr) => ({ ...pr, status: 'CLOSED' })) });
    expect(screen.getByText(/Pull request closed/)).toBeInTheDocument();

    for (const [checkStatus, label] of [
      [CheckStatus.Cancelled, 'CI cancelled'],
      [CheckStatus.Neutral, 'CI neutral'],
    ] as const) {
      update({ ...task, pullRequests: task.pullRequests.map((pr) => ({ ...pr, checkStatus })) });
      expect(screen.getByText(new RegExp(label))).toBeInTheDocument();
    }
  });

  it('asks for a project folder before launch and hides the agent button in a browser', async () => {
    const task = baseTask();
    const setFolder = document.createElement('button');
    const onChoose = vi.fn();
    setFolder.addEventListener('click', onChoose);
    setFolder.dataset.testid = 'set-project-directory';
    document.body.append(setFolder);
    const { unmount } = await renderBand(task, null);
    fireEvent.click(screen.getByRole('button', { name: 'Choose project folder' }));
    expect(onChoose).toHaveBeenCalledTimes(1);
    unmount();
    setFolder.remove();

    platformKind = 'browser';
    await renderBand(task, null);
    expect(screen.queryByRole('button', { name: 'Start agent' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose project folder' })).not.toBeInTheDocument();
  });

  it('opens the project picker for an Inbox task', async () => {
    const picker = document.createElement('button');
    picker.dataset.testid = 'project-chip';
    const choose = vi.fn();
    picker.addEventListener('click', choose);
    document.body.append(picker);
    try {
      await renderBand({ ...baseTask(), projectId: null, project: null }, null);
      fireEvent.click(screen.getByRole('button', { name: 'Choose project' }));
      expect(choose).toHaveBeenCalledOnce();
      expect(
        screen.queryByRole('button', { name: 'Choose project folder' }),
      ).not.toBeInTheDocument();
    } finally {
      picker.remove();
    }
  });

  it('uses the shared start action only when an agent can start', async () => {
    const invoke = vi.fn();
    useTaskStartAction.mockReturnValue({ current: { taskId: 'task-1', invoke } });
    const task = baseTask();
    const { update } = await renderBand(task);
    fireEvent.click(screen.getByRole('button', { name: 'Start agent' }));
    expect(invoke).toHaveBeenCalledOnce();
    useTaskLaunching.mockReturnValue({ launching: true });
    update(task);
    expect(screen.getByRole('button', { name: 'Starting agent…' })).toBeDisabled();
    useTaskLaunching.mockReturnValue({ launching: false });
    useTaskHeaderControls.mockReturnValue({ taskId: 'task-1', activeSession: { id: 'session' } });
    update(task);
    expect(screen.getByText('Agent active')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start agent' })).not.toBeInTheDocument();
  });

  it('disables launch while the selected project directory is loading', async () => {
    const invoke = vi.fn();
    useTaskStartAction.mockReturnValue({ current: { taskId: 'task-1', invoke } });
    await renderBand(baseTask(), '/previous-folder', true);
    const start = screen.getByRole('button', { name: 'Start agent' });
    expect(start).toBeDisabled();
    fireEvent.click(start);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('confirms undo of an acknowledged answer without relaxing its timestamp guard', async () => {
    const task = { ...baseTask(), isBlocked: true, blockingDecisions: [decision('me')] };
    const answeredAt = '2026-01-02T00:00:00Z';
    answerDecision.mockResolvedValue({ data: { answerDecision: { answeredAt } } });
    useDecision.mockReturnValue({
      data: { decision: { status: DecisionStatus.Answered, answeredAt } },
    });
    undoDecision
      .mockResolvedValueOnce({
        error: { graphQLErrors: [{ extensions: { code: 'ANSWER_ACKNOWLEDGED' } }] },
      })
      .mockResolvedValue({});
    await renderBand(task);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    const confirm = await screen.findByRole('button', { name: 'Reopen anyway' });
    expect(undoDecision).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(undoDecision).toHaveBeenLastCalledWith('decision-1', {
        answeredAt,
        allowAcknowledged: true,
      }),
    );
  });

  it.each([TaskStatus.Done, TaskStatus.Cancelled])(
    'hides the band for %s tasks',
    async (status) => {
      const task = baseTask();
      task.status = status;
      const { container } = await renderBand(task);
      expect(container).toBeEmptyDOMElement();
    },
  );
});
