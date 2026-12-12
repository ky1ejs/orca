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

const node = (id: string, title: string, status: TaskStatus) => ({
  __typename: 'Task' as const,
  id,
  displayId: `ORCA-${id}`,
  title,
  status,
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
    node('4', 'Related idea', TaskStatus.Todo),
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
  edges.push(edge(TaskGraphEdgeKind.Blocks, '2', '3'), edge(TaskGraphEdgeKind.RelatesTo, '3', '4'));
  return { __typename: 'TaskGraph', rootTaskId: '1', truncated: false, nodes, edges };
}

// ?graph=crowded picks the crowded graph.
const taskGraph =
  new URLSearchParams(location.search).get('graph') === 'crowded' ? crowded() : kinds;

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
