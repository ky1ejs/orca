// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { shouldShowOnboarding, useOnboarding } from './use-onboarding.js';

const NEW_USER = {
  loading: false,
  workspaceCount: 1,
  projectCount: 0,
  done: false,
};

describe('shouldShowOnboarding', () => {
  it('shows for a new user with one empty workspace', () => {
    expect(shouldShowOnboarding(NEW_USER)).toBe(true);
  });

  it('hides for an empty workspace when the user has other workspaces', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, workspaceCount: 2 })).toBe(false);
  });

  it('hides while workspaces or projects are loading', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, loading: true })).toBe(false);
  });

  it('hides once the workspace has projects', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, projectCount: 1 })).toBe(false);
  });

  it('hides after the user skips or finishes it', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, done: true })).toBe(false);
  });
});

type Input = Parameters<typeof useOnboarding>[0];

const NEW_USER_INPUT: Input = {
  userId: 'user-1',
  loading: false,
  workspaceCount: 1,
  projectCount: 0,
};

function renderOnboarding(input: Input) {
  return renderHook((props: Input) => useOnboarding(props), { initialProps: input });
}

describe('useOnboarding', () => {
  afterEach(() => localStorage.clear());

  it('shows for a new user', () => {
    const { result } = renderOnboarding(NEW_USER_INPUT);
    expect(result.current.showOnboarding).toBe(true);
  });

  it('waits for the signed-in user to load', () => {
    const { result } = renderOnboarding({ ...NEW_USER_INPUT, userId: undefined });
    expect(result.current.showOnboarding).toBe(false);
  });

  it('hides for an empty workspace when the user has other workspaces', () => {
    const { result } = renderOnboarding({ ...NEW_USER_INPUT, workspaceCount: 2 });
    expect(result.current.showOnboarding).toBe(false);
  });

  it('stays hidden after a reload once skipped', () => {
    const first = renderOnboarding(NEW_USER_INPUT);
    act(() => first.result.current.completeOnboarding());
    expect(first.result.current.showOnboarding).toBe(false);
    first.unmount();

    const { result } = renderOnboarding(NEW_USER_INPUT);
    expect(result.current.showOnboarding).toBe(false);
  });

  it('still shows for another user on the same device', () => {
    const first = renderOnboarding(NEW_USER_INPUT);
    act(() => first.result.current.completeOnboarding());
    first.unmount();

    const { result } = renderOnboarding({ ...NEW_USER_INPUT, userId: 'user-2' });
    expect(result.current.showOnboarding).toBe(true);
  });

  it('remembers a user seen with projects, so their empty workspace stays hidden after a reload', () => {
    const first = renderOnboarding({ ...NEW_USER_INPUT, projectCount: 3 });
    expect(first.result.current.showOnboarding).toBe(false);
    first.unmount();

    const { result } = renderOnboarding(NEW_USER_INPUT);
    expect(result.current.showOnboarding).toBe(false);
  });

  it('keeps the flow open while its first project is created and workspace data refetches', () => {
    const { result, rerender } = renderOnboarding(NEW_USER_INPUT);
    expect(result.current.showOnboarding).toBe(true);

    rerender({ ...NEW_USER_INPUT, loading: true });
    expect(result.current.showOnboarding).toBe(true);

    rerender({ ...NEW_USER_INPUT, projectCount: 1 });
    expect(result.current.showOnboarding).toBe(true);

    act(() => result.current.completeOnboarding());
    expect(result.current.showOnboarding).toBe(false);
  });
});
