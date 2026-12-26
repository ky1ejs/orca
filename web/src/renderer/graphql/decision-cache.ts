import type { Cache, KeyingConfig } from '@urql/exchange-graphcache';

/** A decision's asker and options have no ID; they live inside their decision. */
export const decisionKeys: KeyingConfig = {
  DecisionAsker: () => null,
  DecisionOption: () => null,
};

/** The query fields a decision, or the Blocked tag of a task it blocks, can show in. */
const REFRESHED_FIELDS = [
  'decisions',
  'decision',
  'myDecisions',
  'workspace',
  'project',
  'task',
  'taskGraph',
];

interface ChangedDecision {
  blockedTasks: readonly { id: string }[];
}

/**
 * Refreshes what a changed decision could appear in. The lists filter by
 * status, so a new answer, a cancel or a reopen can add the decision to one
 * list and drop it from another. A task the decision now blocks lists it
 * again; a task it no longer blocks hides it, since the decision's own
 * `blockedTasks` no longer names that task (see `stillBlocks`).
 */
export function invalidateForDecision(cache: Cache, decision: ChangedDecision | undefined): void {
  if (!decision) return;
  for (const field of cache.inspectFields('Query')) {
    // Removed targets are absent from the event. Refresh task views so their Blocked tags clear too.
    if (REFRESHED_FIELDS.includes(field.fieldName)) {
      cache.invalidate('Query', field.fieldName, field.arguments);
    }
  }
  for (const task of decision.blockedTasks) {
    cache.invalidate({ __typename: 'Task', id: task.id }, 'blockingDecisions');
  }
}

/** Whether a decision listed on a task still blocks it, by the decision's latest data. */
export function stillBlocks(decision: ChangedDecision, taskId: string): boolean {
  return decision.blockedTasks.some((task) => task.id === taskId);
}
