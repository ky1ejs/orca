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

const taskGraph: TaskGraphData = {
  __typename: 'TaskGraph',
  rootTaskId: '1',
  truncated: false,
  nodes: [
    node('1', 'Add a graph tab', TaskStatus.InProgress),
    node('2', 'Sub-tasks', TaskStatus.Done),
    node('3', 'Draw sub-task links', TaskStatus.InReview),
    node('4', 'Related idea', TaskStatus.Todo),
  ],
  edges: [
    edge(TaskGraphEdgeKind.SubTask, '1', '3'),
    edge(TaskGraphEdgeKind.Blocks, '2', '1'),
    edge(TaskGraphEdgeKind.RelatesTo, '1', '4'),
  ],
};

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
