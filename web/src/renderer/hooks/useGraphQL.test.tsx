// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { reexecute } = vi.hoisted(() => ({ reexecute: vi.fn() }));
vi.mock('urql', () => ({ useQuery: () => [{ data: { myDecisions: [] } }, reexecute] }));

import { useMyOpenDecisions } from './useGraphQL.js';

describe('useMyOpenDecisions', () => {
  beforeEach(() => reexecute.mockClear());

  it('refetches after a GraphQL reconnect to catch decisions missed while offline', () => {
    const { unmount } = renderHook(() => useMyOpenDecisions());

    window.dispatchEvent(new Event('orca:graphql-connected'));

    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: 'network-only' });
    unmount();
  });
});
