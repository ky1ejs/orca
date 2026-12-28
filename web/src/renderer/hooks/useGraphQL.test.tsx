// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const { reexecute } = vi.hoisted(() => ({ reexecute: vi.fn() }));
vi.mock('urql', () => ({ useQuery: () => [{ data: { myDecisions: [] } }, reexecute] }));

import { useMyOpenDecisions } from './useGraphQL.js';

describe('useMyOpenDecisions', () => {
  it('refetches on focus as a fallback for missed decisions', () => {
    const { unmount } = renderHook(() => useMyOpenDecisions());

    window.dispatchEvent(new Event('focus'));

    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: 'network-only' });
    unmount();
  });
});
