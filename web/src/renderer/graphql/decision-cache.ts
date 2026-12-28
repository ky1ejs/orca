import type { Cache, KeyingConfig } from '@urql/exchange-graphcache';

/** A decision's asker and options have no ID; they live inside their decision. */
export const decisionKeys: KeyingConfig = {
  DecisionAsker: () => null,
  DecisionOption: () => null,
  Home: () => null,
  HomeDecisionList: () => null,
  HomeDecision: () => null,
  MyDecisionChange: () => null,
};

/** Quick answers require a known impact below the open-first threshold. */
export function decisionRequiresOpening(activeBlockedTaskCount: number | null | undefined) {
  return activeBlockedTaskCount == null || activeBlockedTaskCount >= 5;
}

interface ChangedDecision {
  id?: string;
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
    // Removed targets are absent from the event. Refresh task views so their badges clear too.
    if (
      ['decisions', 'myDecisions', 'home', 'workspace', 'workspaces', 'project', 'task'].includes(
        field.fieldName,
      )
    ) {
      cache.invalidate('Query', field.fieldName, field.arguments);
    }
  }
  if (decision.id) {
    const entity = { __typename: 'Decision', id: decision.id };
    cache.invalidate(entity, 'blockedProjects');
    cache.invalidate(entity, 'askerChangedFieldsSinceReopen');
  }
  for (const task of decision.blockedTasks) {
    cache.invalidate({ __typename: 'Task', id: task.id }, 'blockingDecisions');
  }
}

/** Whether a decision listed on a task still blocks it, by the decision's latest data. */
export function stillBlocks(decision: ChangedDecision, taskId: string): boolean {
  return decision.blockedTasks.some((task) => task.id === taskId);
}
