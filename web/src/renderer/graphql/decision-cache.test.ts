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
      { fieldName: 'workspaces', arguments: null },
      { fieldName: 'home', arguments: { includeFullDecisionQueue: true } },
