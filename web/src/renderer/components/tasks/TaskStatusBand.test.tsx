// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  CheckStatus,
  DecisionStatus,
  ReviewStatus,
  TaskStatus,
  type TaskQuery,
} from '../../graphql/__generated__/generated.js';

const answerDecision = vi.fn();
const reopenDecision = vi.fn();
const navigate = vi.fn();
let platformKind: 'electron' | 'browser' = 'electron';

vi.mock('../../hooks/useGraphQL.js', () => ({
  useAnswerDecision: () => ({ answerDecision }),
  useReopenDecision: () => ({ reopenDecision }),
}));
vi.mock('../../navigation/context.js', () => ({ useNavigation: () => ({ navigate }) }));
vi.mock('../../platform/usePlatform.js', () => ({ usePlatform: () => ({ kind: platformKind }) }));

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
    blockedTasks: [{ id: 'task-1', __typename: 'Task' }],
    __typename: 'Decision',
  };
}

async function renderBand(task = baseTask(), directory: string | null = '/repo') {
  const { TaskStatusBand } = await import('./TaskStatusBand.js');
  return render(
    <TaskStatusBand
      task={task}
      meId="me"
      projectDirectory={directory}
      directoryLoading={false}
      onMutate={vi.fn()}
    />,
  );
}

afterEach(() => {
  cleanup();
  answerDecision.mockReset().mockResolvedValue({});
  reopenDecision.mockReset().mockResolvedValue({});
  navigate.mockReset();
  platformKind = 'electron';
});

describe('TaskStatusBand', () => {
  it('offers the recommended answer for a decision I decide and lets me undo it', async () => {
    const task = baseTask();
    task.isBlocked = true;
    task.blockingDecisions = [decision('me')];
    await renderBand(task);

    expect(screen.getByText('Waiting on you')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship it' }));
    await waitFor(() =>
      expect(answerDecision).toHaveBeenCalledWith('decision-1', { chosenOption: 'A' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Undo answer' }));
    await waitFor(() => expect(reopenDecision).toHaveBeenCalledWith('decision-1'));
  });

  it('links to someone else’s decision when it blocks the task', async () => {
    const task = baseTask();
    task.isBlocked = true;
    task.blockingDecisions = [decision('someone-else')];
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
    await renderBand(task);

    expect(screen.getByText(/Pull request review pending · CI running/)).toBeInTheDocument();
    expect(screen.getByText(/Quiet for/)).toBeInTheDocument();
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
