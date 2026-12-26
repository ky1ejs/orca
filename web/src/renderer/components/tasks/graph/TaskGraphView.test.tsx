// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import {
  TaskGraphEdgeKind,
  TaskPriority,
  TaskStatus,
} from '../../../graphql/__generated__/generated.js';
import type { TaskGraphData } from './graph-elements.js';

const mockNavigate = vi.fn();
const mockUseTaskGraph = vi.fn();

vi.mock('../../../hooks/useGraphQL.js', () => ({
  useTaskGraph: (taskId: string, depth: number) => mockUseTaskGraph(taskId, depth),
}));

vi.mock('../../../navigation/context.js', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

// jsdom has no canvas; the canvas's drawing is covered by graph-elements tests.
vi.mock('./TaskGraphCanvas.js', () => ({
  TaskGraphCanvas: ({
    graph,
    onOpenTask,
  }: {
    graph: TaskGraphData;
    onOpenTask: (id: string) => void;
  }) => (
    <div data-testid="canvas-stub">
      {graph.nodes.length} nodes
      <button type="button" onClick={() => onOpenTask('t2')}>
        tap t2
      </button>
    </div>
  ),
}));

function node(id: string) {
  return {
    __typename: 'Task' as const,
    id,
    displayId: `ORCA-${id}`,
    title: `Task ${id}`,
    status: TaskStatus.Todo,
    isBlocked: false,
    priority: TaskPriority.None,
    archivedAt: null,
  };
}

function graphFor(rootTaskId: string, others: string[], truncated = false): TaskGraphData {
  return {
    __typename: 'TaskGraph',
    rootTaskId,
    truncated,
    nodes: [node(rootTaskId), ...others.map(node)],
    edges: others.map((id) => ({
      __typename: 'TaskGraphEdge' as const,
      id: `BLOCKS:r-${id}`,
      kind: TaskGraphEdgeKind.Blocks,
      sourceTaskId: rootTaskId,
      targetTaskId: id,
    })),
  };
}

function returns(result: { graph?: TaskGraphData; fetching?: boolean; error?: Error }) {
  mockUseTaskGraph.mockReturnValue({
    data: result.graph ? { taskGraph: result.graph } : undefined,
    fetching: result.fetching ?? false,
    error: result.error,
  });
}

async function renderView(taskId = 't1') {
  const { TaskGraphView } = await import('./TaskGraphView.js');
  return render(<TaskGraphView taskId={taskId} />);
}

afterEach(cleanup);

describe('TaskGraphView', () => {
  it('asks for two links by default and for the depth picked', async () => {
    returns({ graph: graphFor('t1', ['t2']) });
    await renderView();

    expect(mockUseTaskGraph).toHaveBeenLastCalledWith('t1', 2);
    await userEvent.click(screen.getByTestId('task-graph-depth-3'));

    expect(mockUseTaskGraph).toHaveBeenLastCalledWith('t1', 3);
    expect(screen.getByTestId('task-graph-depth-3')).toHaveAttribute('aria-checked', 'true');
  });

  it('draws the graph and opens a task tapped on the canvas', async () => {
    returns({ graph: graphFor('t1', ['t2', 't3']) });
    await renderView();

    expect(await screen.findByTestId('canvas-stub')).toHaveTextContent('3 nodes');
    expect(screen.getByText(/2 linked tasks/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('tap t2'));

    expect(mockNavigate).toHaveBeenCalledWith({ view: 'task', id: 't2', tab: 'graph' });
  });

  it('lists the linked tasks as buttons for keyboards and screen readers', async () => {
    returns({ graph: graphFor('t1', ['t3']) });
    await renderView();

    await userEvent.click(screen.getByRole('button', { name: /ORCA-t3 Task t3, 1 link away/ }));

    expect(mockNavigate).toHaveBeenCalledWith({ view: 'task', id: 't3', tab: 'graph' });
  });

  it('says in the list which tasks are blocked', async () => {
    const graph = graphFor('t1', ['t2', 't3']);
    graph.nodes[1].isBlocked = true;
    returns({ graph });
    await renderView();

    const list = screen.getByTestId('task-graph-list');
    expect(list).toHaveTextContent('Task t2, blocked, 1 link away');
    expect(list).toHaveTextContent('Task t3, 1 link away');
  });

  it('says so when the task has no links', async () => {
    returns({ graph: graphFor('t1', []) });
    await renderView();

    expect(screen.getByTestId('task-graph-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('canvas-stub')).not.toBeInTheDocument();
  });

  it('says when the graph was cut short', async () => {
    returns({ graph: graphFor('t1', ['t2'], true) });
    await renderView();

    expect(screen.getByTestId('task-graph-truncated')).toBeInTheDocument();
  });

  it("doesn't draw the previous task's graph while the new one loads", async () => {
    returns({ graph: graphFor('t9', ['t2']), fetching: true });
    await renderView('t1');

    expect(screen.queryByTestId('canvas-stub')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Loading graph')).toBeInTheDocument();
  });

  it('shows the error when the graph fails to load', async () => {
    returns({ error: new Error('[GraphQL] Task not found') });
    await renderView();

    expect(screen.getByTestId('task-graph-error')).toHaveTextContent('Task not found');
  });
});
