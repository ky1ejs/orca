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
  it('drops every view a decision or a Blocked tag shows in, and the decision lists of its tasks', () => {
    const cache = fakeCache([
      { fieldName: 'myDecisions', arguments: { status: 'OPEN' } },
      { fieldName: 'decisions', arguments: { workspaceId: 'ws-1', status: 'ANSWERED' } },
      { fieldName: 'workspace', arguments: { slug: 'orca' } },
      { fieldName: 'taskGraph', arguments: { taskId: 't1', depth: 2 } },
      { fieldName: 'decision', arguments: { id: 'd2' } },
      { fieldName: 'labels', arguments: { workspaceId: 'ws-1' } },
    ]);

    invalidateForDecision(cache, { blockedTasks: [{ id: 't1' }, { id: 't2' }] });

    expect(cache.invalidate.mock.calls).toEqual([
      ['Query', 'myDecisions', { status: 'OPEN' }],
      ['Query', 'decisions', { workspaceId: 'ws-1', status: 'ANSWERED' }],
      ['Query', 'workspace', { slug: 'orca' }],
      ['Query', 'taskGraph', { taskId: 't1', depth: 2 }],
      ['Query', 'decision', { id: 'd2' }],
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
