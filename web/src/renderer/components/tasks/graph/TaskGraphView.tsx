import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { iconSize } from '../../../tokens/icon-size.js';
import { useTaskGraph } from '../../../hooks/useGraphQL.js';
import { useNavigation } from '../../../navigation/context.js';
import { LoadBoundary } from '../../shared/LoadBoundary.js';
import { depthsFrom, EDGE_KIND_STYLES, type TaskGraphData } from './graph-elements.js';

// Cytoscape is only needed once someone opens the graph tab.
const TaskGraphCanvas = lazy(() =>
  import('./TaskGraphCanvas.js').then((m) => ({ default: m.TaskGraphCanvas })),
);

const DEPTH_OPTIONS = [1, 2, 3] as const;
type Depth = (typeof DEPTH_OPTIONS)[number];

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-fg-muted">
      {Object.entries(EDGE_KIND_STYLES).map(([kind, style]) => (
        <li
          key={kind}
          className="flex items-center gap-1.5"
          data-testid={`task-graph-legend-${kind}`}
        >
          <svg width="30" height="8" aria-hidden="true" className="text-fg-muted">
            <line
              x1="2"
              y1="4"
              x2={style.directed ? 23 : 28}
              y2="4"
              stroke="currentColor"
              strokeWidth={style.width}
              strokeLinecap="round"
              strokeDasharray={style.dash.length ? style.dash.join(' ') : undefined}
            />
            {style.directed && <path d="M23 1 L29 4 L23 7 Z" fill="currentColor" />}
          </svg>
          {style.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * The tasks in the graph as a plain list, ordered by distance from the root.
 * Screen readers get this instead of the canvas, and keyboard users can open
 * any task from it.
 */
function TaskGraphList({
  graph,
  onOpenTask,
}: {
  graph: TaskGraphData;
  onOpenTask: (taskId: string) => void;
}) {
  const depths = useMemo(() => depthsFrom(graph), [graph]);
  const others = graph.nodes.filter((n) => n.id !== graph.rootTaskId);
  return (
    <ul className="sr-only focus-within:not-sr-only" data-testid="task-graph-list">
      {others.map((node) => (
        <li key={node.id}>
          <button type="button" onClick={() => onOpenTask(node.id)}>
            {node.displayId} {node.title}
            {node.isBlocked && ', blocked'}, {count(depths.get(node.id) ?? 0, 'link')} away
          </button>
        </li>
      ))}
    </ul>
  );
}

interface TaskGraphViewProps {
  taskId: string;
}

export function TaskGraphView({ taskId }: TaskGraphViewProps) {
  const [depth, setDepth] = useState<Depth>(2);
  const { data, fetching, error } = useTaskGraph(taskId, depth);
  const { navigate } = useNavigation();
  const openTask = useCallback(
    (id: string) => navigate({ view: 'task', id, tab: 'graph' }),
    [navigate],
  );

  const graph = data?.taskGraph;
  // Until the new root's graph arrives, the cache can still hold the previous
  // task's; don't draw that one under this task.
  const current = graph && graph.rootTaskId === taskId ? graph : null;
  const linkedCount = current ? current.nodes.length - 1 : 0;

  return (
    <section aria-label="Task graph" data-testid="task-graph">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div
          role="radiogroup"
          aria-label="How many links away"
          className="inline-flex max-w-full overflow-x-auto scrollbar-none rounded-md border border-edge-subtle p-0.5"
        >
          {DEPTH_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={depth === option}
              onClick={() => setDepth(option)}
              className={`px-2.5 py-1 touch:py-2 whitespace-nowrap rounded text-label-sm transition-colors ${
                depth === option
                  ? 'bg-surface-hover text-fg'
                  : 'text-fg-muted hover:text-fg hover:bg-surface-hover/40'
              }`}
              data-testid={`task-graph-depth-${option}`}
            >
              {count(option, 'link')}
            </button>
          ))}
        </div>
        <Legend />
      </div>

      {current?.truncated && (
        <p className="mb-2 text-label-sm text-warning" data-testid="task-graph-truncated">
          This graph is too big to show whole, so some tasks or links are left out. Pick fewer links
          to see all of a smaller graph.
        </p>
      )}

      <div className="relative h-[min(70vh,640px)] min-h-[320px] rounded-md border border-edge-subtle bg-surface-inset/30 overflow-hidden">
        {error && !current ? (
          <p className="p-4 text-body-sm text-error" data-testid="task-graph-error">
            Couldn&apos;t load the graph: {error.message}
          </p>
        ) : !current ? (
          <div className="absolute inset-0 flex items-center justify-center text-fg-muted">
            <LoaderCircle className={`${iconSize.md} animate-spin`} aria-label="Loading graph" />
          </div>
        ) : linkedCount === 0 ? (
          <p
            className="absolute inset-0 flex items-center justify-center p-6 text-center text-body-sm text-fg-muted"
            data-testid="task-graph-empty"
          >
            This task isn&apos;t linked to any other task yet.
          </p>
        ) : (
          <LoadBoundary
            message="The graph couldn't be drawn. Reload Orca to try again."
            testId="task-graph-load-error"
          >
            <Suspense fallback={null}>
              <TaskGraphCanvas graph={current} onOpenTask={openTask} />
            </Suspense>
          </LoadBoundary>
        )}
        {fetching && current && (
          <LoaderCircle
            className={`${iconSize.sm} animate-spin absolute top-2 right-2 text-fg-muted`}
            aria-label="Updating graph"
          />
        )}
      </div>

      {current && linkedCount > 0 && (
        <p className="mt-2 text-label-sm text-fg-muted">
          {count(linkedCount, 'linked task')}. Click a task to open it.
        </p>
      )}
      {current && <TaskGraphList graph={current} onOpenTask={openTask} />}
    </section>
  );
}
