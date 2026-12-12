import type { Cache, KeyingConfig } from '@urql/exchange-graphcache';

/**
 * A task graph has no id of its own, so it is stored under its query. Its
 * tasks are ordinary Task entities, so a title or status change reaches the
 * graph with no refetch.
 */
export const taskGraphKeys: KeyingConfig = {
  TaskGraph: () => null,
};

/**
 * A task as a taskChanged event sends it: its links, with the task at the
 * other end, and its parent and sub-tasks. An event without the sub-task
 * fields leaves sub-task links out of the comparison.
 */
export interface ChangedTaskLinks {
  id: string;
  relationships: readonly { id: string; relatedTask: { id: string } }[];
  parentId?: string | null;
  archivedAt?: string | null;
  subTasks?: readonly { id: string }[];
}

const SUB_TASK = 'SUB_TASK:';

/**
 * The task's links, each as the id its graph edge ends with and the task at
 * the other end. A sub-task link is named by the sub-task, which has one parent.
 */
function linksOf(task: ChangedTaskLinks): { id: string; otherTaskId: string }[] {
  const links = task.relationships.map((r) => ({ id: r.id, otherTaskId: r.relatedTask.id }));
  if (task.subTasks === undefined) return links;
  // An archived task is not drawn as anyone's sub-task.
  if (task.parentId && !task.archivedAt) links.push({ id: task.id, otherTaskId: task.parentId });
  for (const child of task.subTasks) links.push({ id: child.id, otherTaskId: child.id });
  return links;
}

interface CachedGraph {
  rootTaskId: string;
  truncated: boolean;
  taskIds: Set<string>;
  edges: { id: string; sourceTaskId: string; targetTaskId: string }[];
}

function readGraph(cache: Cache, fieldKey: string): CachedGraph | null {
  const graph = cache.resolve('Query', fieldKey);
  if (typeof graph !== 'string') return null;
  const nodes = cache.resolve(graph, 'nodes');
  const edges = cache.resolve(graph, 'edges');
  const rootTaskId = cache.resolve(graph, 'rootTaskId');
  if (!Array.isArray(nodes) || !Array.isArray(edges) || typeof rootTaskId !== 'string') return null;
  const field = (key: unknown, name: string) =>
    typeof key === 'string' ? String(cache.resolve(key, name)) : '';
  return {
    rootTaskId,
    truncated: cache.resolve(graph, 'truncated') === true,
    taskIds: new Set(nodes.map((node) => field(node, 'id'))),
    edges: edges.map((edge) => ({
      id: field(edge, 'id'),
      sourceTaskId: field(edge, 'sourceTaskId'),
      targetTaskId: field(edge, 'targetTaskId'),
    })),
  };
}

/** An edge's id is its kind, then the link's own id. */
const linkId = (edgeId: string) => edgeId.slice(edgeId.indexOf(':') + 1);

function distanceFromRoot(graph: CachedGraph, taskId: string): number {
  const depths = new Map([[graph.rootTaskId, 0]]);
  const queue = [graph.rootTaskId];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (current === taskId) return depths.get(current)!;
    for (const edge of graph.edges) {
      const next =
        edge.sourceTaskId === current
          ? edge.targetTaskId
          : edge.targetTaskId === current
            ? edge.sourceTaskId
            : null;
      if (next === null || depths.has(next)) continue;
      depths.set(next, depths.get(current)! + 1);
      queue.push(next);
    }
  }
  return Infinity;
}

/**
 * Whether the graph would come back different now that `task` has these
 * links: a link it shows is gone, a link between two of its tasks is new, or
 * a task short of the graph's depth has a new link that brings in a task.
 */
function graphOutOfDate(graph: CachedGraph, depth: number, task: ChangedTaskLinks): boolean {
  if (!graph.taskIds.has(task.id)) return false;
  const comparesSubTasks = task.subTasks !== undefined;
  const shown = new Set(
    graph.edges
      .filter((e) => e.sourceTaskId === task.id || e.targetTaskId === task.id)
      .filter((e) => comparesSubTasks || !e.id.startsWith(SUB_TASK))
      .map((e) => linkId(e.id)),
  );
  const links = linksOf(task);
  const current = new Set(links.map((link) => link.id));
  if ([...shown].some((id) => !current.has(id))) return true;

  const added = links.filter((link) => !shown.has(link.id));
  if (added.some((link) => graph.taskIds.has(link.otherTaskId))) return true;
  // A truncated graph leaves links out on purpose; only the checks above apply.
  return added.length > 0 && !graph.truncated && distanceFromRoot(graph, task.id) < depth;
}

/**
 * Drops each cached task graph that `task`'s links have changed, so a graph
 * on screen is fetched again. Anything unexpected in the cache counts as out
 * of date: refetching too often is safe.
 */
export function invalidateGraphsForLinks(cache: Cache, task: ChangedTaskLinks) {
  for (const field of cache.inspectFields('Query')) {
    if (field.fieldName !== 'taskGraph') continue;
    const graph = readGraph(cache, field.fieldKey);
    const depth = Number(field.arguments?.depth);
    if (graph && Number.isFinite(depth) && !graphOutOfDate(graph, depth, task)) continue;
    cache.invalidate('Query', 'taskGraph', field.arguments);
  }
}

/** Drops cached task graphs that show `taskId`, for when the task is deleted. */
export function invalidateGraphsShowing(cache: Cache, taskId: string) {
  for (const field of cache.inspectFields('Query')) {
    if (field.fieldName !== 'taskGraph') continue;
    const graph = readGraph(cache, field.fieldKey);
    if (graph && !graph.taskIds.has(taskId)) continue;
    cache.invalidate('Query', 'taskGraph', field.arguments);
  }
}
