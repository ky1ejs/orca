import { createRoot } from 'react-dom/client';
import { Provider, type Client } from 'urql';
import { fromValue } from 'wonka';
import '../../src/renderer/index.css';
import { NavigationProvider } from '../../src/renderer/navigation/context.js';
import { TaskGraphView } from '../../src/renderer/components/tasks/graph/TaskGraphView.js';
import type { TaskGraphData } from '../../src/renderer/components/tasks/graph/graph-elements.js';
import {
  TaskGraphEdgeKind,
  TaskPriority,
  TaskStatus,
} from '../../src/renderer/graphql/__generated__/generated.js';

const node = (id: string, title: string, status: TaskStatus, isBlocked = false) => ({
  __typename: 'Task' as const,
  id,
  displayId: `ORCA-${id}`,
  title,
  status,
  isBlocked,
  priority: TaskPriority.None,
  archivedAt: null,
});
const edge = (kind: TaskGraphEdgeKind, source: string, target: string) => ({
  __typename: 'TaskGraphEdge' as const,
  id: `${kind}:${source}-${target}`,
  kind,
  sourceTaskId: source,
  targetTaskId: target,
});

/** One link of each kind. */
const kinds: TaskGraphData = {
  __typename: 'TaskGraph',
  rootTaskId: '1',
  truncated: false,
  nodes: [
    node('1', 'Add a graph tab', TaskStatus.InProgress),
    node('2', 'Sub-tasks', TaskStatus.Done),
    node('3', 'Draw sub-task links', TaskStatus.InReview),
    node('4', 'Related idea', TaskStatus.Todo, true),
    node('5', 'Graph tab, filed twice', TaskStatus.Cancelled),
    node('6', 'Follow-up from review', TaskStatus.Todo),
  ],
  edges: [
    edge(TaskGraphEdgeKind.SubTask, '1', '3'),
    edge(TaskGraphEdgeKind.Blocks, '2', '1'),
    edge(TaskGraphEdgeKind.RelatesTo, '1', '4'),
    edge(TaskGraphEdgeKind.Duplicates, '5', '1'),
    edge(TaskGraphEdgeKind.CreatedFrom, '6', '1'),
  ],
};

/**
 * Tasks on several rows with links running every way: up, down, along a row
 * and across rows, with several links ending at one task.
 */
function crowded(): TaskGraphData {
  const allKinds = Object.values(TaskGraphEdgeKind);
  const nodes = [node('1', 'Root task', TaskStatus.InProgress)];
  const edges = [];
  for (let i = 2; i <= 9; i++) {
    nodes.push(node(String(i), `Task ${i} with a title`, TaskStatus.Todo));
    const [source, target] = i % 2 ? ['1', String(i)] : [String(i), '1'];
    edges.push(edge(allKinds[i % allKinds.length], source, target));
  }
  for (let i = 10; i <= 16; i++) {
    nodes.push(node(String(i), `Deeper task ${i}`, TaskStatus.Done));
    edges.push(edge(allKinds[i % allKinds.length], String(2 + (i % 8)), String(i)));
    edges.push(edge(allKinds[(i + 2) % allKinds.length], String(i), String(2 + ((i + 3) % 8))));
  }
  edges.push(
    edge(TaskGraphEdgeKind.Blocks, '2', '3'),
    // Two links between the same tasks.
    edge(TaskGraphEdgeKind.RelatesTo, '3', '2'),
    edge(TaskGraphEdgeKind.RelatesTo, '3', '4'),
  );
  return { __typename: 'TaskGraph', rootTaskId: '1', truncated: false, nodes, edges };
}

/** A graph from a list of links; the first link's source is the root. */
function linked(links: [TaskGraphEdgeKind, string, string][]): TaskGraphData {
  const ids = [...new Set(links.flatMap(([, a, b]) => [a, b]))];
  return {
    __typename: 'TaskGraph',
    rootTaskId: links[0][1],
    truncated: false,
    nodes: ids.map((id) => node(id, `Task ${id} with a title`, TaskStatus.Todo)),
    edges: links.map(([kind, a, b]) => edge(kind, a, b)),
  };
}

const { SubTask, Blocks, RelatesTo, Duplicates, CreatedFrom } = TaskGraphEdgeKind;
const graphs: Record<string, () => TaskGraphData> = {
  kinds: () => kinds,
  crowded,
  // A link along a row between the first and last task, past the middle one.
  'skip-in-row': () =>
    linked([
      [SubTask, '1', '2'],
      [SubTask, '1', '3'],
      [SubTask, '1', '4'],
      [RelatesTo, '2', '4'],
    ]),
  // Three tasks, each linked to the same three tasks above them.
  'fan-in-3': () =>
    linked([
      [SubTask, '1', '2'],
      [SubTask, '1', '3'],
      [SubTask, '1', '4'],
      ...['5', '6', '7'].flatMap((t): [TaskGraphEdgeKind, string, string][] => [
        [Blocks, '2', t],
        [CreatedFrom, t, '3'],
        [Duplicates, t, '4'],
      ]),
    ]),
  // Two tasks next to each other, each linked to the same four above them.
  'fan-in-4': () =>
    linked([
      [SubTask, '1', '2'],
      [SubTask, '1', '3'],
      [SubTask, '1', '4'],
      [SubTask, '1', '5'],
      ...['6', '7'].flatMap((t): [TaskGraphEdgeKind, string, string][] => [
        [CreatedFrom, t, '2'],
        [CreatedFrom, t, '3'],
        [RelatesTo, '4', t],
        [Duplicates, t, '5'],
      ]),
    ]),
};

// ?graph=<name> picks one of the graphs above.
const taskGraph = (
  graphs[new URLSearchParams(location.search).get('graph') ?? ''] ?? graphs.kinds
)();

const client = {
  executeQuery: () => fromValue({ data: { taskGraph }, stale: false, hasNext: false }),
} as unknown as Client;

createRoot(document.getElementById('root')!).render(
  <Provider value={client}>
    <NavigationProvider>
      <div className="p-6">
        <TaskGraphView taskId="1" />
      </div>
    </NavigationProvider>
  </Provider>,
);
