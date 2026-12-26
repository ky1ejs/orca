import { describe, expect, it, vi } from 'vitest';
import type { Cache } from '@urql/exchange-graphcache';
import { invalidateForDecision, stillBlocks } from './decision-cache.js';

function fakeCache(
  queryFields: { fieldName: string; arguments: Record<string, unknown> | null }[],
) {
  return {
    inspectFields: vi.fn(() => queryFields),
    invalidate: vi.fn(),
  } as unknown as Cache & { invalidate: ReturnType<typeof vi.fn> };
}

describe('invalidateForDecision', () => {
  it('drops every decision list and the decision lists of the tasks it blocks', () => {
    const cache = fakeCache([
      { fieldName: 'myDecisions', arguments: { status: 'OPEN' } },
      { fieldName: 'decisions', arguments: { workspaceId: 'ws-1', status: 'ANSWERED' } },
      { fieldName: 'workspace', arguments: { slug: 'orca' } },
    ]);

    invalidateForDecision(cache, { blockedTasks: [{ id: 't1' }, { id: 't2' }] });

    expect(cache.invalidate.mock.calls).toEqual([
      ['Query', 'myDecisions', { status: 'OPEN' }],
      ['Query', 'decisions', { workspaceId: 'ws-1', status: 'ANSWERED' }],
      ['Query', 'workspace', { slug: 'orca' }],
      [{ __typename: 'Task', id: 't1' }, 'blockingDecisions'],
      [{ __typename: 'Task', id: 't2' }, 'blockingDecisions'],
    ]);
  });

  it('does nothing without a decision', () => {
    const cache = fakeCache([{ fieldName: 'myDecisions', arguments: null }]);
    invalidateForDecision(cache, undefined);
    expect(cache.invalidate).not.toHaveBeenCalled();
  });
});

describe('stillBlocks', () => {
  it('reads the decision’s own blocked tasks', () => {
    const decision = { blockedTasks: [{ id: 't1' }] };
    expect(stillBlocks(decision, 't1')).toBe(true);
    expect(stillBlocks(decision, 't2')).toBe(false);
  });
});
