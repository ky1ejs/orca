// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const { reexecute, useQuery, readyEvent } = vi.hoisted(() => ({
  reexecute: vi.fn(),
  useQuery: vi.fn(),
  readyEvent: 'orca:decision-stream-ready',
}));
vi.mock('urql', () => ({ useQuery }));
vi.mock('../graphql/client.js', () => ({ DECISION_STREAM_READY: readyEvent }));

import { useMyOpenDecisions } from './useGraphQL.js';

describe('useMyOpenDecisions', () => {
  it('refetches on focus as a fallback for missed decisions', () => {
    useQuery.mockReturnValue([{ fetching: false }, reexecute]);
    const { unmount } = renderHook(() => useMyOpenDecisions());

    window.dispatchEvent(new Event('focus'));

    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: 'network-only' });
    unmount();
  });

  it('refreshes after an uncached response that was pending when the stream became ready', () => {
    useQuery.mockReturnValue([{ fetching: true }, reexecute]);
    const { rerender } = renderHook(() => useMyOpenDecisions());

    act(() => window.dispatchEvent(new Event(readyEvent)));
    expect(reexecute).not.toHaveBeenCalled();

    useQuery.mockReturnValue([{ fetching: false, data: { myDecisions: [] } }, reexecute]);
    rerender();
    expect(reexecute).toHaveBeenCalledExactlyOnceWith({ requestPolicy: 'network-only' });
  });
});
