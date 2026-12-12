import type { Cache, KeyingConfig } from '@urql/exchange-graphcache';

/**
 * A task graph has no id of its own, so it is stored under its query. Its
 * tasks are ordinary Task entities, so a title or status change reaches the
 * graph with no refetch.
 */
export const taskGraphKeys: KeyingConfig = {
  TaskGraph: () => null,
};

function graphShowsTask(cache: Cache, fieldKey: string, taskId: string): boolean {
  const graph = cache.resolve('Query', fieldKey);
  // Anything unexpected is treated as a match: refetching too often is safe.
  if (typeof graph !== 'string') return true;
  const nodes = cache.resolve(graph, 'nodes');
  if (!Array.isArray(nodes)) return true;
  return nodes.some((node) => typeof node === 'string' && cache.resolve(node, 'id') === taskId);
}

/**
 * Drops cached task graphs that show `taskId`. A graph on screen is then
 * fetched again.
 */
export function invalidateTaskGraphs(cache: Cache, taskId: string) {
  for (const field of cache.inspectFields('Query')) {
    if (field.fieldName !== 'taskGraph') continue;
    if (!graphShowsTask(cache, field.fieldKey, taskId)) continue;
    cache.invalidate('Query', 'taskGraph', field.arguments);
  }
}

/** The link ids last seen for each task, to tell a link change from any other edit. */
const linkIdsByTask = new Map<string, string>();

/**
 * Records a task's links from a change event and reports whether they differ
 * from the last ones seen. A task not seen before counts as changed.
 */
export function taskLinksChanged(taskId: string, links: readonly { id: string }[]): boolean {
  const ids = links
    .map((link) => link.id)
    .sort()
    .join(',');
  const changed = linkIdsByTask.get(taskId) !== ids;
  linkIdsByTask.set(taskId, ids);
  return changed;
}

/** Forgets a deleted task's links. */
export function forgetTaskLinks(taskId: string) {
  linkIdsByTask.delete(taskId);
}
